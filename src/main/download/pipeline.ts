import { createWriteStream, existsSync } from 'node:fs'
import { readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline as streamPipeline } from 'node:stream/promises'
import type { Quality } from '@shared/types'
import { AppError } from '@shared/types'
import { detectQualityFromUrl } from '@shared/quality-detect'
import type { HttpClient } from '../net/http'
import { logger } from '../logger'
import { probeAudio } from './ffmpeg'

export interface DownloadState {
  url: string
  etag?: string
  lastModified?: string
  bytesDone: number
}

export interface DownloadResult {
  path: string
  bytes: number
  quality: Quality
  durationMs?: number
}

export interface DownloadOptions {
  url: string
  destPath: string
  http: HttpClient
  signal: AbortSignal
  onProgress?: (bytesDone: number, bytesTotal: number, speed: number, eta: number) => void
  headers?: Record<string, string>
}

function statePath(destPath: string): string {
  return `${destPath}.part.json`
}

async function readState(destPath: string, url: string): Promise<DownloadState | null> {
  const path = statePath(destPath)
  if (!existsSync(path)) return null
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as DownloadState
    if (parsed.url !== url) return null
    return parsed
  } catch {
    return null
  }
}

export async function downloadFile(opts: DownloadOptions): Promise<DownloadResult> {
  const partPath = `${opts.destPath}.part`
  let state = await readState(opts.destPath, opts.url)
  let bytesDone = 0
  try {
    bytesDone = (await stat(partPath)).size
  } catch {
    // No partial file yet.
  }
  if (state && bytesDone === 0) state = null
  if (!state) bytesDone = 0

  const headers: Record<string, string> = { ...opts.headers }
  if (bytesDone > 0 && state) {
    headers.range = `bytes=${bytesDone}-`
    const validator = state.etag || state.lastModified
    if (validator) headers['if-range'] = validator
  }

  const res = await opts.http.fetch(opts.url, {
    headers,
    signal: opts.signal,
    timeoutMs: 60000,
    retries: 0,
    maxRedirects: 5
  })

  if (res.status === 416) {
    await res.body?.cancel().catch(() => undefined)
    await rm(partPath, { force: true })
    await rm(statePath(opts.destPath), { force: true })
    throw new AppError('network_error', 'Server rejected resume range; restarting')
  }
  if (res.status !== 200 && res.status !== 206) {
    await res.body?.cancel().catch(() => undefined)
    if (res.status === 404) throw new AppError('not_found', 'Audio file returned 404')
    throw new AppError('network_error', `Download failed with HTTP ${res.status}`)
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    await res.body?.cancel().catch(() => undefined)
    throw new AppError('invalid_audio', `Server returned ${contentType} instead of audio`)
  }
  if (!res.body) throw new AppError('invalid_audio', 'Empty response body')

  let restart = res.status === 200
  let total = 0
  if (res.status === 206) {
    const contentRange = res.headers.get('content-range')
    const match = contentRange ? /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange) : null
    total = match ? Number(match[1]) : bytesDone + Number(res.headers.get('content-length') ?? 0)
  } else {
    bytesDone = 0
    restart = true
    total = Number(res.headers.get('content-length') ?? 0)
  }
  if (!Number.isFinite(total) || total < 0) total = 0

  if (restart) {
    await rm(partPath, { force: true })
    await rm(statePath(opts.destPath), { force: true })
  }

  const etag = res.headers.get('etag') ?? state?.etag
  const lastModified = res.headers.get('last-modified') ?? state?.lastModified
  const stateToWrite: DownloadState = { url: opts.url, etag, lastModified, bytesDone }
  await writeFile(statePath(opts.destPath), JSON.stringify(stateToWrite)).catch(() => undefined)

  let written = bytesDone
  let lastEmit = 0
  let windowStart = Date.now()
  let windowBytes = 0
  let speed = 0

  const sink = createWriteStream(partPath, { flags: restart ? 'w' : 'a' })
  const source = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream)
  source.on('data', (chunk: Buffer) => {
    written += chunk.length
    windowBytes += chunk.length
    const now = Date.now()
    if (now - windowStart >= 500) {
      speed = (windowBytes / (now - windowStart)) * 1000
      windowStart = now
      windowBytes = 0
    }
    if (now - lastEmit >= 250 || (total > 0 && written >= total)) {
      lastEmit = now
      const eta = speed > 0 && total > written ? (total - written) / speed : 0
      opts.onProgress?.(written, total, speed, eta)
    }
  })
  try {
    await streamPipeline(source, sink)
  } catch (err) {
    if (opts.signal.aborted) throw new AppError('cancelled', 'Download cancelled')
    throw new AppError('network_error', 'Download stream failed', String(err))
  }

  opts.onProgress?.(written, total || written, speed, 0)

  // Validate that the file actually contains audio.
  if (written === 0) {
    await rm(partPath, { force: true })
    throw new AppError('invalid_audio', 'Downloaded file was empty')
  }
  let probe
  try {
    probe = await probeAudio(partPath)
  } catch (err) {
    await rm(partPath, { force: true })
    throw err
  }
  if (!probe.hasAudio || !probe.durationMs || probe.durationMs <= 0) {
    await rm(partPath, { force: true })
    await rm(statePath(opts.destPath), { force: true })
    throw new AppError('invalid_audio', 'Downloaded file has no valid audio stream')
  }

  await rename(partPath, opts.destPath)
  await rm(statePath(opts.destPath), { force: true })
  logger.info('Download complete', { path: opts.destPath, bytes: written })

  return {
    path: opts.destPath,
    bytes: written,
    quality: detectQualityFromUrl(opts.url) === 'unknown' ? probe.quality : detectQualityFromUrl(opts.url),
    durationMs: probe.durationMs
  }
}

export async function cleanupPartial(destPath: string): Promise<void> {
  await unlink(`${destPath}.part`).catch(() => undefined)
  await unlink(`${destPath}.part.json`).catch(() => undefined)
}

export { statePath }
