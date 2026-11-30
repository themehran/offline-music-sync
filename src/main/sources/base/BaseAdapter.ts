import type {
  Health,
  Quality,
  SourceCandidate,
  SourceCapability,
  SourceQuery
} from '@shared/types'
import { AdapterSchemaError } from '@shared/types'
import { logger } from '../../logger'
import { bestAudio, extractAudioUrls, parseFilenameMeta, parsePostTitle } from '../extractors'
import type { HttpLike } from './http-like'

export interface AdapterMeta {
  id: string
  name: string
  baseUrl: string
  capabilities: SourceCapability[]
  enabledByDefault: boolean
  priority: number
  version: string
  tier: 'A' | 'B'
}

export const BROWSER_HEADERS: Record<string, string> = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7',
  'cache-control': 'no-cache'
}

export abstract class BaseAdapter {
  abstract readonly id: string
  abstract readonly name: string
  abstract readonly baseUrl: string
  abstract readonly capabilities: SourceCapability[]
  abstract readonly enabledByDefault: boolean
  abstract readonly priority: number
  abstract readonly version: string
  abstract readonly tier: 'A' | 'B'

  constructor(protected http: HttpLike) {}

  abstract search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]>

  protected headers(): Record<string, string> {
    return BROWSER_HEADERS
  }

  async healthCheck(signal: AbortSignal = AbortSignal.timeout(15000)): Promise<Health> {
    const started = Date.now()
    try {
      const res = await this.http.fetch(this.baseUrl, {
        headers: this.headers(),
        signal,
        timeoutMs: 15000,
        retries: 0,
        maxRedirects: 3
      })
      await res.body?.cancel().catch(() => undefined)
      const latencyMs = Date.now() - started
      if (res.status >= 200 && res.status < 400) {
        return { ok: true, status: 'ok', latencyMs, checkedAt: Date.now() }
      }
      if (res.status === 403 || res.status === 429) {
        return {
          ok: false,
          status: 'degraded',
          latencyMs,
          message: `HTTP ${res.status}`,
          reason: 'http_403',
          checkedAt: Date.now()
        }
      }
      return {
        ok: false,
        status: 'down',
        latencyMs,
        message: `HTTP ${res.status}`,
        reason: res.status === 401 ? 'http_401' : undefined,
        checkedAt: Date.now()
      }
    } catch (err) {
      const message = String(err)
      const reason = /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)
        ? 'dns'
        : /timeout|ETIMEDOUT|aborted/i.test(message)
          ? 'timeout'
          : 'schema'
      return { ok: false, status: 'down', message, reason, checkedAt: Date.now() }
    }
  }

  async resolve(pageUrl: string, signal: AbortSignal): Promise<SourceCandidate | null> {
    const html = await this.http.text(pageUrl, { headers: this.headers(), signal, timeoutMs: 20000 })
    if (html.status !== 200) return null
    const audio = bestAudio(html.text, pageUrl)
    if (!audio) return null
    const meta = parseFilenameMeta(audio.url)
    return {
      source: this.id,
      pageUrl,
      directUrl: audio.url,
      title: meta.title || this.name,
      artist: meta.artist ?? '',
      quality: audio.quality
    }
  }

  protected toCandidate(
    pageUrl: string,
    directUrl: string,
    title: string,
    quality: Quality,
    artist?: string,
    album?: string,
    durationMs?: number
  ): SourceCandidate {
    const meta = parseFilenameMeta(directUrl)
    const parsed = parsePostTitle(title)
    return {
      source: this.id,
      pageUrl,
      directUrl,
      title: meta.title || parsed.title || title,
      artist: meta.artist ?? artist ?? parsed.artist ?? '',
      album,
      quality,
      durationMs
    }
  }

  protected dedupe(candidates: SourceCandidate[]): SourceCandidate[] {
    const seen = new Set<string>()
    const out: SourceCandidate[] = []
    for (const c of candidates) {
      const key = c.directUrl ?? `${c.pageUrl}:${c.title}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(c)
    }
    return out
  }

  protected assertHtml(html: string, url: string): void {
    if (html.length < 50) throw new AdapterSchemaError(this.id, `Suspiciously short response from ${url}`)
  }

  protected logSearchError(err: unknown): void {
    logger.debug(`Adapter ${this.id} search error`, { error: String(err) })
  }

  /** Extract audio URLs from an arbitrary JSON/HTML blob with base resolution. */
  protected audioFromBlob(blob: string, baseUrl: string): Array<{ url: string; quality: Quality }> {
    return extractAudioUrls(blob, baseUrl)
  }
}
