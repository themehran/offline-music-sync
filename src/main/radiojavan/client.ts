import { AdapterSchemaError, AppError, type Quality, type SourceCandidate } from '@shared/types'
import { detectQualityFromUrl } from '@shared/quality-detect'
import type { HttpLike } from '../sources/base/http-like'
import { normalizeDurationMs, pickString } from '../resolvers/util'

export const RJ_API_BASE = 'https://rj-deskcloud.com/api2'
export const RJ_SONG_PAGE = 'https://play.radiojavan.com/song'

export const RJ_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  'x-rj-user-agent': 'Radio Javan/5.2.0 (Desktop) com.radioJavan.rj.desktop',
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) RadioJavan/5.2.0 Chrome/128.0.0.0 Electron/45.0.0 Safari/537.36',
  origin: 'https://play.radiojavan.com',
  referer: 'https://play.radiojavan.com/'
}

export interface RjSong {
  id: string
  name: string
  artist: string
  album?: string
  durationMs?: number
  link?: string
  hqLink?: string
  lowLink?: string
  hlsLink?: string
  photo?: string
  lyrics?: string
}

export interface RjPlaylist {
  id: string
  title: string
  owner?: string
  songs: RjSong[]
}

function ensureObject(value: unknown, endpoint: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AdapterSchemaError('radiojavan', `${endpoint} did not return an object`)
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length === 1 && keys[0] === 'InvalidMediaId') {
    throw new AppError('not_found', 'Radiojavan reports invalid media id')
  }
  if (record.success === false) {
    throw new AppError('not_found', pickString(record.msg, record.message) ?? 'Radiojavan request failed')
  }
  return record
}

function unwrapSongRecord(input: unknown): Record<string, unknown> {
  const record = ensureObject(input, 'mp3')
  for (const key of ['mp3', 'song']) {
    const nested = record[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as Record<string, unknown>
    }
  }
  const data = record.data
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const dataRecord = data as Record<string, unknown>
    for (const key of ['mp3', 'song']) {
      const nested = dataRecord[key]
      if (nested && typeof nested === 'object') return nested as Record<string, unknown>
    }
    if (dataRecord.id || dataRecord.name) return dataRecord
  }
  return record
}

export function mapRjSong(input: unknown): RjSong {
  const record = unwrapSongRecord(input)
  const id = pickString(record.id, record.song_id)
  if (!id) throw new AdapterSchemaError('radiojavan', 'song without id')

  // Current API exposes `song`/`artist` separately and also a combined `title`
  // like `Macan Band - "Heley Heley"`. Prefer the split fields, then fall back.
  const combinedTitle = pickString(record.title)
  let name = pickString(record.song, record.song_name, record.name)
  let artist = pickString(record.artist, record.artist_name, record.artistName)
  if ((!name || !artist) && combinedTitle) {
    const separator = combinedTitle.includes(' - ') ? ' - ' : combinedTitle.includes(' – ') ? ' – ' : null
    if (separator) {
      const parts = combinedTitle.split(separator)
      if (!artist) artist = parts[0].trim()
      if (!name) name = parts.slice(1).join(separator).trim().replace(/^"|"$/g, '')
    } else if (!name) {
      name = combinedTitle
    }
  }

  return {
    id,
    name: name ?? 'Unknown title',
    artist: artist ?? 'Unknown artist',
    album: pickString(record.album, record.album_name),
    durationMs: normalizeDurationMs(record.duration),
    link: pickString(record.link, record.mp3_link, record.mp3),
    hqLink: pickString(record.hq_link, record.hq),
    lowLink: pickString(record.low_link, record.low),
    hlsLink: pickString(record.hls_link, record.hq_hls, record.lq_hls),
    photo: pickString(record.photo, record.cover, record.image),
    lyrics: pickString(record.lyrics, record.lyric)
  }
}

export function rjSongCandidate(song: RjSong): SourceCandidate {
  const directUrl = song.hqLink ?? song.link ?? song.lowLink ?? song.hlsLink
  let quality: Quality = 'unknown'
  if (song.hqLink) quality = 'm4a_256'
  else if (song.link) quality = detectQualityFromUrl(song.link)
  else if (song.lowLink) quality = 'mp3_128'
  else if (song.hlsLink) quality = 'hls'
  return {
    source: 'radiojavan',
    pageUrl: `${RJ_SONG_PAGE}/${song.id}`,
    directUrl,
    title: song.name,
    artist: song.artist,
    album: song.album,
    coverUrl: song.photo,
    quality,
    durationMs: song.durationMs
  }
}

export class RadiojavanClient {
  constructor(private http: HttpLike) {}

  async getSong(id: string, signal: AbortSignal): Promise<RjSong> {
    const { data } = await this.http.json<unknown>(`${RJ_API_BASE}/mp3?id=${encodeURIComponent(id)}`, {
      headers: RJ_HEADERS,
      signal,
      timeoutMs: 15000
    })
    return mapRjSong(data)
  }

  async getPlaylist(id: string, signal: AbortSignal): Promise<RjPlaylist> {
    const { data } = await this.http.json<unknown>(
      `${RJ_API_BASE}/mp3_playlist_with_items?id=${encodeURIComponent(id)}`,
      { headers: RJ_HEADERS, signal, timeoutMs: 20000 }
    )
    const record = ensureObject(data, 'mp3_playlist_with_items')
    const playlistRecord =
      (record.playlist as Record<string, unknown> | undefined) ??
      ((record.data as Record<string, unknown> | undefined)?.playlist as Record<string, unknown> | undefined) ??
      record
    const rawItems =
      (record.items as unknown[] | undefined) ??
      ((record.data as Record<string, unknown> | undefined)?.items as unknown[] | undefined) ??
      (playlistRecord.items as unknown[] | undefined) ??
      []
    if (!Array.isArray(rawItems)) throw new AdapterSchemaError('radiojavan', 'playlist items missing')
    let songs = rawItems.map((item) => mapRjSong(item))
    if (songs.length === 0) {
      // Some playlist ids only resolve through the alternate endpoint.
      try {
        const alt = await this.http.json<unknown>(`${RJ_API_BASE}/mp3_playlist?id=${encodeURIComponent(id)}`, {
          headers: RJ_HEADERS,
          signal,
          timeoutMs: 20000
        })
        if (Array.isArray(alt.data)) songs = alt.data.map((item) => mapRjSong(item))
      } catch {
        // Keep the empty playlist rather than failing resolution.
      }
    }
    return {
      id: pickString(playlistRecord.id, record.id) ?? id,
      title: pickString(playlistRecord.title, playlistRecord.name, record.title) ?? `Radiojavan playlist ${id}`,
      owner: pickString(playlistRecord.owner, playlistRecord.artist, playlistRecord.user),
      songs
    }
  }

  async search(query: string, signal: AbortSignal): Promise<RjSong[]> {
    const { data } = await this.http.json<unknown>(
      `${RJ_API_BASE}/search?query=${encodeURIComponent(query)}`,
      { headers: RJ_HEADERS, signal, timeoutMs: 15000 }
    )
    let list: unknown[] = []
    if (Array.isArray(data)) {
      list = data
    } else if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>
      if (record.success === false) {
        throw new AppError('not_found', pickString(record.msg) ?? 'Radiojavan search failed')
      }
      // Current search response groups results by media type; songs live under
      // `mp3s`, with a mixed `top` feed that may also contain mp3 entries.
      const candidates = [record.mp3s, record.songs, record.results, record.items]
      for (const candidate of candidates) {
        if (Array.isArray(candidate) && candidate.length > 0) {
          list = candidate
          break
        }
      }
      if (Array.isArray(record.top)) {
        const topSongs = record.top.filter((v) => {
          if (!v || typeof v !== 'object') return false
          const entry = v as Record<string, unknown>
          return entry.type === 'mp3' || (entry.link && entry.song)
        })
        if (topSongs.length > 0) list = [...list, ...topSongs]
      }
      if (Array.isArray(record.data)) list = [...list, ...record.data]
      if (list.length === 0) {
        const values = Object.values(record).filter((v) => v && typeof v === 'object' && !Array.isArray(v))
        const looksLikeSongs = values.filter((v) => 'link' in (v as object) || 'name' in (v as object))
        if (looksLikeSongs.length > 0) list = looksLikeSongs
      }
    }
    const seen = new Set<string>()
    const songs: RjSong[] = []
    for (const item of list) {
      try {
        const song = mapRjSong(item)
        if (seen.has(song.id)) continue
        seen.add(song.id)
        songs.push(song)
      } catch {
        // Skip non-song entries in mixed feeds (artists, videos, playlists).
      }
    }
    return songs
  }
}
