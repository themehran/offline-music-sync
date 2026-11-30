import type { Health, SourceCandidate, SourceCapability, SourceQuery } from '@shared/types'
import { parsePostTitle } from './extractors'
import { BaseAdapter } from './base/BaseAdapter'
import type { HttpLike } from './base/http-like'
import type { YtDlpClient, YtDlpEntry } from '../tools/ytdlp'

const NOISE = /\s*[[(](?:official\s*(?:audio|video|music video)|lyrics?|lyric\s+video|visuali[sz]er|topic|4k|hd|audio|video)[\])]\s*/gi

export function youtubeEntriesToCandidates(entries: YtDlpEntry[]): SourceCandidate[] {
  const out: SourceCandidate[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    const channel = (entry.uploader ?? entry.channel ?? '').replace(/\s*-\s*Topic$/i, '').trim()
    const parsed = parsePostTitle(entry.title.replace(NOISE, ' '))
    out.push({
      source: 'youtube',
      pageUrl: entry.webpage_url,
      directUrl: entry.webpage_url,
      title: parsed.title || entry.title,
      artist: parsed.artist ?? channel,
      coverUrl: entry.thumbnail,
      quality: 'unknown',
      durationMs: entry.duration && entry.duration > 0 ? Math.round(entry.duration * 1000) : undefined
    })
  }
  return out.slice(0, 10)
}

export class YtDlpSource extends BaseAdapter {
  readonly id = 'youtube'
  readonly name = 'YouTube (yt-dlp)'
  readonly baseUrl = 'https://www.youtube.com'
  readonly capabilities: SourceCapability[] = ['foreign', 'api']
  readonly enabledByDefault = true
  readonly priority = 12
  readonly version = '1.0.0'
  readonly tier = 'A'
  readonly disabledReason = 'Install the bundled yt-dlp tool to enable YouTube search'

  constructor(
    http: HttpLike,
    private readonly ytdlp: YtDlpClient
  ) {
    super(http)
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const primary = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!primary) return []
    if (!this.ytdlp.resolvePath()) return []
    let entries = await this.ytdlp.search(`${primary} audio`, 5, signal)
    if (entries.length === 0) entries = await this.ytdlp.search(primary, 5, signal)
    return youtubeEntriesToCandidates(entries)
  }

  override async resolve(pageUrl: string, signal: AbortSignal): Promise<SourceCandidate | null> {
    const entry = await this.ytdlp.info(pageUrl, signal)
    if (!entry) return null
    return youtubeEntriesToCandidates([entry])[0] ?? null
  }

  override async healthCheck(signal: AbortSignal = AbortSignal.timeout(20000)): Promise<Health> {
    const status = await this.ytdlp.status()
    if (!status.ok) {
      return {
        ok: false,
        status: 'down',
        message: 'yt-dlp binary not found',
        reason: 'tool_missing',
        checkedAt: Date.now()
      }
    }
    const started = Date.now()
    try {
      const probes = await this.ytdlp.search('focus music', 1, signal)
      const latencyMs = Date.now() - started
      if (probes.length > 0) return { ok: true, status: 'ok', latencyMs, checkedAt: Date.now() }
      return {
        ok: false,
        status: 'degraded',
        latencyMs,
        message: `yt-dlp ${status.version} returned no results`,
        reason: 'empty_results',
        checkedAt: Date.now()
      }
    } catch (err) {
      return {
        ok: false,
        status: 'down',
        message: String(err),
        reason: 'tool_missing',
        checkedAt: Date.now()
      }
    }
  }
}