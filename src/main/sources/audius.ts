import type { Health, SourceCandidate, SourceCapability, SourceQuery } from '@shared/types'
import { BaseAdapter } from './base/BaseAdapter'
import type { HttpLike } from './base/http-like'

const AUDIUS_API = 'https://api.audius.co'
const APP_NAME = 'OfflineMusicSync'

interface AudiusTrack {
  id?: string
  title?: string
  duration?: number
  permalink?: string
  artwork?: Record<string, string>
  cover_art_sizes?: string
  user?: { name?: string; handle?: string }
  stream?: { url?: string }
  is_streamable?: boolean
  is_delete?: boolean
  is_unlisted?: boolean
}

export function extractAudiusTracks(data: unknown): SourceCandidate[] {
  if (!data || typeof data !== 'object') return []
  const list = (data as { data?: unknown }).data
  if (!Array.isArray(list)) return []
  const out: SourceCandidate[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const track = raw as AudiusTrack
    const id = track.id
    const title = track.title?.trim()
    if (!id || !title || seen.has(id)) continue
    if (track.is_delete || track.is_unlisted || track.is_streamable === false) continue
    seen.add(id)
    const artist = track.user?.name?.trim() || track.user?.handle?.trim() || 'Audius artist'
    const permalink = track.permalink?.startsWith('/') ? track.permalink : `/${track.permalink ?? id}`
    const cover =
      track.artwork?.['480x480'] ?? track.artwork?.['150x150'] ?? track.cover_art_sizes ?? undefined
    out.push({
      source: 'audius',
      pageUrl: `https://audius.co${permalink}`,
      directUrl:
        track.stream?.url ??
        `${AUDIUS_API}/v1/tracks/${encodeURIComponent(id)}/stream?app_name=${APP_NAME}`,
      title,
      artist,
      coverUrl: cover,
      quality: 'unknown',
      durationMs: typeof track.duration === 'number' && track.duration > 0 ? Math.round(track.duration * 1000) : undefined
    })
    if (out.length >= 10) break
  }
  return out
}

export class AudiusAdapter extends BaseAdapter {
  readonly id = 'audius'
  readonly name = 'Audius'
  readonly baseUrl = AUDIUS_API
  readonly capabilities: SourceCapability[] = ['foreign', 'api']
  readonly enabledByDefault = true
  readonly priority = 15
  readonly version = '1.0.0'
  readonly tier = 'A'

  constructor(http: HttpLike) {
    super(http)
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!q) return []
    const url = `${AUDIUS_API}/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=${APP_NAME}`
    const { status, data } = await this.http.json<unknown>(url, {
      headers: { accept: 'application/json' },
      signal,
      timeoutMs: 15000,
      retries: 1
    })
    if (status !== 200) return []
    return extractAudiusTracks(data)
  }

  override async resolve(): Promise<SourceCandidate | null> {
    return null
  }

  override async healthCheck(signal: AbortSignal = AbortSignal.timeout(15000)): Promise<Health> {
    const started = Date.now()
    try {
      const url = `${AUDIUS_API}/v1/tracks/search?query=focus&app_name=${APP_NAME}`
      const { status } = await this.http.json<unknown>(url, {
        headers: { accept: 'application/json' },
        signal,
        timeoutMs: 15000,
        retries: 0
      })
      const latencyMs = Date.now() - started
      if (status === 200) return { ok: true, status: 'ok', latencyMs, checkedAt: Date.now() }
      return {
        ok: false,
        status: status === 429 || status === 403 ? 'degraded' : 'down',
        latencyMs,
        message: `HTTP ${status}`,
        reason: status === 403 ? 'http_403' : undefined,
        checkedAt: Date.now()
      }
    } catch (err) {
      return { ok: false, status: 'down', message: String(err), reason: 'timeout', checkedAt: Date.now() }
    }
  }
}