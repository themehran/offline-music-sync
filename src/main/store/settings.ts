import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings } from '@shared/types'
import type { SettingsPatch } from '@shared/ipc'
import type { LibraryStore } from '../db/library-store'

export function defaultSettings(sourceIds: string[]): AppSettings {
  return {
    language: 'fa',
    downloadDir: join(homedir(), 'Music', 'OfflineMusicSync'),
    qualityPreference: 'best',
    allowDownconvert: false,
    namingTemplate: '{artist} - {title}',
    createAlbumFolders: false,
    concurrency: { global: 3, perHost: 1 },
    sourceOrder: [...sourceIds],
    enabledSources: [...sourceIds],
    proxyUrl: undefined,
    spotify: { connected: false },
    appleMusic: { developerTokenSet: false },
    requestDelayMs: 750,
    writeLyrics: false,
    exportMissingCsv: true,
    tools: {
      ytDlpEnabled: true,
      youtubeSearchEnabled: true,
      pythonToolsInstalled: false
    },
    directDownloads: {
      enabled: false,
      acceptedVersion: '1',
      tool: 'auto',
      audioFormat: 'best',
      perSource: { spotify: false, apple: false, youtube: true, soundcloud: true }
    }
  }
}

const SETTING_KEYS: Array<keyof AppSettings> = [
  'language',
  'downloadDir',
  'qualityPreference',
  'allowDownconvert',
  'namingTemplate',
  'createAlbumFolders',
  'concurrency',
  'sourceOrder',
  'enabledSources',
  'proxyUrl',
  'spotify',
  'appleMusic',
  'requestDelayMs',
  'writeLyrics',
  'exportMissingCsv',
  'tools',
  'directDownloads'
]

export class SettingsStore {
  constructor(
    private store: LibraryStore,
    private defaults: AppSettings
  ) {}

  get(): AppSettings {
    const stored = this.store.getAllSettings()
    const merged: AppSettings = { ...this.defaults }
    for (const key of SETTING_KEYS) {
      const value = stored[key]
      if (value === undefined || value === null) continue
      if (key === 'concurrency' && typeof value === 'object') {
        const c = value as Partial<AppSettings['concurrency']>
        merged.concurrency = {
          global: clampInt(c.global, 1, 10, this.defaults.concurrency.global),
          perHost: clampInt(c.perHost, 1, 5, this.defaults.concurrency.perHost)
        }
      } else if (key === 'spotify' && typeof value === 'object') {
        const s = value as Partial<AppSettings['spotify']>
        merged.spotify = {
          clientId: typeof s.clientId === 'string' && s.clientId ? s.clientId : undefined,
          connected: Boolean(s.connected)
        }
      } else if (key === 'appleMusic' && typeof value === 'object') {
        merged.appleMusic = { developerTokenSet: Boolean((value as { developerTokenSet?: boolean }).developerTokenSet) }
      } else if (key === 'tools' && typeof value === 'object') {
        const t = value as Partial<AppSettings['tools']>
        merged.tools = {
          ytDlpEnabled: typeof t.ytDlpEnabled === 'boolean' ? t.ytDlpEnabled : this.defaults.tools.ytDlpEnabled,
          youtubeSearchEnabled:
            typeof t.youtubeSearchEnabled === 'boolean'
              ? t.youtubeSearchEnabled
              : this.defaults.tools.youtubeSearchEnabled,
          spotdlPath: typeof t.spotdlPath === 'string' && t.spotdlPath ? t.spotdlPath : undefined,
          gamdlPath: typeof t.gamdlPath === 'string' && t.gamdlPath ? t.gamdlPath : undefined,
          pythonToolsInstalled: Boolean(t.pythonToolsInstalled)
        }
      } else if (key === 'directDownloads' && typeof value === 'object') {
        const d = value as Partial<AppSettings['directDownloads']>
        const per = (d.perSource ?? {}) as Partial<AppSettings['directDownloads']['perSource']>
        merged.directDownloads = {
          enabled: Boolean(d.enabled),
          acceptedAt: typeof d.acceptedAt === 'number' ? d.acceptedAt : undefined,
          acceptedVersion: typeof d.acceptedVersion === 'string' ? d.acceptedVersion : '1',
          tool: d.tool === 'yt-dlp' || d.tool === 'spotdl' || d.tool === 'gamdl' ? d.tool : 'auto',
          cookiesFile: typeof d.cookiesFile === 'string' && d.cookiesFile ? d.cookiesFile : undefined,
          audioFormat: d.audioFormat === 'm4a' || d.audioFormat === 'mp3' ? d.audioFormat : 'best',
          perSource: {
            spotify: Boolean(per.spotify),
            apple: Boolean(per.apple),
            youtube: per.youtube !== false,
            soundcloud: per.soundcloud !== false
          }
        }
      } else if (key === 'enabledSources' && Array.isArray(value)) {
        merged.enabledSources = value.filter((v): v is string => typeof v === 'string')
      } else if (key === 'sourceOrder' && Array.isArray(value)) {
        merged.sourceOrder = value.filter((v): v is string => typeof v === 'string')
      } else if (key === 'language') {
        merged.language = value === 'en' ? 'en' : 'fa'
      } else if (key === 'proxyUrl') {
        merged.proxyUrl = typeof value === 'string' && value ? value : undefined
      } else {
        ;(merged as unknown as Record<string, unknown>)[key] = value
      }
    }
    if (merged.sourceOrder.length === 0) merged.sourceOrder = [...this.defaults.sourceOrder]
    const sourcesConfigured = stored.sourcesConfigured === true
    if (!sourcesConfigured && merged.enabledSources.length === 0) {
      merged.enabledSources = [...this.defaults.enabledSources]
    }
    return merged
  }

  patch(patch: SettingsPatch): AppSettings {
    const current = this.get()
    const next: AppSettings = { ...current }
    if (patch.language !== undefined) next.language = patch.language
    if (patch.downloadDir !== undefined) next.downloadDir = patch.downloadDir
    if (patch.qualityPreference !== undefined) next.qualityPreference = patch.qualityPreference
    if (patch.allowDownconvert !== undefined) next.allowDownconvert = patch.allowDownconvert
    if (patch.namingTemplate !== undefined) next.namingTemplate = patch.namingTemplate
    if (patch.createAlbumFolders !== undefined) next.createAlbumFolders = patch.createAlbumFolders
    if (patch.concurrency !== undefined) next.concurrency = patch.concurrency
    if (patch.sourceOrder !== undefined) next.sourceOrder = patch.sourceOrder
    if (patch.enabledSources !== undefined) next.enabledSources = patch.enabledSources
    if (patch.proxyUrl !== undefined) next.proxyUrl = patch.proxyUrl || undefined
    if (patch.spotify !== undefined) {
      next.spotify = {
        clientId: patch.spotify.clientId ?? current.spotify.clientId,
        connected: patch.spotify.connected
      }
    }
    if (patch.appleMusic !== undefined) next.appleMusic = patch.appleMusic
    if (patch.requestDelayMs !== undefined) next.requestDelayMs = patch.requestDelayMs
    if (patch.writeLyrics !== undefined) next.writeLyrics = patch.writeLyrics
    if (patch.exportMissingCsv !== undefined) next.exportMissingCsv = patch.exportMissingCsv
    if (patch.tools !== undefined) next.tools = patch.tools
    if (patch.directDownloads !== undefined) next.directDownloads = patch.directDownloads

    for (const key of SETTING_KEYS) {
      this.store.setSetting(key, next[key] ?? null)
    }
    if (patch.enabledSources !== undefined) this.store.setSetting('sourcesConfigured', true)
    return next
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.round(value) : fallback
  return Math.min(max, Math.max(min, n))
}
