import { randomUUID } from 'node:crypto'
import type { Playlist, PlaylistSource, Track } from '@shared/types'

export function normalizeDurationMs(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0) return undefined
  if (n < 10000) return Math.round(n * 1000)
  return Math.round(n)
}

export function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return undefined
}

export function artistFrom(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    return value
      .map((v) => {
        if (typeof v === 'string') return v
        if (v && typeof v === 'object') return pickString((v as Record<string, unknown>).name, (v as Record<string, unknown>).title)
        return undefined
      })
      .filter(Boolean)
      .join(', ')
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return pickString(obj.name, obj.title, obj.artistName) ?? ''
  }
  return ''
}

export function buildPlaylist(
  source: PlaylistSource,
  sourceId: string | undefined,
  url: string | undefined,
  title: string,
  owner: string | undefined,
  trackCount: number,
  preservedId?: string
): Playlist {
  const now = Date.now()
  return {
    id: preservedId ?? randomUUID(),
    source,
    sourceId,
    url,
    title: title || 'Untitled playlist',
    owner,
    trackCount,
    createdAt: now,
    updatedAt: now
  }
}

export function buildTrack(
  playlistId: string,
  position: number,
  fields: {
    title?: string
    artist?: string
    album?: string
    durationMs?: number
    isrc?: string
    sourceTrackId?: string
  }
): Track {
  return {
    id: randomUUID(),
    playlistId,
    position,
    title: fields.title?.trim() || 'Unknown title',
    artist: fields.artist?.trim() || 'Unknown artist',
    album: fields.album?.trim() || undefined,
    durationMs: fields.durationMs,
    isrc: fields.isrc || undefined,
    sourceTrackId: fields.sourceTrackId,
    status: 'pending',
    createdAt: Date.now()
  }
}

export function walkJson(root: unknown, visit: (node: Record<string, unknown>) => void, maxNodes = 100000): void {
  let count = 0
  const stack: unknown[] = [root]
  while (stack.length > 0 && count < maxNodes) {
    const node = stack.pop()
    count += 1
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) stack.push(node[i])
      continue
    }
    const record = node as Record<string, unknown>
    visit(record)
    const values = Object.values(record)
    for (let i = values.length - 1; i >= 0; i -= 1) {
      if (values[i] && typeof values[i] === 'object') stack.push(values[i])
    }
  }
}
