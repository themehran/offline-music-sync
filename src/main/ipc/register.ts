import { ipcMain, shell, dialog, BrowserWindow } from 'electron'
import { homedir } from 'node:os'
import { z } from 'zod'
import { IPC } from '@shared/ipc'
import { AppError } from '@shared/types'
import type { AppContext } from '../app-context'
import { assertPathInsideRoot } from '../net/validate'
import { logger } from '../logger'

interface HandlerSpec {
  schema?: z.ZodTypeAny
  run: (payload: unknown) => Promise<unknown> | unknown
}

function parseOrThrow(schema: z.ZodTypeAny | undefined, payload: unknown): unknown {
  if (!schema) return payload
  const result = schema.safeParse(payload ?? {})
  if (!result.success) {
    const message = result.error.issues.map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`).join('; ')
    throw new AppError('adapter_error', `Invalid request: ${message}`)
  }
  return result.data
}

export function registerIpcHandlers(ctx: AppContext): void {
  const specs: Record<string, HandlerSpec> = {
    [IPC.playlistResolve]: {
      schema: z.object({ url: z.string().trim().min(1).max(4096) }),
      run: (p) => ctx.resolvePlaylist((p as { url: string }).url)
    },
    [IPC.playlistDelete]: {
      schema: z.object({ playlistId: z.string().min(1) }),
      run: (p) => ctx.deletePlaylist((p as { playlistId: string }).playlistId)
    },
    [IPC.searchStart]: {
      schema: z.object({
        trackIds: z.array(z.string().min(1)).min(1).max(5000),
        sourceIds: z.array(z.string()).max(200).optional()
      }),
      run: (p) => {
        const { trackIds, sourceIds } = p as { trackIds: string[]; sourceIds?: string[] }
        return ctx.startSearch(trackIds, sourceIds)
      }
    },
    [IPC.searchCancel]: {
      schema: z.object({ jobId: z.string().min(1) }),
      run: (p) => ({ ok: ctx.orchestrator.cancel((p as { jobId: string }).jobId) })
    },
    [IPC.matchList]: {
      schema: z.object({ trackId: z.string().min(1) }),
      run: (p) => ctx.listMatches((p as { trackId: string }).trackId)
    },
    [IPC.matchChoose]: {
      schema: z.object({ trackId: z.string().min(1), candidateId: z.string().min(1) }),
      run: (p) => {
        const { trackId, candidateId } = p as { trackId: string; candidateId: string }
        return ctx.chooseCandidate(trackId, candidateId)
      }
    },
    [IPC.downloadEnqueue]: {
      schema: z.object({ trackIds: z.array(z.string().min(1)).min(1).max(5000) }),
      run: (p) => ctx.downloads.enqueue((p as { trackIds: string[] }).trackIds)
    },
    [IPC.downloadPause]: {
      schema: z.object({ downloadId: z.string().min(1) }),
      run: (p) => ctx.downloads.pause((p as { downloadId: string }).downloadId)
    },
    [IPC.downloadResume]: {
      schema: z.object({ downloadId: z.string().min(1) }),
      run: (p) => ctx.downloads.resume((p as { downloadId: string }).downloadId)
    },
    [IPC.downloadCancel]: {
      schema: z.object({ downloadId: z.string().min(1) }),
      run: (p) => ctx.downloads.cancel((p as { downloadId: string }).downloadId)
    },
    [IPC.downloadRetry]: {
      schema: z.object({ downloadId: z.string().min(1) }),
      run: (p) => ctx.downloads.retry((p as { downloadId: string }).downloadId)
    },
    [IPC.downloadList]: { run: () => ctx.listDownloads() },
    [IPC.settingsGet]: { run: () => ctx.getSettings() },
    [IPC.settingsSet]: { run: (p) => ctx.patchSettings(p as never) },
    [IPC.sourcesList]: { run: () => ctx.sources.list() },
    [IPC.sourcesHealth]: {
      schema: z.object({ id: z.string().min(1).optional() }),
      run: (p) => ctx.sources.checkHealth((p as { id?: string }).id)
    },
    [IPC.sourcesToggle]: {
      schema: z.object({ id: z.string().min(1), enabled: z.boolean() }),
      run: (p) => {
        const { id, enabled } = p as { id: string; enabled: boolean }
        return ctx.toggleSource(id, enabled)
      }
    },
    [IPC.libraryList]: { run: () => ctx.store.listPlaylists() },
    [IPC.libraryGet]: {
      schema: z.object({ playlistId: z.string().min(1) }),
      run: (p) => {
        const { playlistId } = p as { playlistId: string }
        const playlist = ctx.store.getPlaylist(playlistId)
        if (!playlist) throw new AppError('not_found', 'Playlist not found')
        return { playlist, tracks: ctx.store.listTracks(playlistId) }
      }
    },
    [IPC.libraryExportMissing]: {
      schema: z.object({ playlistId: z.string().min(1) }),
      run: (p) => ctx.exportMissingCsv((p as { playlistId: string }).playlistId)
    },
    [IPC.shellOpenPath]: {
      schema: z.object({ path: z.string().min(1).max(4096) }),
      run: async (p) => {
        const target = (p as { path: string }).path
        const settings = ctx.getSettings()
        const withinDownloadDir = isInside(target, settings.downloadDir)
        const withinHomeMusic = isInside(target, `${homedir()}/Music/OfflineMusicSync`)
        if (!withinDownloadDir && !withinHomeMusic) {
          throw new AppError('disk_error', 'Refusing to open a path outside the download folder')
        }
        await shell.openPath(target)
        return { ok: true }
      }
    },
    [IPC.shellChooseDir]: {
      run: async () => {
        const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
        return { path: result.canceled ? undefined : result.filePaths[0] }
      }
    },
    [IPC.secretsSet]: {
      schema: z.object({ key: z.string().min(1), value: z.string().min(1).max(20000) }),
      run: (p) => {
        const { key, value } = p as { key: string; value: string }
        return ctx.setSecret(key, value)
      }
    },
    [IPC.secretsHas]: {
      schema: z.object({ key: z.string().min(1) }),
      run: (p) => ({ present: ctx.secrets.has((p as { key: string }).key) })
    },
    [IPC.secretsClear]: {
      schema: z.object({ key: z.string().min(1) }),
      run: (p) => ctx.clearSecret((p as { key: string }).key)
    },
    [IPC.spotifyConnect]: {
      run: async () => {
        const result = await ctx.spotify.connect()
        if (result.ok) {
          const current = ctx.getSettings()
          ctx.patchSettings({ spotify: { clientId: current.spotify.clientId, connected: true } })
        }
        return result
      }
    },
    [IPC.spotifyDisconnect]: {
      run: () => {
        ctx.spotify.disconnect()
        const current = ctx.getSettings()
        ctx.patchSettings({ spotify: { clientId: current.spotify.clientId, connected: false } })
        return { ok: true }
      }
    },
    [IPC.toolsStatus]: { run: () => ctx.tools() },
    [IPC.toolsRefresh]: { run: () => ctx.tools() },
    [IPC.toolsInstall]: {
      schema: z.object({ tools: z.array(z.enum(['gamdl', 'spotdl'])).max(2).optional() }),
      run: (p) => ctx.installTools((p as { tools?: Array<'gamdl' | 'spotdl'> }).tools)
    },
    [IPC.toolsRemove]: { run: () => ctx.removeTools() },
    [IPC.directAccept]: {
      schema: z.object({ acceptedVersion: z.string().min(1).max(50) }),
      run: (p) => ctx.acceptDirectDownloads((p as { acceptedVersion: string }).acceptedVersion)
    },
    [IPC.directDetect]: { run: () => ctx.tools() },
    [IPC.appInfo]: { run: () => ctx.appInfo() },
    [IPC.logsTail]: { run: () => ctx.logs() }
  }

  for (const [channel, spec] of Object.entries(specs)) {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (_event, payload: unknown) => {
      try {
        const parsed = parseOrThrow(spec.schema, payload)
        return await spec.run(parsed)
      } catch (err) {
        const code = err instanceof AppError ? err.code : 'adapter_error'
        const message = err instanceof Error ? err.message : String(err)
        const stack = err instanceof Error ? err.stack : undefined
        logger.error('IPC handler failed', { channel, code, message, stack })
        throw new Error(`[${code}] ${message}`, { cause: err })
      }
    })
  }
}

function isInside(target: string, root: string): boolean {
  try {
    assertPathInsideRoot(target, root)
    return true
  } catch {
    return false
  }
}

export function broadcast<E extends string>(channel: E, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}
