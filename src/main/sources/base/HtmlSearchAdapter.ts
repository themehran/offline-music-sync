import { load } from 'cheerio'
import type { SourceCandidate, SourceQuery } from '@shared/types'
import type { AdapterMeta } from './BaseAdapter'
import { BaseAdapter } from './BaseAdapter'
import type { HttpLike } from './http-like'
import { bestAudio, extractAudioUrls, extractPostLinks, isAsciiOnly, parsePostTitle } from '../extractors'

export interface HtmlSearchConfig extends AdapterMeta {
  searchPath?: string
  /** Some sites list direct audio in search results; others need a post fetch. */
  fetchPosts: boolean
  maxPostFetches?: number
  /** Restrict extracted post links to a host suffix. */
  linkHost?: string
}

export class HtmlSearchAdapter extends BaseAdapter {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly capabilities: AdapterMeta['capabilities']
  readonly enabledByDefault: boolean
  readonly priority: number
  readonly version: string
  readonly tier: 'A' | 'B'
  private readonly config: HtmlSearchConfig

  constructor(http: HttpLike, config: HtmlSearchConfig) {
    super(http)
    this.config = config
    this.id = config.id
    this.name = config.name
    this.baseUrl = config.baseUrl.replace(/\/$/, '')
    this.capabilities = config.capabilities
    this.enabledByDefault = config.enabledByDefault
    this.priority = config.priority
    this.version = config.version
    this.tier = config.tier
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!q) return []
    const searchPath = this.config.searchPath ?? '/?s='
    const encodings = [encodeURIComponent(q), encodeURIComponent(encodeURIComponent(q))]
    if (!isAsciiOnly(q)) encodings.reverse()

    let searchHtml: string | null = null
    let searchUrl = ''
    for (const encoded of encodings) {
      const url = `${this.baseUrl}${searchPath}${encoded}`
      try {
        const res = await this.http.text(url, { headers: this.headers(), signal, timeoutMs: 15000 })
        if (res.status === 200 && res.text.length > 200) {
          searchHtml = res.text
          searchUrl = url
          break
        }
      } catch (err) {
        this.logSearchError(err)
      }
    }
    if (!searchHtml) return []

    const collected: SourceCandidate[] = []
    const $ = load(searchHtml)
    const pageTitle = $('title').first().text().trim()

    for (const audio of extractAudioUrls(searchHtml, searchUrl).slice(0, 6)) {
      collected.push(this.toCandidate(searchUrl, audio.url, pageTitle, audio.quality))
    }

    if (this.config.fetchPosts) {
      const links = extractPostLinks(searchHtml, this.baseUrl, this.config.linkHost ?? safeHost(this.baseUrl))
      const max = this.config.maxPostFetches ?? 6
      for (const link of links.slice(0, max)) {
        if (collected.length >= 8) break
        try {
          const res = await this.http.text(link.url, { headers: this.headers(), signal, timeoutMs: 15000 })
          if (res.status !== 200) continue
          const audio = bestAudio(res.text, link.url)
          if (!audio) continue
          collected.push(this.toCandidate(link.url, audio.url, link.title ?? '', audio.quality))
        } catch (err) {
          this.logSearchError(err)
        }
      }
    }

    return this.dedupe(collected).slice(0, 10)
  }

  protected override toCandidate(
    pageUrl: string,
    directUrl: string,
    title: string,
    quality: SourceCandidate['quality'],
    artist?: string
  ): SourceCandidate {
    const candidate = super.toCandidate(pageUrl, directUrl, title, quality, artist)
    if (!candidate.artist) {
      candidate.artist = parsePostTitle(title).artist ?? ''
    }
    return candidate
  }
}

function safeHost(baseUrl: string): string | undefined {
  try {
    const host = new URL(baseUrl).hostname
    const parts = host.split('.')
    return parts.length >= 2 ? parts.slice(-2).join('.') : host
  } catch {
    return undefined
  }
}
