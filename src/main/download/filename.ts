import { join } from 'node:path'
import type { AppSettings, Track } from '@shared/types'
import { assertPathInsideRoot } from '../net/validate'

const FORBIDDEN_CHARS = new Set(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])

function removeForbiddenChars(input: string): string {
  let out = ''
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f || FORBIDDEN_CHARS.has(ch)) {
      out += ' '
      continue
    }
    out += ch
  }
  return out
}

export function sanitizeSegment(input: string, fallback = 'Untitled'): string {
  let name = removeForbiddenChars(input.normalize('NFC'))
  name = name.replace(/\.{2,}/g, ' ')
  name = name.replace(/\s+/g, ' ').trim()
  name = name.replace(/[. ]+$/g, '')
  if (!name || name === '.' || name === '..') return fallback
  if (name.length > 180) {
    let out = ''
    for (const ch of name) {
      if (Buffer.byteLength(out + ch, 'utf8') > 170) break
      out += ch
    }
    name = out.trim() || fallback
  }
  return name
}

export function applyTemplate(template: string, track: Track): string {
  const values: Record<string, string> = {
    artist: track.artist,
    title: track.title,
    album: track.album ?? '',
    track: String(track.position + 1).padStart(2, '0'),
    position: String(track.position + 1)
  }
  const rendered = template.replace(/\{(artist|title|album|track|position)\}/g, (_, key: string) => values[key] ?? '')
  const cleaned = rendered.replace(/\s+/g, ' ').replace(/^[\s\-_.]+|[\s\-_.]+$/g, '')
  return cleaned || `${track.artist} - ${track.title}`
}

export interface DestinationInput {
  settings: AppSettings
  track: Track
  playlistTitle: string
  extension: string
  albumFolder?: boolean
}

export function buildDestination(input: DestinationInput): string {
  const { settings, track, playlistTitle, extension } = input
  const root = settings.downloadDir
  const playlistSegment = sanitizeSegment(playlistTitle, 'Playlist')
  const segments: string[] = [root, playlistSegment]
  if ((input.albumFolder ?? settings.createAlbumFolders) && track.album) {
    segments.push(sanitizeSegment(track.album, 'Album'))
  }
  const filename = sanitizeSegment(applyTemplate(settings.namingTemplate, track))
  segments.push(`${filename}.${extension}`)
  const target = join(...segments)
  assertPathInsideRoot(target, root)
  return target
}

export function withCollisionSuffix(path: string, attempt: number): string {
  if (attempt <= 1) return path
  const dot = path.lastIndexOf('.')
  const base = dot > 0 ? path.slice(0, dot) : path
  const ext = dot > 0 ? path.slice(dot) : ''
  return `${base} (${attempt})${ext}`
}
