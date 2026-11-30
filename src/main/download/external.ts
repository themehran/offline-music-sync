import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { AppSettings } from '@shared/types'
import { AppError } from '@shared/types'
import { ffmpegPath } from './ffmpeg'
import { resolveBundledTool, venvBinDir } from '../tools/status'

export type ExternalTool = 'yt-dlp' | 'spotdl' | 'gamdl'

export interface ExternalDownloadOptions {
  url: string
  tool: ExternalTool
  outputBase: string
  signal: AbortSignal
  onProgress?: (percent: number, bytesTotal: number) => void
}

export interface ExternalDownloaderDeps {
  getSettings: () => AppSettings
  userDataPath: string
}

const IS_WIN = process.platform === 'win32'
const EXE = IS_WIN ? '.exe' : ''

export function resolveToolBinary(tool: ExternalTool, settings: AppSettings, userDataPath: string): string | null {
  const configured = tool === 'spotdl' ? settings.tools.spotdlPath : tool === 'gamdl' ? settings.tools.gamdlPath : undefined
  const candidates = [
    configured,
    tool === 'yt-dlp' ? resolveBundledTool('yt-dlp') : null,
    join(venvBinDir(userDataPath), `${tool}${EXE}`),
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, `${tool}${EXE}`))
  ].filter((value): value is string => Boolean(value))
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/** Picks an external tool for a direct download from a playlist source. */
export function chooseExternalTool(
  settings: AppSettings,
  playlistSource: string,
  userDataPath: string
): ExternalTool | null {
  const requested = settings.directDownloads.tool
  const allowed: Record<string, ExternalTool> = {
    spotify: 'spotdl',
    apple_music: 'gamdl',
    youtube: 'yt-dlp',
    soundcloud: 'yt-dlp'
  }
  if (requested !== 'auto') {
    if (!resolveToolBinary(requested, settings, userDataPath)) return null
    return requested
  }
  const preferred = allowed[playlistSource]
  if (preferred && resolveToolBinary(preferred, settings, userDataPath)) return preferred
  return null
}

export class ExternalDownloader {
  constructor(private readonly deps: ExternalDownloaderDeps) {}

  async download(opts: ExternalDownloadOptions): Promise<string> {
    const settings = this.deps.getSettings()
    const binary = resolveToolBinary(opts.tool, settings, this.deps.userDataPath)
    if (!binary) {
      throw new AppError(
        'tool_missing',
        `${opts.tool} is not installed. Install it in Settings → Tools or use the normal search workflow.`
      )
    }
    const cookies = settings.directDownloads.cookiesFile
    let cookieTemp: string | null = null
    try {
      const args = this.buildArgs(opts, binary)
      if (cookies && existsSync(cookies) && opts.tool !== 'yt-dlp') {
        cookieTemp = join(tmpdir(), `oms-cookies-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`)
        copyFileSync(cookies, cookieTemp)
        chmodSync(cookieTemp, 0o600)
        if (opts.tool === 'spotdl') args.push('--cookie-file', cookieTemp)
        else args.push('--cookies-path', cookieTemp)
      }
      await runProcess(binary, args, {
        signal: opts.signal,
        cwd: dirname(opts.outputBase),
        onProgress: opts.onProgress
      })
      const file = findNewestAudio(dirname(opts.outputBase))
      if (!file) throw new AppError('tool_failed', `${opts.tool} finished but produced no audio file`)
      return file
    } finally {
      if (cookieTemp) {
        try {
          unlinkSync(cookieTemp)
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  private buildArgs(opts: ExternalDownloadOptions, _binary: string): string[] {
    const settings = this.deps.getSettings()
    const format = settings.directDownloads.audioFormat === 'best' ? 'm4a' : settings.directDownloads.audioFormat
    if (opts.tool === 'yt-dlp') {
      return [
        opts.url,
        '-x',
        '--audio-format',
        format,
        '--audio-quality',
        '0',
        '--newline',
        '--no-warnings',
        '--no-playlist',
        '--no-mtime',
        '--ffmpeg-location',
        dirname(ffmpegPath()),
        '-o',
        `${opts.outputBase}.%(ext)s`,
        ...(existsSync(join(dirname(_binary), `deno${EXE}`)) ? ['--js-runtimes', 'deno'] : [])
      ]
    }
    if (opts.tool === 'spotdl') {
      return [opts.url, '--output', opts.outputBase, '--format', format]
    }
    return [opts.url, '--output-path', dirname(opts.outputBase)]
  }
}

function runProcess(
  binary: string,
  args: string[],
  opts: { signal: AbortSignal; cwd?: string; onProgress?: (percent: number, total: number) => void }
): Promise<void> {
  return new Promise((resolve, reject) => {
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
    let output = ''
    let settled = false
    let aborted = false
    const finish = (err?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve()
    }
    const killGroup = (): void => {
      if (!child.pid) return
      try {
        if (IS_WIN) child.kill('SIGTERM')
        else process.kill(-child.pid, 'SIGTERM')
      } catch {
        child.kill('SIGKILL')
      }
    }
    const onAbort = (): void => {
      aborted = true
      killGroup()
    }
    opts.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      killGroup()
      finish(new AppError('tool_failed', 'External downloader timed out after 15 minutes'))
    }, 15 * 60 * 1000)
    timer.unref?.()

    const consume = (chunk: Buffer): void => {
      const text = chunk.toString('utf8')
      output += text
      if (output.length > 2 * 1024 * 1024) output = output.slice(-512 * 1024)
      const match = /\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+)([KMG])iB)?/i.exec(text)
      if (match) {
        const percent = Number(match[1])
        const total = match[2]
          ? Number(match[2]) * (match[3].toUpperCase() === 'G' ? 1024 ** 3 : match[3].toUpperCase() === 'M' ? 1024 ** 2 : 1024)
          : 0
        if (Number.isFinite(percent)) opts.onProgress?.(percent, Math.round(total))
      }
    }
    child.stdout?.on('data', consume)
    child.stderr?.on('data', consume)
    child.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      finish(
        code === 'ENOENT'
          ? new AppError('tool_missing', `External tool not found: ${binary}`)
          : new AppError('tool_failed', `External tool failed to start: ${err.message}`)
      )
    })
    child.on('close', (code) => {
      if (aborted || opts.signal.aborted) {
        finish(new AppError('cancelled', 'External download cancelled'))
        return
      }
      if (code !== 0) {
        const detail = output.split('\n').filter(Boolean).slice(-4).join(' | ')
        finish(new AppError('tool_failed', `External tool exited with ${code}${detail ? `: ${detail}` : ''}`))
        return
      }
      finish()
    })
  })
}

function findNewestAudio(dir: string): string | null {
  let best: string | null = null
  let bestTime = 0
  const visit = (current: string, depth: number): void => {
    if (depth > 5) return
    let entries: string[]
    try {
      entries = readdirSync(current)
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(current, entry)
      try {
        const stat = statSync(path)
        if (stat.isDirectory()) {
          visit(path, depth + 1)
          continue
        }
        if (!/\.(?:m4a|mp3|opus|flac|aac|ogg|wav)$/i.test(path)) continue
        if (stat.mtimeMs >= bestTime) {
          best = path
          bestTime = stat.mtimeMs
        }
      } catch {
        // ignore unreadable entries
      }
    }
  }
  visit(dir, 0)
  return best
}
