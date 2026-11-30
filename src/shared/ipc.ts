import { z } from 'zod'
import { EVENTS, IPC } from './channels'
import type {
  AppSettings,
  Candidate,
  DownloadJob,
  DownloadProgress,
  Playlist,
  ResolvedPlaylist,
  SearchProgress,
  SourceInfo,
  ToolReport,
  Track
} from './types'

export { EVENTS, IPC }

export const secretKeys = [
  'spotify_refresh_token',
  'apple_developer_token',
  'apple_music_user_token',
  'source_cookies'
] as const
export type SecretKey = (typeof secretKeys)[number]

export const zUrl = z.string().trim().min(1, 'URL is required').max(4096)
export const zId = z.string().min(1).max(200)

export const zResolveRequest = z.object({ url: zUrl })
export const zSearchStart = z.object({
  trackIds: z.array(zId).min(1).max(5000),
  sourceIds: z.array(zId).max(200).optional()
})
export const zJobRequest = z.object({ jobId: zId })
export const zMatchList = z.object({ trackId: zId })
export const zMatchChoose = z.object({ trackId: zId, candidateId: zId })
export const zEnqueue = z.object({ trackIds: z.array(zId).min(1).max(5000) })
export const zDownloadRequest = z.object({ downloadId: zId })
export const zPlaylistRequest = z.object({ playlistId: zId })
export const zOpenPath = z.object({ path: z.string().min(1).max(4096) })
export const zSourceId = z.object({ id: zId })
export const zSourceToggle = z.object({ id: zId, enabled: z.boolean() })
export const zSourcesHealth = z.object({ id: zId.optional() })
export const zSecretSet = z.object({
  key: z.enum(secretKeys),
  value: z.string().min(1).max(20000)
})
export const zSecretKey = z.object({ key: z.enum(secretKeys) })
export const zToolsInstall = z.object({
  tools: z.array(z.enum(['gamdl', 'spotdl'])).max(2).optional()
})
export const zDirectAccept = z.object({ acceptedVersion: z.string().min(1).max(50) })

export const qualityPreferenceSchema = z.enum([
  'flac',
  'mp3_320',
  'm4a_256',
  'mp3_128',
  'best'
])

export const zSettingsPatch = z.object({
  language: z.enum(['fa', 'en']).optional(),
  downloadDir: z.string().min(1).max(2048).optional(),
  qualityPreference: qualityPreferenceSchema.optional(),
  allowDownconvert: z.boolean().optional(),
  namingTemplate: z.string().min(1).max(300).optional(),
  createAlbumFolders: z.boolean().optional(),
  concurrency: z
    .object({
      global: z.number().int().min(1).max(10),
      perHost: z.number().int().min(1).max(5)
    })
    .optional(),
  sourceOrder: z.array(z.string()).max(200).optional(),
  enabledSources: z.array(z.string()).max(200).optional(),
  proxyUrl: z.string().max(2048).optional(),
  spotify: z
    .object({
      clientId: z.string().max(200).optional(),
      connected: z.boolean()
    })
    .optional(),
  appleMusic: z.object({ developerTokenSet: z.boolean() }).optional(),
  requestDelayMs: z.number().int().min(0).max(10000).optional(),
  writeLyrics: z.boolean().optional(),
  exportMissingCsv: z.boolean().optional(),
  tools: z
    .object({
      ytDlpEnabled: z.boolean(),
      youtubeSearchEnabled: z.boolean(),
      spotdlPath: z.string().max(2048).optional(),
      gamdlPath: z.string().max(2048).optional(),
      pythonToolsInstalled: z.boolean()
    })
    .optional(),
  directDownloads: z
    .object({
      enabled: z.boolean(),
      acceptedAt: z.number().int().optional(),
      acceptedVersion: z.string().max(50),
      tool: z.enum(['auto', 'yt-dlp', 'spotdl', 'gamdl']),
      cookiesFile: z.string().max(2048).optional(),
      audioFormat: z.enum(['best', 'm4a', 'mp3']),
      perSource: z.object({
        spotify: z.boolean(),
        apple: z.boolean(),
        youtube: z.boolean(),
        soundcloud: z.boolean()
      })
    })
    .optional()
})

export type SettingsPatch = z.infer<typeof zSettingsPatch>

export interface IpcResults {
  [IPC.playlistResolve]: ResolvedPlaylist
  [IPC.playlistDelete]: { ok: boolean }
  [IPC.searchStart]: { jobId: string }
  [IPC.searchCancel]: { ok: boolean }
  [IPC.matchList]: Candidate[]
  [IPC.matchChoose]: Candidate
  [IPC.downloadEnqueue]: { downloadIds: string[] }
  [IPC.directEnqueue]: { downloadIds: string[] }
  [IPC.downloadPause]: DownloadJob
  [IPC.downloadResume]: DownloadJob
  [IPC.downloadCancel]: DownloadJob
  [IPC.downloadRetry]: DownloadJob
  [IPC.downloadList]: DownloadJob[]
  [IPC.settingsGet]: AppSettings
  [IPC.settingsSet]: AppSettings
  [IPC.sourcesList]: SourceInfo[]
  [IPC.sourcesHealth]: SourceInfo[]
  [IPC.sourcesToggle]: SourceInfo[]
  [IPC.libraryList]: Playlist[]
  [IPC.libraryGet]: { playlist: Playlist; tracks: Track[] }
  [IPC.libraryExportMissing]: { path: string; count: number }
  [IPC.shellOpenPath]: { ok: boolean }
  [IPC.shellChooseDir]: { path?: string }
  [IPC.secretsSet]: { ok: boolean; encrypted: boolean }
  [IPC.secretsHas]: { present: boolean }
  [IPC.secretsClear]: { ok: boolean }
  [IPC.spotifyConnect]: { ok: boolean; connected: boolean; error?: string }
  [IPC.spotifyDisconnect]: { ok: boolean }
  [IPC.toolsStatus]: ToolReport
  [IPC.toolsRefresh]: ToolReport
  [IPC.toolsInstall]: ToolReport
  [IPC.toolsRemove]: ToolReport
  [IPC.directAccept]: AppSettings
  [IPC.directDetect]: ToolReport
  [IPC.appInfo]: {
    version: string
    platform: string
    safeStorageAvailable: boolean
    userDataPath: string
    downloadDir: string
  }
  [IPC.logsTail]: string[]
}

export interface IpcRequests {
  [IPC.playlistResolve]: z.infer<typeof zResolveRequest>
  [IPC.playlistDelete]: z.infer<typeof zPlaylistRequest>
  [IPC.searchStart]: z.infer<typeof zSearchStart>
  [IPC.searchCancel]: z.infer<typeof zJobRequest>
  [IPC.matchList]: z.infer<typeof zMatchList>
  [IPC.matchChoose]: z.infer<typeof zMatchChoose>
  [IPC.downloadEnqueue]: z.infer<typeof zEnqueue>
  [IPC.directEnqueue]: z.infer<typeof zEnqueue>
  [IPC.downloadPause]: z.infer<typeof zDownloadRequest>
  [IPC.downloadResume]: z.infer<typeof zDownloadRequest>
  [IPC.downloadCancel]: z.infer<typeof zDownloadRequest>
  [IPC.downloadRetry]: z.infer<typeof zDownloadRequest>
  [IPC.downloadList]: Record<string, never>
  [IPC.settingsGet]: Record<string, never>
  [IPC.settingsSet]: SettingsPatch
  [IPC.sourcesList]: Record<string, never>
  [IPC.sourcesHealth]: z.infer<typeof zSourcesHealth>
  [IPC.sourcesToggle]: z.infer<typeof zSourceToggle>
  [IPC.libraryList]: Record<string, never>
  [IPC.libraryGet]: z.infer<typeof zPlaylistRequest>
  [IPC.libraryExportMissing]: z.infer<typeof zPlaylistRequest>
  [IPC.shellOpenPath]: z.infer<typeof zOpenPath>
  [IPC.shellChooseDir]: Record<string, never>
  [IPC.secretsSet]: z.infer<typeof zSecretSet>
  [IPC.secretsHas]: z.infer<typeof zSecretKey>
  [IPC.secretsClear]: z.infer<typeof zSecretKey>
  [IPC.spotifyConnect]: Record<string, never>
  [IPC.spotifyDisconnect]: Record<string, never>
  [IPC.toolsStatus]: Record<string, never>
  [IPC.toolsRefresh]: Record<string, never>
  [IPC.toolsInstall]: z.infer<typeof zToolsInstall>
  [IPC.toolsRemove]: Record<string, never>
  [IPC.directAccept]: z.infer<typeof zDirectAccept>
  [IPC.directDetect]: Record<string, never>
  [IPC.appInfo]: Record<string, never>
  [IPC.logsTail]: Record<string, never>
}

export type IpcChannel = keyof IpcResults

export interface EventPayloads {
  [EVENTS.searchProgress]: SearchProgress
  [EVENTS.downloadProgress]: DownloadProgress
  [EVENTS.libraryChanged]: { playlistId?: string }
  [EVENTS.notice]: { level: 'info' | 'warn' | 'error'; message: string }
}

export type EventName = keyof EventPayloads

export interface RendererApi {
  invoke<C extends IpcChannel>(channel: C, payload: IpcRequests[C]): Promise<IpcResults[C]>
  on<E extends EventName>(event: E, cb: (payload: EventPayloads[E]) => void): () => void
}
