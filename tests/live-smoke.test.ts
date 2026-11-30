import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppContext, type EventBus } from '../src/main/app-context'
import { probeAudio } from '../src/main/download/ffmpeg'

const LIVE = process.env.OMS_LIVE === '1'

// Public, well-known Radiojavan playlist used only for an opt-in smoke test.
const PLAYLIST = 'https://play.radiojavan.com/playlist/mp3/ccd3d0d1a875'

describe.skipIf(!LIVE)('live end-to-end smoke', () => {
  let workDir: string
  let context: AppContext

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'oms-live-'))
    const bus: EventBus = { emit: () => undefined }
    context = new AppContext({
      userDataPath: workDir,
      appVersion: '0.0.0-test',
      platform: process.platform,
      openExternal: async () => undefined,
      cipher: null,
      bus,
      safeStorageAvailable: false
    })
  }, 120000)

  afterAll(() => {
    context?.close()
    rmSync(workDir, { recursive: true, force: true })
  })

  it('resolves, searches, and downloads one Radiojavan track', async () => {
    const resolved = await context.resolvePlaylist(PLAYLIST)
    expect(resolved.tracks.length).toBeGreaterThan(0)
    const track = resolved.tracks[0]

    const settings = context.getSettings()
    context.patchSettings({ downloadDir: join(workDir, 'music'), requestDelayMs: 250 })
    expect(context.getSettings().downloadDir).toBe(join(workDir, 'music'))
    expect(settings.qualityPreference).toBeTruthy()

    context.startSearch([track.id])
    let status: string
    for (let i = 0; i < 240; i += 1) {
      status = context.store.getTrack(track.id)?.status ?? 'pending'
      if (status !== 'pending' && status !== 'searching') break
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    const candidates = context.store.listCandidates(track.id)
    expect(candidates.length).toBeGreaterThan(0)

    const chosen = candidates.find((c) => c.status === 'chosen') ?? candidates[0]
    expect(chosen.directUrl).toMatch(/^https?:\/\//)

    const { downloadIds } = context.downloads.enqueue([track.id])
    expect(downloadIds.length).toBe(1)
    let job = context.store.getDownload(downloadIds[0])
    for (let i = 0; i < 240 && job; i += 1) {
      if (job.status === 'completed' || job.status === 'failed') break
      await new Promise((resolve) => setTimeout(resolve, 500))
      job = context.store.getDownload(downloadIds[0])
    }
    expect(job?.status).toBe('completed')
    expect(job?.destPath && existsSync(job.destPath)).toBe(true)
    const probe = await probeAudio(job!.destPath!)
    expect(probe.hasAudio).toBe(true)
    expect(probe.durationMs ?? 0).toBeGreaterThan(1000)
  }, 240000)
})
