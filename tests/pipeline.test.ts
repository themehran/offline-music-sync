import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { AppError } from '@shared/types'
import { HttpClient } from '../src/main/net/http'
import { downloadFile } from '../src/main/download/pipeline'
import { ffmpegPath, probeAudio } from '../src/main/download/ffmpeg'

const execFileAsync = promisify(execFile)
process.env.OMS_ALLOW_PRIVATE_NET = '1'

let server: Server
let baseUrl: string
let audio: Buffer
let workDir: string

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'oms-pipeline-'))
  const source = join(workDir, 'source.mp3')
  await execFileAsync(ffmpegPath(), [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    source
  ])
  audio = readFileSync(source)

  let rateLimited = false
  server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (url.startsWith('/full.mp3')) {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': audio.length })
      res.end(audio)
      return
    }
    if (url.startsWith('/range.mp3')) {
      const range = req.headers.range
      if (range) {
        const match = /bytes=(\d+)-/.exec(range)
        const start = match ? Number(match[1]) : 0
        const slice = audio.subarray(start)
        res.writeHead(206, {
          'content-type': 'audio/mpeg',
          'content-length': slice.length,
          'content-range': `bytes ${start}-${audio.length - 1}/${audio.length}`,
          etag: '"v1"'
        })
        res.end(slice)
        return
      }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': audio.length, etag: '"v1"' })
      res.end(audio)
      return
    }
    if (url.startsWith('/429.mp3')) {
      if (!rateLimited) {
        rateLimited = true
        res.writeHead(429, { 'retry-after': '0' })
        res.end('slow down')
        return
      }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': audio.length })
      res.end(audio)
      return
    }
    if (url.startsWith('/html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><body>not audio</body></html>')
      return
    }
    if (url.startsWith('/truncated.mp3')) {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': audio.length + 5000 })
      res.write(audio.subarray(0, Math.floor(audio.length / 2)))
      setTimeout(() => res.destroy(), 20)
      return
    }
    if (url.startsWith('/noval.mp3')) {
      const junk = Buffer.from('this is definitely not audio data')
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': junk.length })
      res.end(junk)
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${address.port}`
}, 120000)

afterAll(() => {
  server?.close()
  rmSync(workDir, { recursive: true, force: true })
})

function http(): HttpClient {
  return new HttpClient({ requestDelayMs: 0 })
}

describe('download pipeline', () => {
  it('downloads, validates, and renames a file', async () => {
    const dest = join(workDir, 'full.mp3')
    const result = await downloadFile({
      url: `${baseUrl}/full.mp3`,
      destPath: dest,
      http: http(),
      signal: AbortSignal.timeout(30000)
    })
    expect(result.bytes).toBe(audio.length)
    expect(existsSync(dest)).toBe(true)
    expect(existsSync(`${dest}.part`)).toBe(false)
    const probe = await probeAudio(dest)
    expect(probe.hasAudio).toBe(true)
    expect(probe.durationMs).toBeGreaterThan(500)
  }, 60000)

  it('resumes from a partial file using Range', async () => {
    const dest = join(workDir, 'range.mp3')
    const part = `${dest}.part`
    writeFileSync(part, audio.subarray(0, 1200))
    writeFileSync(
      `${part}.json`,
      JSON.stringify({ url: `${baseUrl}/range.mp3`, etag: '"v1"', bytesDone: 1200 })
    )
    const result = await downloadFile({
      url: `${baseUrl}/range.mp3`,
      destPath: dest,
      http: http(),
      signal: AbortSignal.timeout(30000)
    })
    expect(result.bytes).toBe(audio.length)
    expect(readFileSync(dest)).toEqual(audio)
  }, 60000)

  it('rejects an HTML error page', async () => {
    const dest = join(workDir, 'html.mp3')
    await expect(
      downloadFile({ url: `${baseUrl}/html`, destPath: dest, http: http(), signal: AbortSignal.timeout(10000) })
    ).rejects.toMatchObject({ code: 'invalid_audio' })
    expect(existsSync(dest)).toBe(false)
  }, 30000)

  it('surfaces rate limits as network errors for the manager to retry', async () => {
    const dest = join(workDir, '429.mp3')
    await expect(
      downloadFile({ url: `${baseUrl}/429.mp3`, destPath: dest, http: http(), signal: AbortSignal.timeout(10000) })
    ).rejects.toBeInstanceOf(AppError)
  }, 30000)

  it('fails on a truncated stream', async () => {
    const dest = join(workDir, 'truncated.mp3')
    await expect(
      downloadFile({
        url: `${baseUrl}/truncated.mp3`,
        destPath: dest,
        http: http(),
        signal: AbortSignal.timeout(10000)
      })
    ).rejects.toMatchObject({ code: 'network_error' })
  }, 30000)

  it('rejects a non-audio payload', async () => {
    const dest = join(workDir, 'noval.mp3')
    await expect(
      downloadFile({ url: `${baseUrl}/noval.mp3`, destPath: dest, http: http(), signal: AbortSignal.timeout(10000) })
    ).rejects.toMatchObject({ code: 'invalid_audio' })
  }, 30000)
})
