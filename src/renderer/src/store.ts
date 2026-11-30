import { create } from 'zustand'
import { EVENTS, IPC, type SettingsPatch } from '@shared/ipc'
import { langOf, translate, type Lang } from './i18n'
import type {
  AppSettings,
  Candidate,
  DownloadJob,
  DownloadProgress,
  Playlist,
  SearchProgress,
  SourceInfo,
  Track
} from '@shared/types'

export type Tab = 'main' | 'matches' | 'downloads' | 'settings' | 'logs'

export interface Notice {
  id: string
  level: 'info' | 'warn' | 'error'
  message: string
}

interface AppInfo {
  version: string
  platform: string
  safeStorageAvailable: boolean
  userDataPath: string
  downloadDir: string
}

interface AppState {
  initialized: boolean
  initError: string | null
  tab: Tab
  busy: boolean
  language: Lang
  t: (key: string, vars?: Record<string, string | number>) => string
  settings: AppSettings | null
  appInfo: AppInfo | null
  sources: SourceInfo[]
  playlists: Playlist[]
  activePlaylist: Playlist | null
  tracks: Track[]
  selected: string[]
  candidates: Record<string, Candidate[]>
  downloads: DownloadJob[]
  downloadProgress: Record<string, DownloadProgress>
  searchStates: Record<string, string>
  notices: Notice[]
  logs: string[]
  logsError: string | null

  init: () => Promise<void>
  setTab: (tab: Tab) => void
  resolveUrl: (url: string) => Promise<void>
  selectPlaylist: (id: string) => Promise<void>
  refreshPlaylists: () => Promise<void>
  refreshTracks: () => Promise<void>
  refreshDownloads: () => Promise<void>
  runSearch: (trackIds: string[]) => Promise<void>
  loadCandidates: (trackId: string) => Promise<void>
  chooseCandidate: (trackId: string, candidateId: string) => Promise<void>
  enqueue: (trackIds: string[]) => Promise<void>
  enqueueDirect: (trackIds: string[]) => Promise<void>
  downloadAction: (action: 'pause' | 'resume' | 'cancel' | 'retry', id: string) => Promise<void>
  saveSettings: (patch: SettingsPatch) => Promise<void>
  toggleSource: (id: string, enabled: boolean) => Promise<void>
  checkHealth: (id?: string) => Promise<void>
  exportMissing: () => Promise<void>
  openDownloadFolder: (path?: string) => Promise<void>
  loadLogs: () => Promise<void>
  toggleSelect: (id: string) => void
  selectAll: (ids: string[]) => void
  pushNotice: (level: Notice['level'], message: string) => void
  dismissNotice: (id: string) => void
}

export const useApp = create<AppState>((set, get) => ({
  initialized: false,
  initError: null,
  tab: 'main',
  busy: false,
  language: 'fa',
  t: (key, vars) => translate(get().language, key, vars),
  settings: null,
  appInfo: null,
  sources: [],
  playlists: [],
  activePlaylist: null,
  tracks: [],
  selected: [],
  candidates: {},
  downloads: [],
  downloadProgress: {},
  searchStates: {},
  notices: [],
  logs: [],
  logsError: null,

  init: async () => {
    if (get().initialized) return
    set({ initError: null })
    try {
      if (!window.api) {
        throw new Error('window.api is unavailable — the preload script failed to load')
      }
      const [settings, sources, playlists, appInfo, downloads] = await Promise.all([
        window.api.invoke(IPC.settingsGet, {}),
        window.api.invoke(IPC.sourcesList, {}),
        window.api.invoke(IPC.libraryList, {}),
        window.api.invoke(IPC.appInfo, {}),
        window.api.invoke(IPC.downloadList, {})
      ])
      set({
        settings,
        sources,
        playlists,
        appInfo,
        downloads,
        initialized: true,
        initError: null,
        language: langOf(settings)
      })

      bindEvents()
    } catch (err) {
      const message = errorMessage(err)
      set({ initError: message })
      get().pushNotice('error', message)
    }
  },

  setTab: (tab) => set({ tab }),

  resolveUrl: async (url) => {
    if (!url.trim()) return
    set({ busy: true })
    try {
      const result = await window.api.invoke(IPC.playlistResolve, { url: url.trim() })
      set((state) => ({
        activePlaylist: result.playlist,
        tracks: result.tracks,
        selected: [],
        candidates: {},
        tab: 'main',
        playlists: [result.playlist, ...state.playlists.filter((p) => p.id !== result.playlist.id)]
      }))
      get().pushNotice('info', get().t('notice.resolved', { count: result.tracks.length, source: result.playlist.source }))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    } finally {
      set({ busy: false })
    }
  },

  selectPlaylist: async (id) => {
    try {
      const result = await window.api.invoke(IPC.libraryGet, { playlistId: id })
      set({ activePlaylist: result.playlist, tracks: result.tracks, selected: [], candidates: {} })
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  refreshPlaylists: async () => {
    try {
      set({ playlists: await window.api.invoke(IPC.libraryList, {}) })
    } catch {
      // ignore
    }
  },

  refreshTracks: async () => {
    const playlist = get().activePlaylist
    if (!playlist) return
    try {
      const result = await window.api.invoke(IPC.libraryGet, { playlistId: playlist.id })
      set({ activePlaylist: result.playlist, tracks: result.tracks })
    } catch {
      // ignore
    }
  },

  refreshDownloads: async () => {
    try {
      set({ downloads: await window.api.invoke(IPC.downloadList, {}) })
    } catch {
      // ignore
    }
  },

  runSearch: async (trackIds) => {
    if (trackIds.length === 0) return
    try {
      await window.api.invoke(IPC.searchStart, { trackIds })
      set((state) => ({
        tracks: state.tracks.map((t) =>
          trackIds.includes(t.id) ? { ...t, status: 'searching' } : t
        )
      }))
      get().pushNotice('info', get().t('notice.searching', { count: trackIds.length }))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  loadCandidates: async (trackId) => {
    try {
      const list = await window.api.invoke(IPC.matchList, { trackId })
      set((state) => ({ candidates: { ...state.candidates, [trackId]: list } }))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  chooseCandidate: async (trackId, candidateId) => {
    try {
      await window.api.invoke(IPC.matchChoose, { trackId, candidateId })
      await get().loadCandidates(trackId)
      await get().refreshTracks()
      get().pushNotice('info', get().t('notice.candidateSelected'))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  enqueue: async (trackIds) => {
    if (trackIds.length === 0) return
    try {
      const result = await window.api.invoke(IPC.downloadEnqueue, { trackIds })
      await get().refreshDownloads()
      if (result.downloadIds.length === 0) {
        get().pushNotice('warn', get().t('notice.nothingToDownload'))
      } else {
        get().pushNotice('info', get().t('notice.queued', { count: result.downloadIds.length }))
        set({ tab: 'downloads' })
      }
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  enqueueDirect: async (trackIds) => {
    if (trackIds.length === 0) return
    try {
      const result = await window.api.invoke(IPC.directEnqueue, { trackIds })
      await get().refreshDownloads()
      if (result.downloadIds.length === 0) {
        get().pushNotice('warn', get().t('notice.noDirect'))
      } else {
        get().pushNotice(
          'warn',
          get().t('notice.directQueued', { count: result.downloadIds.length })
        )
        set({ tab: 'downloads' })
      }
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  downloadAction: async (action, id) => {
    try {
      const channel =
        action === 'pause'
          ? IPC.downloadPause
          : action === 'resume'
            ? IPC.downloadResume
            : action === 'cancel'
              ? IPC.downloadCancel
              : IPC.downloadRetry
      await window.api.invoke(channel, { downloadId: id })
      await get().refreshDownloads()
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  saveSettings: async (patch) => {
    try {
      const settings = await window.api.invoke(IPC.settingsSet, patch)
      set({ settings, language: langOf(settings) })
      if (patch.enabledSources) set({ sources: await window.api.invoke(IPC.sourcesList, {}) })
      get().pushNotice('info', get().t('notice.settingsSaved'))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  toggleSource: async (id, enabled) => {
    try {
      set({ sources: await window.api.invoke(IPC.sourcesToggle, { id, enabled }) })
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  checkHealth: async (id) => {
    try {
      const sources = await window.api.invoke(IPC.sourcesHealth, id ? { id } : {})
      set({ sources })
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  exportMissing: async () => {
    const playlist = get().activePlaylist
    if (!playlist) return
    try {
      const result = await window.api.invoke(IPC.libraryExportMissing, { playlistId: playlist.id })
      get().pushNotice('info', get().t('notice.exported', { count: result.count }))
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  openDownloadFolder: async (path) => {
    const settings = get().settings
    const target = path ?? settings?.downloadDir
    if (!target) return
    try {
      await window.api.invoke(IPC.shellOpenPath, { path: target })
    } catch (err) {
      get().pushNotice('error', errorMessage(err))
    }
  },

  loadLogs: async () => {
    try {
      const logs = await window.api.invoke(IPC.logsTail, {})
      set({ logs, logsError: null })
    } catch (err) {
      const message = errorMessage(err)
      set({ logsError: message })
      get().pushNotice('error', get().t('notice.logsLoadFailed', { error: message }))
    }
  },

  toggleSelect: (id) =>
    set((state) => ({
      selected: state.selected.includes(id)
        ? state.selected.filter((x) => x !== id)
        : [...state.selected, id]
    })),

  selectAll: (ids) =>
    set((state) => ({ selected: state.selected.length === ids.length ? [] : [...ids] })),

  pushNotice: (level, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    set((state) => ({ notices: [...state.notices, { id, level, message }] }))
    setTimeout(() => get().dismissNotice(id), 6000)
  },

  dismissNotice: (id) =>
    set((state) => ({ notices: state.notices.filter((n) => n.id !== id) }))
}))

let eventsBound = false

function bindEvents(): void {
  if (eventsBound) return
  eventsBound = true
  window.api.on(EVENTS.searchProgress, (progress: SearchProgress) => {
    useApp.setState((state) => ({
      searchStates: { ...state.searchStates, [`${progress.trackId}|${progress.source}`]: progress.state }
    }))
    if (progress.trackId && progress.state === 'searching') {
      useApp.setState((state) => ({
        tracks: state.tracks.map((t) => (t.id === progress.trackId ? { ...t, status: 'searching' } : t))
      }))
    }
    if (progress.source === '*') void useApp.getState().refreshTracks()
  })

  window.api.on(EVENTS.downloadProgress, (progress: DownloadProgress) => {
    useApp.setState((state) => ({
      downloadProgress: { ...state.downloadProgress, [progress.downloadId]: progress }
    }))
    if (['completed', 'failed', 'cancelled', 'paused'].includes(progress.status)) {
      void useApp.getState().refreshDownloads()
      void useApp.getState().refreshTracks()
    }
  })

  window.api.on(EVENTS.libraryChanged, () => {
    void useApp.getState().refreshPlaylists()
  })

  window.api.on(EVENTS.notice, (notice: { level: Notice['level']; message: string }) => {
    useApp.getState().pushNotice(notice.level, notice.message)
  })
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.replace(/^\[[a-z_]+\]\s*/, '')
  return String(err)
}
