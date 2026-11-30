import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import { AppError } from '@shared/types'
import { qualityFromCodec } from '@shared/quality-detect'
import type { Quality } from '@shared/types'
import { logger } from '../logger'

const execFileAsync = promisify(execFile)

function unpacked(path: string): string {
  return path.replace('app.asar', 'app.asar.unpacked')
}

function resourcesBin(name: string): string | null {
  const candidates: string[] = []
  if (process.resourcesPath) candidates.push(join(process.resourcesPath, 'bin', name))
  candidates.push(join(process.cwd(), 'resources', 'bin', name))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function ffmpegPath(): string {
  return resourcesBin('ffmpeg') ?? (ffmpegStatic ? unpacked(ffmpegStatic) : 'ffmpeg')
}

export function ffprobePath(): string {
  return resourcesBin('ffprobe') ?? unpacked(ffprobeStatic.path)
}

export interface ProbeResult {
  durationMs?: number
  bitRate?: number
  formatName?: string
  codecName?: string
  hasAudio: boolean
  quality: Quality
}

export async function probeAudio(file: string): Promise<ProbeResult> {
  let stdout: string
  try {
    const result = await execFileAsync(
      ffprobePath(),
      ['-v', 'error', '-show_entries', 'format=duration,bit_rate,format_name:stream=codec_name,codec_type', '-of', 'json', file],
      { timeout: 30000 }
    )
    stdout = result.stdout
  } catch (err) {
    throw new AppError('invalid_audio', 'ffprobe failed to read the file', String(err))
  }
  let parsed: {
    format?: { duration?: string; bit_rate?: string; format_name?: string }
    streams?: Array<{ codec_name?: string; codec_type?: string }>
  }
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new AppError('invalid_audio', 'ffprobe returned non-JSON output')
  }
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio')
  const durationSeconds = Number(parsed.format?.duration)
  const bitRate = Number(parsed.format?.bit_rate)
  const codecName = audioStream?.codec_name
  return {
    durationMs: Number.isFinite(durationSeconds) ? Math.round(durationSeconds * 1000) : undefined,
    bitRate: Number.isFinite(bitRate) ? bitRate : undefined,
    formatName: parsed.format?.format_name,
    codecName,
    hasAudio: Boolean(audioStream),
    quality: qualityFromCodec(codecName, Number.isFinite(bitRate) ? bitRate : undefined)
  }
}

export interface TagMetadata {
  title: string
  artist: string
  album?: string
  trackNumber?: number
  year?: string
  coverPath?: string
}

export async function tagAudio(file: string, meta: TagMetadata): Promise<void> {
  const ext = (file.split('.').pop() || 'mp3').toLowerCase()
  const temp = join(tmpdir(), `oms-tag-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`)
  const hasCover = Boolean(meta.coverPath && existsSync(meta.coverPath))
  const args = ['-y', '-i', file]
  if (hasCover) args.push('-i', meta.coverPath as string)
  args.push('-map', '0:a')
  if (hasCover) args.push('-map', '1:v', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic')
  args.push('-c:a', 'copy')
  args.push('-metadata', `title=${meta.title}`)
  args.push('-metadata', `artist=${meta.artist}`)
  if (meta.album) args.push('-metadata', `album=${meta.album}`)
  if (meta.trackNumber) args.push('-metadata', `track=${meta.trackNumber}`)
  if (meta.year) args.push('-metadata', `date=${meta.year}`)
  args.push(temp)

  try {
    await execFileAsync(ffmpegPath(), args, { timeout: 120000 })
    await replaceFile(temp, file)
  } catch (err) {
    if (hasCover) {
      logger.warn('Tagging with cover failed; retrying without cover', { error: String(err) })
      await tagAudio(file, { ...meta, coverPath: undefined })
      return
    }
    throw new AppError('invalid_audio', 'ffmpeg failed to write tags', String(err))
  }
}

export async function convertToMp3(input: string, output: string, bitrateKbps: number): Promise<void> {
  try {
    await execFileAsync(
      ffmpegPath(),
      ['-y', '-i', input, '-vn', '-c:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`, output],
      { timeout: 180000 }
    )
  } catch (err) {
    throw new AppError('invalid_audio', 'ffmpeg conversion failed', String(err))
  }
}

async function replaceFile(temp: string, target: string): Promise<void> {
  const { rename, rm } = await import('node:fs/promises')
  await rm(target, { force: true })
  await rename(temp, target)
}
