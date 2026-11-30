import type { Quality, SourceCandidate, SourceQuery, SourceCapability } from '@shared/types'
import { detectQualityFromUrl } from '@shared/quality-detect'
import { BaseAdapter } from './base/BaseAdapter'
import type { HttpLike } from './base/http-like'
import { walkJsonSafe } from './extractors'

const WAAKMAN_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  referer: 'https://app.waakman.ir/',
  origin: 'https://app.waakman.ir'
}

interface WaakmanTrack {
  title: string
  artist?: string
  url?: string
  quality: Quality
}

export function extractWaakmanTracks(data: unknown): WaakmanTrack[] {
  const out: WaakmanTrack[] = []
  const seen = new Set<string>()
  walkJsonSafe(data, (node) => {
    const title = typeof node.title === 'string' ? node.title : typeof node.name === 'string' ? node.name : undefined
    const url =
      [node.url, node.audio, node.mp3, node.stream_url, node.file, node.playback_url].find(
        (v) => typeof v === 'string' && v.length > 0
      ) ?? undefined
    if (!title || typeof url !== 'string') return
    if (!/^https?:\/\//i.test(url) && !url.endsWith('.m3u8')) return
    if (/\.(html?|css|js|json)(?:$|\?)/i.test(url)) return
    const key = `${title}:${url}`
    if (seen.has(key)) return
    seen.add(key)
    const quality: Quality = /\.m3u8(\?|$)/i.test(url) ? 'hls' : detectQualityFromUrl(url)
    const artist =
      typeof node.artist === 'string'
        ? node.artist
        : typeof node.artist_name === 'string'
          ? node.artist_name
          : undefined
    out.push({ title, artist, url, quality })
  })
  return out.slice(0, 20)
}

export class WaakmanAdapter extends BaseAdapter {
  readonly id = 'waakman'
  readonly name = 'Waakman'
  readonly baseUrl = 'https://api.waakman.ir'
  readonly capabilities: SourceCapability[] = ['iranian', 'foreign']
  readonly enabledByDefault = false
  readonly priority = 100
  readonly version = '0.1.0'
  readonly tier = 'B'

  constructor(http: HttpLike) {
    super(http)
  }

  protected override headers(): Record<string, string> {
    return { ...super.headers(), ...WAAKMAN_HEADERS }
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!q) return []
    const url = `${this.baseUrl}/api/search?q=${encodeURIComponent(q)}&limit=10`
    const { status, data } = await this.http.json<unknown>(url, {
      headers: this.headers(),
      signal,
      timeoutMs: 15000,
      retries: 1
    })
    if (status !== 200) return []
    return extractWaakmanTracks(data).map((track) => ({
      source: this.id,
      directUrl: track.url,
      title: track.title,
      artist: track.artist ?? '',
      quality: track.quality
    }))
  }
}
