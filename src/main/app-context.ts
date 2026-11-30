import { mkdirSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AppSettings,
  Candidate,
  DownloadJob,
  Playlist,
  ResolvedPlaylist,
  SourceInfo,
  ToolReport,
  Track
} from '@shared/types'
import { AppError } from '@shared/types'
import { parseShareUrl } from '@shared/url-parse'
import type { EventName, SettingsPatch } from '@shared/ipc'
import { openDatabase } from './db/database'
import { LibraryStore } from './db/library-store'
import { SettingsStore, defaultSettings } from './store/settings'
import { SecretStore, type SecretCipher } from './store/secrets'
import { HttpClient } from './net/http'
import { RadiojavanClient } from './radiojavan/client'
import { RadiojavanResolver } from './resolvers/radiojavan'
import { SpotifyResolver } from './resolvers/spotify'
import { AppleMusicResolver } from './resolvers/apple-music'
import { RssResolver, podcastCandidateFor } from './resolvers/rss'
import { createRegistry, defaultSourceIds, SourceManager } from './sources/registry'
import { YtDlpClient } from './tools/ytdlp'
import { buildToolReport, installPythonTools, removePythonTools } from './tools/status'
import { SearchOrchestrator } from './search/orchestrator'
import { DownloadManager } from './download/manager'
import { ExternalDownloader } from './download/external'
import { AliasIndex } from './matching/aliases'
import { logger, tailLogs } from './logger'
import type { EventPayloads } from '@shared/ipc'

export interface EventBus {
  emit<E extends EventName>(event: E, payload: EventPayloads[E]): void
}

export interface AppContextOptions {
  userDataPath: string
  appVersion: string
  platform: string
  openExternal: (url: string) => Promise<void>
  cipher: SecretCipher | null
  bus: EventBus
  safeStorageAvailable: boolean
}

export class AppContext {
  readonly store: LibraryStore
  readonly settings: SettingsStore
  readonly secrets: SecretStore
  readonly http: HttpClient
  readonly sources: SourceManager
  readonly orchestrator: SearchOrchestrator
  readonly downloads: DownloadManager
  readonly spotify: SpotifyResolver
  readonly apple: AppleMusicResolver
  readonly rss: RssResolver
  readonly ytdlp: YtDlpClient
  readonly aliases: AliasIndex
  private readonly radiojavanResolver: RadiojavanResolver
  private readonly options: AppContextOptions

  constructor(options: AppContextOptions) {
    this.options = options
    mkdirSync(options.userDataPath, { recursive: true })
    this.store = new LibraryStore(openDatabase(join(options.userDataPath, 'library.db')))
    logger.info('Library database opened', { path: join(options.userDataPath, 'library.db') })

    this.http = new HttpClient({ requestDelayMs: 750 })
    const rjClient = new RadiojavanClient(this.http)
    this.ytdlp = new YtDlpClient()
    const registry = createRegistry(this.http, rjClient, this.ytdlp)
    logger.info('Source registry created', {
      sources: registry.adapters.map((a) => `${a.id}${a.enabledByDefault ? '' : ' (off)'}`).join(',')
    })

    const baseDefaults = defaultSettings(defaultSourceIds(registry))
    baseDefaults.enabledSources = registry.adapters.filter((a) => a.enabledByDefault).map((a) => a.id)
    this.settings = new SettingsStore(this.store, baseDefaults)
    const initial = this.settings.get()
    this.http.configure({ proxyUrl: initial.proxyUrl, requestDelayMs: initial.requestDelayMs })
    logger.info('Settings loaded', { downloadDir: initial.downloadDir, enabledSources: initial.enabledSources.length })

    this.secrets = new SecretStore(join(options.userDataPath, 'secrets.enc'), options.cipher)
    this.aliases = new AliasIndex()
    this.sources = new SourceManager(registry, initial)
    this.radiojavanResolver = new RadiojavanResolver(rjClient, this.http)
    this.spotify = new SpotifyResolver({
      http: this.http,
      secrets: this.secrets,
      getClientId: () => this.settings.get().spotify.clientId ?? process.env.OMS_SPOTIFY_CLIENT_ID,
      openExternal: options.openExternal
    })
    this.apple = new AppleMusicResolver({ http: this.http, secrets: this.secrets })
    this.rss = new RssResolver(this.http)

    this.orchestrator = new SearchOrchestrator({
      store: this.store,
      sources: this.sources,
      aliases: this.aliases,
      getSettings: () => this.settings.get(),
      emitProgress: (progress) => options.bus.emit('search:progress', progress)
    })

    this.downloads = new DownloadManager({
      store: this.store,
      sources: this.sources,
      http: this.http,
      ytdlp: this.ytdlp,
      external: new ExternalDownloader({
        getSettings: () => this.settings.get(),
        userDataPath: options.userDataPath
      }),
      userDataPath: options.userDataPath,
      getSettings: () => this.settings.get(),
      emitProgress: (progress) => options.bus.emit('download:progress', progress),
      emitNotice: (level, message) => options.bus.emit('app:notice', { level, message })
    })

    this.store.pruneCache()
    logger.info('AppContext initialized')
  }

  getSettings(): AppSettings {
    return this.settings.get()
  }

  patchSettings(patch: SettingsPatch): AppSettings {
    const next = this.settings.patch(patch)
    this.http.configure({ proxyUrl: next.proxyUrl, requestDelayMs: next.requestDelayMs })
    this.sources.setSettings(next)
    return next
  }

  async resolvePlaylist(url: string): Promise<ResolvedPlaylist> {
    const ref = parseShareUrl(url)
    if (ref.kind === 'unsupported') {
      throw new AppError('not_found', 'Unsupported playlist URL. Paste a Spotify, Apple Music, or Radiojavan link.')
    }
    const signal = AbortSignal.timeout(180000)
    let resolved: ResolvedPlaylist
    if (ref.kind.startsWith('spotify')) {
      resolved = await this.spotify.resolve(ref, signal)
    } else if (ref.kind.startsWith('apple')) {
      resolved = await this.apple.resolve(ref, signal)
    } else if (ref.kind.startsWith('radiojavan')) {
      resolved = await this.radiojavanResolver.resolve(ref, signal)
    } else if (ref.kind === 'podcast_rss') {
      resolved = await this.rss.resolve(ref, signal)
    } else {
      throw new AppError('not_found', `Unsupported share type ${ref.kind}`)
    }

    const existing = resolved.playlist.sourceId
      ? this.store.findPlaylistBySourceId(resolved.playlist.source, resolved.playlist.sourceId)
      : null
    const playlistId = existing?.id ?? resolved.playlist.id
    const playlist: Playlist = {
      ...resolved.playlist,
      id: playlistId,
      createdAt: existing?.createdAt ?? resolved.playlist.createdAt,
      updatedAt: Date.now(),
      trackCount: resolved.tracks.length
    }
    const tracks: Track[] = resolved.tracks.map((t) => ({ ...t, playlistId }))
    this.store.upsertPlaylist(playlist)
    this.store.replacePlaylistTracks(playlistId, tracks)
    if (ref.kind === 'podcast_rss') this.attachPodcastCandidates(tracks)
    this.options.bus.emit('library:changed', { playlistId })
    logger.info('Resolved playlist', { source: playlist.source, tracks: tracks.length })
    return { playlist, tracks }
  }

  private attachPodcastCandidates(tracks: Track[]): void {
    for (const track of tracks) {
      const match = podcastCandidateFor(track)
      if (!match) continue
      this.store.replaceCandidates(track.id, [
        {
          trackId: track.id,
          source: 'podcast',
          pageUrl: track.sourceTrackId,
          directUrl: match.directUrl,
          title: track.title,
          artist: track.artist,
          album: track.album,
          quality: match.quality,
          durationMs: track.durationMs,
          matchScore: 1,
          matchKind: 'exact',
          status: 'chosen',
          resolvedAt: Date.now()
        }
      ])
      this.store.updateTrackStatus(track.id, 'matched')
      track.status = 'matched'
    }
  }

  deletePlaylist(playlistId: string): { ok: boolean } {
    const ok = this.store.deletePlaylist(playlistId)
    this.options.bus.emit('library:changed', { playlistId })
    return { ok }
  }

  startSearch(trackIds: string[], sourceIds?: string[]): { jobId: string } {
    return this.orchestrator.start(trackIds, sourceIds)
  }

  listMatches(trackId: string): Candidate[] {
    return this.store.listCandidates(trackId)
  }

  chooseCandidate(trackId: string, candidateId: string): Candidate {
    const candidate = this.store.getCandidate(candidateId)
    if (!candidate || candidate.trackId !== trackId) {
      throw new AppError('not_found', 'Candidate not found for this track')
    }
    this.store.setChosenCandidate(trackId, candidateId)
    this.store.updateCandidate(candidateId, { matchKind: 'manual', status: 'chosen' })
    this.store.updateTrackStatus(trackId, 'matched')
    return this.store.getCandidate(candidateId) as Candidate
  }

  listDownloads(): DownloadJob[] {
    return this.store.listDownloads()
  }

  toggleSource(id: string, enabled: boolean): SourceInfo[] {
    if (!this.sources.get(id)) throw new AppError('not_found', `Unknown source ${id}`)
    const current = this.settings.get()
    const enabledSet = new Set(current.enabledSources)
    if (enabled) enabledSet.add(id)
    else enabledSet.delete(id)
    this.patchSettings({ enabledSources: [...enabledSet] })
    return this.sources.list()
  }

  async exportMissingCsv(playlistId: string): Promise<{ path: string; count: number }> {
    const playlist = this.store.getPlaylist(playlistId)
    if (!playlist) throw new AppError('not_found', 'Playlist not found')
    const tracks = this.store.listTracks(playlistId)
    // A track counts as present once it exists on disk; status is the fast path.
    const missing = tracks.filter((t) => t.status !== 'downloaded')
    const settings = this.settings.get()
    await mkdir(settings.downloadDir, { recursive: true })
    const safeTitle = playlist.title.replace(/[^A-Za-z0-9\u0600-\u06FF _-]/g, '').trim() || 'playlist'
    const path = join(settings.downloadDir, `${safeTitle} - missing.csv`)
    const rows = [
      'title,artist,album,duration_ms,status',
      ...missing.map((t) =>
        [t.title, t.artist, t.album ?? '', t.durationMs ? String(t.durationMs) : '', t.status]
          .map(csvCell)
          .join(',')
      )
    ]
    await writeFile(path, `\uFEFF${rows.join('\n')}\n`, 'utf8')
    return { path, count: missing.length }
  }

  appInfo(): {
    version: string
    platform: string
    safeStorageAvailable: boolean
    userDataPath: string
    downloadDir: string
  } {
    return {
      version: this.options.appVersion,
      platform: this.options.platform,
      safeStorageAvailable: this.options.safeStorageAvailable,
      userDataPath: this.options.userDataPath,
      downloadDir: this.settings.get().downloadDir
    }
  }

  setSecret(key: string, value: string): { ok: boolean; encrypted: boolean } {
    const result = this.secrets.set(key, value)
    const current = this.settings.get()
    if (key === 'spotify_refresh_token') {
      this.patchSettings({ spotify: { clientId: current.spotify.clientId, connected: true } })
    } else if (key === 'apple_developer_token') {
      this.patchSettings({ appleMusic: { developerTokenSet: true } })
    }
    return result
  }

  clearSecret(key: string): { ok: boolean } {
    this.secrets.clear(key)
    const current = this.settings.get()
    if (key === 'spotify_refresh_token') {
      this.patchSettings({ spotify: { clientId: current.spotify.clientId, connected: false } })
    } else if (key === 'apple_developer_token') {
      this.patchSettings({ appleMusic: { developerTokenSet: false } })
    }
    return { ok: true }
  }

  async tools(): Promise<ToolReport> {
    return buildToolReport({
      ytdlp: this.ytdlp,
      settings: this.settings.get(),
      userDataPath: this.options.userDataPath
    })
  }

  async installTools(tools?: Array<'gamdl' | 'spotdl'>): Promise<ToolReport> {
    await installPythonTools({
      userDataPath: this.options.userDataPath,
      tools: tools && tools.length > 0 ? tools : ['gamdl', 'spotdl']
    })
    const current = this.settings.get()
    this.patchSettings({ tools: { ...current.tools, pythonToolsInstalled: true } })
    return this.tools()
  }

  async removeTools(): Promise<ToolReport> {
    await removePythonTools(this.options.userDataPath)
    const current = this.settings.get()
    this.patchSettings({
      tools: { ...current.tools, pythonToolsInstalled: false, spotdlPath: undefined, gamdlPath: undefined }
    })
    return this.tools()
  }

  acceptDirectDownloads(acceptedVersion: string): AppSettings {
    const current = this.settings.get()
    return this.patchSettings({
      directDownloads: {
        ...current.directDownloads,
        enabled: true,
        acceptedAt: Date.now(),
        acceptedVersion
      }
    })
  }

  logs(): string[] {
    return tailLogs(200)
  }

  close(): void {
    this.downloads.stop()
    this.store.close()
  }
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}
