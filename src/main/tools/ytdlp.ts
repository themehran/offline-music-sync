import { spawn, execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ToolStatus } from '@shared/types'
import { AppError } from '@shared/types'
import { ffmpegPath } from '../download/ffmpeg'
import { logger } from '../logger'

const execFileAsync = promisify(execFile)
const IS_WIN = process.platform === 'win32'
const EXE = IS_WIN ? '.exe' : ''

export interface YtDlpEntry {
  id: string
  title: string
  uploader?: string
  channel?: string
  duration?: number
  webpage_url: string
  thumbnail?: string
}

export interface YtDlpRunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  cwd?: string
  onLine?: (line: string) => void
}

interface RunResult {
  stdout: string
  stderr: string
  code: number | null
}

export function platformBinDir(): string {
  if (process.platform === 'darwin') return 'macos'
  if (process.platform === 'win32') return 'windows'
  return process.platform
}

export class YtDlpClient {
  private cachedVersion: string | null | undefined
  private resolvedPath: string | null | undefined

  constructor(
    private readonly pathOverride?: string,
    private readonly onlyOverride = false
  ) {}

  resolvePath(): string | null {
    if (this.resolvedPath !== undefined) return this.resolvedPath
    if (this.onlyOverride) {
      this.resolvedPath = this.pathOverride && existsSync(this.pathOverride) ? this.pathOverride : null
      return this.resolvedPath
    }
    const platform = platformBinDir()
    const candidates: string[] = []
    if (this.pathOverride) candidates.push(this.pathOverride)
    if (process.env.OMS_YTDLP_PATH) candidates.push(process.env.OMS_YTDLP_PATH)
    if (process.resourcesPath) {
      candidates.push(join(process.resourcesPath, 'bin', platform, `yt-dlp${EXE}`))
      candidates.push(join(process.resourcesPath, 'bin', `yt-dlp${EXE}`))
    }
    candidates.push(join(process.cwd(), 'resources', 'bin', platform, `yt-dlp${EXE}`))
    candidates.push(join(process.cwd(), 'resources', 'bin', `yt-dlp${EXE}`))
    candidates.push(join(process.cwd(), 'node_modules', 'youtube-dl-exec', 'bin', `yt-dlp${EXE}`))
    const fromPath = findOnPath(`yt-dlp${EXE}`)
    if (fromPath) candidates.push(fromPath)
    this.resolvedPath = candidates.find((candidate) => existsSync(candidate)) ?? null
    return this.resolvedPath
  }

  async version(): Promise<string | null> {
    if (this.cachedVersion !== undefined) return this.cachedVersion
    const binary = this.resolvePath()
    if (!binary) {
      this.cachedVersion = null
      return null
    }
    try {
      const { stdout } = await execFileAsync(binary, ['--version'], { timeout: 15000 })
      this.cachedVersion = stdout.trim().split('\n')[0] || null
    } catch {
      this.cachedVersion = null
    }
    return this.cachedVersion
  }

  async status(): Promise<ToolStatus> {
    const path = this.resolvePath()
    const version = await this.version()
    if (!path || !version) {
      return {
        path: null,
        version: null,
        ok: false,
        installHint: 'Run `npm run tools:fetch` (development) or reinstall the app with bundled tools.'
      }
    }
    const source: ToolStatus['source'] = path.includes('resources') ? 'bundled' : 'path'
    return { path, version, ok: true, source }
  }

  private jsRuntimeArgs(): string[] {
    const binary = this.resolvePath()
    if (!binary) return []
    const deno = join(dirname(binary), `deno${EXE}`)
    return existsSync(deno) ? ['--js-runtimes', 'deno'] : []
  }

  private async run(args: string[], opts: YtDlpRunOptions = {}): Promise<RunResult> {
    const binary = this.resolvePath()
    if (!binary) {
      throw new AppError(
        'tool_missing',
        'yt-dlp is not installed. Run `npm run tools:fetch` or install yt-dlp, then retry.'
      )
    }
    const timeoutMs = opts.timeoutMs ?? 180000
    return new Promise<RunResult>((resolve, reject) => {
      const child = spawn(binary, args, {
        shell: false,
        cwd: opts.cwd,
        windowsHide: true,
        detached: !IS_WIN,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: '1',
          PATH: `${dirname(binary)}${delimiter}${process.env.PATH ?? ''}`
        }
      })
      let stdout = ''
      let stderr = ''
      let lineBuffer = ''
      let settled = false
      let aborted = false

      const killGroup = (): void => {
        if (!child.pid) return
        try {
          if (IS_WIN) child.kill('SIGTERM')
          else process.kill(-child.pid, 'SIGTERM')
        } catch {
          child.kill('SIGKILL')
        }
      }

      const timer = setTimeout(() => {
        if (settled) return
        killGroup()
        finish(new AppError('network_error', `yt-dlp timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      timer.unref?.()

      const onAbort = (): void => {
        aborted = true
        killGroup()
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })

      const finish = (err?: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', onAbort)
        if (err) reject(err)
        else resolve({ stdout, stderr, code: child.exitCode })
      }

      const handleChunk = (chunk: Buffer, stream: 'stdout' | 'stderr'): void => {
        const text = chunk.toString('utf8')
        if (stream === 'stdout') stdout += text
        else stderr += text
        if (stdout.length > 60 * 1024 * 1024) {
          killGroup()
          finish(new AppError('tool_failed', 'yt-dlp output exceeded the safety limit'))
          return
        }
        lineBuffer += text
        let index = lineBuffer.indexOf('\n')
        while (index >= 0) {
          const line = lineBuffer.slice(0, index).replace(/\r$/, '')
          lineBuffer = lineBuffer.slice(index + 1)
          if (line) opts.onLine?.(line)
          index = lineBuffer.indexOf('\n')
        }
      }

      child.stdout?.on('data', (chunk: Buffer) => handleChunk(chunk, 'stdout'))
      child.stderr?.on('data', (chunk: Buffer) => handleChunk(chunk, 'stderr'))
      child.on('error', (err) => finish(err instanceof Error ? err : new Error(String(err))))
      child.on('close', (code) => {
        if (aborted || opts.signal?.aborted) {
          finish(new AppError('cancelled', 'yt-dlp was cancelled'))
          return
        }
        if (code !== 0) {
          const detail = stderr.split('\n').filter(Boolean).slice(-4).join(' | ')
          finish(new AppError('tool_failed', `yt-dlp exited with code ${code}${detail ? `: ${detail}` : ''}`))
          return
        }
        finish()
      })
    })
  }

  async search(query: string, limit = 5, signal?: AbortSignal): Promise<YtDlpEntry[]> {
    if (!this.resolvePath()) return []
    const args = [
      `ytsearch${limit}:${query}`,
      '--dump-single-json',
      '--flat-playlist',
      '--no-warnings',
      '--no-playlist',
      '--socket-timeout',
      '20',
      ...this.jsRuntimeArgs()
    ]
    const { stdout } = await this.run(args, { signal, timeoutMs: 120000 })
    const parsed = parseJson(stdout)
    if (!parsed) return []
    const entries = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { entries?: unknown[] }).entries)
        ? ((parsed as { entries: unknown[] }).entries as unknown[])
        : [parsed]
    return entries.map(mapEntry).filter((entry): entry is YtDlpEntry => entry !== null)
  }

  async info(url: string, signal?: AbortSignal): Promise<YtDlpEntry | null> {
    if (!this.resolvePath()) return null
    const { stdout } = await this.run(
      [url, '--dump-single-json', '--no-warnings', '--no-playlist', '--socket-timeout', '20', ...this.jsRuntimeArgs()],
      { signal, timeoutMs: 90000 }
    )
    const parsed = parseJson(stdout)
    if (!parsed) return null
    const record = parsed as { entries?: unknown[] }
    if (Array.isArray(record.entries)) return mapEntry(record.entries[0])
    return mapEntry(parsed)
  }

  async download(
    url: string,
    outputBase: string,
    opts: {
      signal?: AbortSignal
      onProgress?: (percent: number, bytesTotal: number) => void
    } = {}
  ): Promise<string> {
    const dir = dirname(outputBase)
    const prefix = outputBase.slice(dir.length + 1)
    const args = [
      url,
      '-x',
      '--audio-format',
      'm4a',
      '--audio-quality',
      '0',
      '--newline',
      '--no-warnings',
      '--no-playlist',
      '--no-mtime',
      '--ffmpeg-location',
      dirname(ffmpegPath()),
      '-o',
      `${outputBase}.%(ext)s`,
      ...this.jsRuntimeArgs()
    ]
    await this.run(args, {
      signal: opts.signal,
      timeoutMs: 15 * 60 * 1000,
      cwd: dir,
      onLine: (line) => {
        const match = /\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+)([KMG])iB)?/i.exec(line)
        if (!match) return
        const percent = Number(match[1])
        const total = match[2]
          ? Number(match[2]) * (match[3].toUpperCase() === 'G' ? 1024 ** 3 : match[3].toUpperCase() === 'M' ? 1024 ** 2 : 1024)
          : 0
        if (Number.isFinite(percent)) opts.onProgress?.(percent, Math.round(total))
      }
    })
    const file = findNewestAudio(dir, prefix)
    if (!file) {
      throw new AppError('tool_failed', 'yt-dlp finished but no audio file was produced')
    }
    return file
  }
}

function findOnPath(name: string): string | null {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function parseJson(text: string): unknown | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(trimmed.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

function mapEntry(raw: unknown): YtDlpEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : undefined
  const title = typeof record.title === 'string' ? record.title : undefined
  const webpage = typeof record.webpage_url === 'string' ? record.webpage_url : typeof record.url === 'string' ? record.url : undefined
  if (!id || !title || !webpage) return null
  const thumbnails = Array.isArray(record.thumbnails) ? record.thumbnails : []
  const lastThumb = thumbnails[thumbnails.length - 1] as { url?: unknown } | undefined
  return {
    id,
    title,
    uploader: typeof record.uploader === 'string' ? record.uploader : undefined,
    channel: typeof record.channel === 'string' ? record.channel : undefined,
    duration: typeof record.duration === 'number' ? record.duration : undefined,
    webpage_url: webpage,
    thumbnail:
      typeof record.thumbnail === 'string'
        ? record.thumbnail
        : typeof lastThumb?.url === 'string'
          ? lastThumb.url
          : undefined
  }
}

function findNewestAudio(dir: string, prefix: string): string | null {
  try {
    const candidates = readdirSync(dir)
      .filter((name) => name.startsWith(prefix) && /\.(?:m4a|mp3|opus|flac|aac|ogg|wav)$/i.test(name))
      .map((name) => join(dir, name))
    let best: string | null = null
    let bestTime = 0
    for (const path of candidates) {
      const stat = statSync(path)
      if (stat.mtimeMs >= bestTime) {
        best = path
        bestTime = stat.mtimeMs
      }
    }
    return best
  } catch (err) {
    logger.debug('yt-dlp output scan failed', { error: String(err) })
    return null
  }
}