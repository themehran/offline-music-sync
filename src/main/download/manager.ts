import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings, Candidate, DownloadJob, DownloadProgress, Track } from '@shared/types'
import { AppError } from '@shared/types'
import { extensionForQuality } from '@shared/quality-detect'
import { bestAudio } from '../sources/extractors'
import type { LibraryStore } from '../db/library-store'
import type { SourceManager } from '../sources/registry'
import type { HttpClient } from '../net/http'
import type { YtDlpClient } from '../tools/ytdlp'
import type { ExternalDownloader } from './external'
import { chooseExternalTool } from './external'
import { logger } from '../logger'
import { buildDestination, withCollisionSuffix } from './filename'
import { cleanupPartial, downloadFile } from './pipeline'
import { convertToMp3, probeAudio, tagAudio } from './ffmpeg'

export interface DownloadDeps {
  store: LibraryStore
  sources: SourceManager
  http: HttpClient
  ytdlp: YtDlpClient
  external: ExternalDownloader
  userDataPath: string
  getSettings: () => AppSettings
  emitProgress: (progress: DownloadProgress) => void
  emitNotice?: (level: 'info' | 'warn' | 'error', message: string) => void
}

interface Runtime {
  id: string
  trackId: string
  candidateId: string
  host: string
  controller: AbortController | null
  paused: boolean
  cancelled: boolean
  active: boolean
}

export class DownloadManager {
  private queue: string[] = []
  private runtimes = new Map<string, Runtime>()
  private activeCount = 0
  private hostActive = new Map<string, number>()
  private stopped = false

  constructor(private deps: DownloadDeps) {
    this.restore()
  }

  private restore(): void {
    const rows = this.deps.store.listDownloads()
    for (const row of rows) {
      if (row.status === 'downloading') {
        this.deps.store.updateDownloadStatus(row.id, 'paused')
      }
    }
  }

  enqueue(trackIds: string[]): { downloadIds: string[] } {
    const ids: string[] = []
    for (const trackId of trackIds) {
      const existing = this.deps.store.findDownloadByTrack(trackId)
      if (existing && (existing.status === 'completed' || existing.status === 'downloading' || existing.status === 'queued')) {
        continue
      }
      const candidates = this.deps.store.listCandidates(trackId)
      const chosen = candidates.find((c) => c.status === 'chosen') ?? candidates[0]
      if (!chosen) {
        this.deps.emitNotice?.('warn', `No candidate available for track ${trackId}`)
        continue
      }
      const id = randomUUID()
      const candidate = this.deps.store.getCandidate(chosen.id) ?? chosen
      const job = this.deps.store.upsertDownloadJob({
        id,
        trackId,
        candidateId: candidate.id,
        bytesDone: 0,
        status: 'queued',
        attempts: 0,
        url: candidate.directUrl
      })
      this.runtimes.set(id, {
        id,
        trackId,
        candidateId: candidate.id,
        host: hostOf(candidate.directUrl ?? candidate.pageUrl ?? ''),
        controller: null,
        paused: false,
        cancelled: false,
        active: false
      })
      this.queue.push(id)
      ids.push(job.id)
    }
    this.pump()
    return { downloadIds: ids }
  }

  enqueueDirect(trackIds: string[]): { downloadIds: string[] } {
    const settings = this.deps.getSettings()
    if (!settings.directDownloads.enabled) {
      throw new AppError('auth_required', 'Direct downloads are disabled in Settings')
    }
    const ids: string[] = []
    for (const trackId of trackIds) {
      const track = this.deps.store.getTrack(trackId)
      if (!track) continue
      const playlist = this.deps.store.getPlaylist(track.playlistId)
      if (!playlist) continue
      const allowed =
        playlist.source === 'spotify'
          ? settings.directDownloads.perSource.spotify
          : playlist.source === 'apple_music'
            ? settings.directDownloads.perSource.apple
            : false
      if (!allowed) {
        this.deps.emitNotice?.('warn', `Direct ${playlist.source} downloads are not allowed in Settings`)
        continue
      }
      const sourceTrackId = track.sourceTrackId
      if (!sourceTrackId) {
        this.deps.emitNotice?.(
          'warn',
          `No source id for “${track.title}”. Connect Spotify/Apple metadata first, then retry.`
        )
        continue
      }
      const url = /^https?:\/\//i.test(sourceTrackId)
        ? sourceTrackId
        : playlist.source === 'spotify'
          ? `https://open.spotify.com/track/${sourceTrackId}`
          : `https://music.apple.com/us/song/${sourceTrackId}`
      const candidate = this.deps.store.insertCandidate({
        trackId,
        source: 'direct',
        pageUrl: url,
        directUrl: url,
        title: track.title,
        artist: track.artist,
        album: track.album,
        quality: 'unknown',
        durationMs: track.durationMs,
        matchScore: 1,
        matchKind: 'exact',
        status: 'chosen',
        resolvedAt: Date.now()
      })
      this.deps.store.setChosenCandidate(trackId, candidate.id)
      const result = this.enqueue([trackId])
      ids.push(...result.downloadIds)
    }
    return { downloadIds: ids }
  }

  pause(downloadId: string): DownloadJob {
    const runtime = this.runtimes.get(downloadId)
    if (runtime) {
      runtime.paused = true
      runtime.controller?.abort()
      this.queue = this.queue.filter((id) => id !== downloadId)
    }
    this.deps.store.updateDownloadStatus(downloadId, 'paused')
    return this.finalizeJob(downloadId)
  }

  resume(downloadId: string): DownloadJob {
    const job = this.deps.store.getDownload(downloadId)
    if (!job) throw new AppError('not_found', 'Download not found')
    const runtime = this.runtimes.get(downloadId)
    if (runtime) {
      runtime.paused = false
      runtime.cancelled = false
    } else {
      this.runtimes.set(downloadId, {
        id: downloadId,
        trackId: job.trackId,
        candidateId: job.candidateId,
        host: hostOf(job.url ?? ''),
        controller: null,
        paused: false,
        cancelled: false,
        active: false
      })
    }
    this.deps.store.updateDownloadStatus(downloadId, 'queued')
    if (!this.queue.includes(downloadId)) this.queue.push(downloadId)
    this.pump()
    return this.finalizeJob(downloadId)
  }

  cancel(downloadId: string): DownloadJob {
    const runtime = this.runtimes.get(downloadId)
    if (runtime) {
      runtime.cancelled = true
      runtime.controller?.abort()
      this.queue = this.queue.filter((id) => id !== downloadId)
    }
    const job = this.deps.store.getDownload(downloadId)
    if (job?.destPath) void cleanupPartial(job.destPath)
    this.deps.store.updateDownloadStatus(downloadId, 'cancelled')
    const track = this.deps.store.getTrack(job?.trackId ?? '')
    if (track && track.status !== 'downloaded') this.deps.store.updateTrackStatus(track.id, 'pending')
    return this.finalizeJob(downloadId)
  }

  retry(downloadId: string): DownloadJob {
    const job = this.deps.store.getDownload(downloadId)
    if (!job) throw new AppError('not_found', 'Download not found')
    this.deps.store.upsertDownloadJob({ ...job, status: 'queued', error: undefined, bytesDone: 0, attempts: 0 })
    const runtime = this.runtimes.get(downloadId)
    if (runtime) {
      runtime.cancelled = false
      runtime.paused = false
    } else {
      this.runtimes.set(downloadId, {
        id: downloadId,
        trackId: job.trackId,
        candidateId: job.candidateId,
        host: hostOf(job.url ?? ''),
        controller: null,
        paused: false,
        cancelled: false,
        active: false
      })
    }
    if (!this.queue.includes(downloadId)) this.queue.push(downloadId)
    this.pump()
    return this.finalizeJob(downloadId)
  }

  private finalizeJob(downloadId: string): DownloadJob {
    const job = this.deps.store.getDownload(downloadId)
    if (!job) throw new AppError('not_found', 'Download not found')
    return {
      id: job.id,
      trackId: job.trackId,
      candidateId: job.candidateId,
      destPath: job.destPath,
      bytesTotal: job.bytesTotal,
      bytesDone: job.bytesDone,
      status: job.status,
      error: job.error,
      attempts: job.attempts,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt
    }
  }

  private pump(): void {
    if (this.stopped) return
    const settings = this.deps.getSettings()
    while (this.activeCount < settings.concurrency.global) {
      const index = this.queue.findIndex((id) => {
        const runtime = this.runtimes.get(id)
        if (!runtime || runtime.active || runtime.paused || runtime.cancelled) return false
        return (this.hostActive.get(runtime.host) ?? 0) < settings.concurrency.perHost
      })
      if (index < 0) return
      const [id] = this.queue.splice(index, 1)
      const runtime = this.runtimes.get(id)
      if (!runtime) continue
      runtime.active = true
      this.activeCount += 1
      this.hostActive.set(runtime.host, (this.hostActive.get(runtime.host) ?? 0) + 1)
      void this.run(runtime)
        .catch((err) => logger.error('Download job crashed', { id, error: String(err) }))
        .finally(() => {
          runtime.active = false
          this.activeCount -= 1
          this.hostActive.set(runtime.host, Math.max(0, (this.hostActive.get(runtime.host) ?? 1) - 1))
          this.pump()
        })
    }
  }

  private async run(runtime: Runtime): Promise<void> {
    const settings = this.deps.getSettings()
    const job = this.deps.store.getDownload(runtime.id)
    const candidate = this.deps.store.getCandidate(runtime.candidateId)
    const track = this.deps.store.getTrack(runtime.trackId)
    if (!job || !candidate || !track) return
    const controller = new AbortController()
    runtime.controller = controller

    try {
      this.deps.store.updateDownloadStatus(runtime.id, 'downloading')
      this.deps.store.updateTrackStatus(track.id, 'downloading')
      const startedAt = Date.now()
      this.deps.store.upsertDownloadJob({ ...job, status: 'downloading', startedAt })

      if (candidate.source === 'youtube') {
        await this.downloadViaYtDlp(runtime, settings, job, candidate, track, controller.signal, startedAt)
        return
      }
      if (candidate.source === 'direct') {
        await this.downloadViaExternal(runtime, settings, job, candidate, track, controller.signal, startedAt)
        return
      }

      const url = await this.resolveDirectUrl(candidate, controller.signal)
      if (!url) throw new AppError('not_found', 'Could not resolve a direct audio URL')

      const ext = extensionForQuality(candidate.quality, url)
      const destination = await this.pickDestination(settings, track, ext)
      await mkdir(join(destination, '..'), { recursive: true })

      this.deps.emitProgress({
        downloadId: runtime.id,
        bytesDone: job.bytesDone ?? 0,
        bytesTotal: 0,
        speed: 0,
        eta: 0,
        status: 'downloading'
      })

      let lastDbWrite = 0
      const result = await downloadFile({
        url,
        destPath: destination,
        http: this.deps.http,
        signal: controller.signal,
        onProgress: (done, total, speed, eta) => {
          this.deps.emitProgress({
            downloadId: runtime.id,
            bytesDone: done,
            bytesTotal: total,
            speed,
            eta,
            status: 'downloading'
          })
          if (Date.now() - lastDbWrite > 2000) {
            lastDbWrite = Date.now()
            this.deps.store.upsertDownloadJob({
              ...job,
              status: 'downloading',
              bytesDone: done,
              bytesTotal: total || undefined,
              url,
              startedAt
            })
          }
        }
      })

      this.deps.emitProgress({
        downloadId: runtime.id,
        bytesDone: result.bytes,
        bytesTotal: result.bytes,
        speed: 0,
        eta: 0,
        status: 'verifying'
      })

      let finalPath = result.path
      if (
        settings.allowDownconvert &&
        settings.qualityPreference.startsWith('mp3') &&
        !finalPath.toLowerCase().endsWith('.mp3')
      ) {
        const bitrate = settings.qualityPreference === 'mp3_128' ? 128 : 320
        const mp3Path = finalPath.replace(/\.[a-z0-9]+$/i, '.mp3')
        await convertToMp3(finalPath, mp3Path, bitrate)
        await rm(finalPath, { force: true })
        finalPath = mp3Path
      }

      const coverPath = await this.fetchCover(candidate.coverUrl)
      try {
        await tagAudio(finalPath, {
          title: track.title,
          artist: track.artist,
          album: track.album,
          trackNumber: track.position + 1,
          coverPath
        })
      } finally {
        if (coverPath) await rm(coverPath, { force: true }).catch(() => undefined)
      }

      this.deps.store.updateDownloadStatus(runtime.id, 'completed', undefined, Date.now())
      this.deps.store.upsertDownloadJob({
        ...job,
        destPath: finalPath,
        status: 'completed',
        bytesDone: result.bytes,
        bytesTotal: result.bytes,
        startedAt,
        finishedAt: Date.now(),
        attempts: job.attempts
      })
      this.deps.store.updateTrackStatus(track.id, 'downloaded')
      this.deps.emitProgress({
        downloadId: runtime.id,
        bytesDone: result.bytes,
        bytesTotal: result.bytes,
        speed: 0,
        eta: 0,
        status: 'completed'
      })
    } catch (err) {
      await this.handleFailure(runtime, job, track, err)
    } finally {
      runtime.controller = null
    }
  }

  private async downloadViaYtDlp(
    runtime: Runtime,
    settings: AppSettings,
    job: NonNullable<ReturnType<LibraryStore['getDownload']>>,
    candidate: Candidate,
    track: Track,
    signal: AbortSignal,
    startedAt: number
  ): Promise<void> {
    const pageUrl = candidate.pageUrl ?? candidate.directUrl
    if (!pageUrl) throw new AppError('not_found', 'YouTube candidate has no page URL')
    const outputBase = join(tmpdir(), `oms-ytdlp-${runtime.id}`)
    await mkdir(tmpdir(), { recursive: true })

    let lastEmit = 0
    const file = await this.deps.ytdlp.download(pageUrl, outputBase, {
      signal,
      onProgress: (percent, bytesTotal) => {
        const now = Date.now()
        if (now - lastEmit < 250 && percent < 100) return
        lastEmit = now
        this.deps.emitProgress({
          downloadId: runtime.id,
          bytesDone: Math.round((bytesTotal * percent) / 100),
          bytesTotal,
          speed: 0,
          eta: 0,
          status: 'downloading'
        })
      }
    })

    await this.finishExternalFile(file, runtime, settings, job, candidate, track, startedAt, 'yt-dlp')
  }

  private async downloadViaExternal(
    runtime: Runtime,
    settings: AppSettings,
    job: NonNullable<ReturnType<LibraryStore['getDownload']>>,
    candidate: Candidate,
    track: Track,
    signal: AbortSignal,
    startedAt: number
  ): Promise<void> {
    const playlist = this.deps.store.getPlaylist(track.playlistId)
    const tool = chooseExternalTool(settings, playlist?.source ?? '', this.deps.userDataPath)
    if (!tool) {
      throw new AppError(
        'tool_unsupported',
        'No external tool is available for this direct download. Install it in Settings → Tools.'
      )
    }
    const url = candidate.directUrl ?? candidate.pageUrl
    if (!url) throw new AppError('not_found', 'Direct candidate has no source URL')
    const outputBase = join(tmpdir(), `oms-direct-${runtime.id}`, 'audio')
    await mkdir(join(tmpdir(), `oms-direct-${runtime.id}`), { recursive: true })
    let lastEmit = 0
    const file = await this.deps.external.download({
      url,
      tool,
      outputBase,
      signal,
      onProgress: (percent, bytesTotal) => {
        const now = Date.now()
        if (now - lastEmit < 250 && percent < 100) return
        lastEmit = now
        this.deps.emitProgress({
          downloadId: runtime.id,
          bytesDone: Math.round((bytesTotal * percent) / 100),
          bytesTotal,
          speed: 0,
          eta: 0,
          status: 'downloading'
        })
      }
    })
    await this.finishExternalFile(file, runtime, settings, job, candidate, track, startedAt, tool)
  }

  private async finishExternalFile(
    file: string,
    runtime: Runtime,
    settings: AppSettings,
    job: NonNullable<ReturnType<LibraryStore['getDownload']>>,
    candidate: Candidate,
    track: Track,
    startedAt: number,
    tool: string
  ): Promise<void> {
    const probe = await probeAudio(file)
    if (!probe.hasAudio || !probe.durationMs || probe.durationMs <= 0) {
      await rm(file, { force: true })
      throw new AppError('invalid_audio', `${tool} produced a file without a valid audio stream`)
    }

    const ext = (file.split('.').pop() || 'm4a').toLowerCase()
    const destination = await this.pickDestination(settings, track, ext)
    await mkdir(join(destination, '..'), { recursive: true })

    const coverPath = await this.fetchCover(candidate.coverUrl)
    try {
      await tagAudio(file, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        trackNumber: track.position + 1,
        coverPath
      })
    } finally {
      if (coverPath) await rm(coverPath, { force: true }).catch(() => undefined)
    }

    await rm(destination, { force: true })
    try {
      await rename(file, destination)
    } catch {
      await copyFile(file, destination)
      await rm(file, { force: true })
    }
    const bytes = (await stat(destination)).size

    this.deps.store.upsertDownloadJob({
      ...job,
      destPath: destination,
      status: 'completed',
      bytesDone: bytes,
      bytesTotal: bytes,
      startedAt,
      finishedAt: Date.now(),
      attempts: job.attempts,
      strategy: 'external',
      externalTool: tool,
      externalUrl: candidate.directUrl
    })
    this.deps.store.updateTrackStatus(track.id, 'downloaded')
    this.deps.emitProgress({
      downloadId: runtime.id,
      bytesDone: bytes,
      bytesTotal: bytes,
      speed: 0,
      eta: 0,
      status: 'completed'
    })
  }

  private async handleFailure(runtime: Runtime, job: NonNullable<ReturnType<LibraryStore['getDownload']>>, track: Track, err: unknown): Promise<void> {
    if (runtime.paused) {
      this.deps.store.updateDownloadStatus(runtime.id, 'paused')
      this.deps.emitProgress({ downloadId: runtime.id, bytesDone: job.bytesDone, bytesTotal: job.bytesTotal ?? 0, speed: 0, eta: 0, status: 'paused' })
      return
    }
    if (runtime.cancelled || (err instanceof AppError && err.code === 'cancelled')) {
      this.deps.store.updateDownloadStatus(runtime.id, 'cancelled')
      this.deps.store.updateTrackStatus(track.id, 'pending')
      this.deps.emitProgress({ downloadId: runtime.id, bytesDone: job.bytesDone, bytesTotal: job.bytesTotal ?? 0, speed: 0, eta: 0, status: 'cancelled' })
      return
    }
    const message = err instanceof Error ? err.message : String(err)
    const attempts = job.attempts + 1
    const retryable = err instanceof AppError ? ['network_error'].includes(err.code) : true
    if (retryable && attempts < 3) {
      logger.warn('Retrying download', { id: runtime.id, attempts, error: message })
      this.deps.store.upsertDownloadJob({ ...job, status: 'queued', attempts, error: message })
      if (!this.queue.includes(runtime.id)) this.queue.push(runtime.id)
      return
    }
    this.deps.store.updateDownloadStatus(runtime.id, 'failed', message, Date.now())
    this.deps.store.upsertDownloadJob({ ...job, status: 'failed', attempts, error: message })
    this.deps.store.updateTrackStatus(track.id, 'error')
    this.deps.emitProgress({ downloadId: runtime.id, bytesDone: job.bytesDone, bytesTotal: job.bytesTotal ?? 0, speed: 0, eta: 0, status: 'failed' })
    this.deps.emitNotice?.('error', `Download failed: ${message}`)
  }

  private async resolveDirectUrl(candidate: Candidate, signal: AbortSignal): Promise<string | null> {
    if (candidate.directUrl) return candidate.directUrl
    const adapter = this.deps.sources.get(candidate.source)
    if (adapter && candidate.pageUrl) {
      const resolved = await adapter.resolve(candidate.pageUrl, signal)
      if (resolved?.directUrl) return resolved.directUrl
      const html = await this.deps.http.text(candidate.pageUrl, { signal, timeoutMs: 20000 })
      const audio = bestAudio(html.text, candidate.pageUrl)
      if (audio) return audio.url
    }
    if (candidate.pageUrl && candidate.pageUrl.startsWith('http')) {
      const html = await this.deps.http.text(candidate.pageUrl, { signal, timeoutMs: 20000 })
      const audio = bestAudio(html.text, candidate.pageUrl)
      return audio?.url ?? null
    }
    return null
  }

  private async pickDestination(settings: AppSettings, track: Track, ext: string): Promise<string> {
    const playlist = this.deps.store.getPlaylist(track.playlistId)
    const base = buildDestination({
      settings,
      track,
      playlistTitle: playlist?.title ?? 'Offline Music Sync',
      extension: ext
    })
    for (let attempt = 1; attempt <= 50; attempt += 1) {
      const candidatePath = withCollisionSuffix(base, attempt)
      if (!(await exists(candidatePath))) return candidatePath
    }
    return withCollisionSuffix(base, Date.now())
  }

  private async fetchCover(url: string | undefined): Promise<string | undefined> {
    if (!url) return undefined
    try {
      const res = await this.deps.http.fetch(url, { timeoutMs: 15000, retries: 1, maxRedirects: 3 })
      if (!res.ok) return undefined
      const bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) return undefined
      const path = join(tmpdir(), `oms-cover-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`)
      await writeFile(path, bytes)
      return path
    } catch (err) {
      logger.debug('Cover fetch failed', { error: String(err) })
      return undefined
    }
  }

  stop(): void {
    this.stopped = true
    for (const runtime of this.runtimes.values()) runtime.controller?.abort()
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'unknown'
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}
