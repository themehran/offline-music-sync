import { load } from 'cheerio'
import type { SourceCandidate, SourceQuery } from '@shared/types'
import type { AdapterMeta } from './BaseAdapter'
import { BaseAdapter } from './BaseAdapter'
import type { HttpLike } from './http-like'
import {
  bestAudio,
  decodeDoubleEncoded,
  extractAudioUrls,
  extractPostLinks,
  parsePostTitle,
  parseRss,
  isAsciiOnly
} from '../extractors'

export interface WordPressConfig extends AdapterMeta {
  apiPath?: string
  searchPath?: string
  preferRss?: boolean
  maxPostFetches?: number
}

interface WpPost {
  id?: number
  title?: { rendered?: string }
  link?: string
  acf?: unknown
  meta?: unknown
  content?: { rendered?: string }
  excerpt?: { rendered?: string }
}

export interface WpParseResult {
  candidates: Array<{
    pageUrl: string
    directUrl: string
    title: string
    quality: string
    acfTitle?: string
    acfArtist?: string
  }>
  pendingLinks: Array<{ pageUrl: string; title: string }>
}

function pickAcf(acf: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = acf[key]
    if (typeof value === 'string' && value.trim()) return decodeEntities(value)
  }
  return undefined
}

export function decodeEntities(text: string): string {
  return load(`<div>${text}</div>`)('div').text().trim()
}

export function parseWordPressPosts(posts: unknown, baseUrl: string): WpParseResult {
  const candidates: WpParseResult['candidates'] = []
  const pendingLinks: WpParseResult['pendingLinks'] = []
  if (!Array.isArray(posts)) return { candidates, pendingLinks }
  for (const raw of posts) {
    if (!raw || typeof raw !== 'object') continue
    const post = raw as WpPost
    const link = post.link
    if (!link) continue
    const title = decodeEntities(post.title?.rendered ?? '') || post.link || ''
    const acf = (post.acf && typeof post.acf === 'object' ? post.acf : {}) as Record<string, unknown>
    const acfTitle = pickAcf(acf, ['musicname', 'songname', 'song', 'track_name', 'title'])
    const acfArtist = pickAcf(acf, ['artistname', 'artist_en', 'artisten', 'artist', 'singer'])
    const blob = JSON.stringify({
      acf: post.acf,
      meta: post.meta,
      content: post.content?.rendered,
      excerpt: post.excerpt?.rendered
    })
    const audio = extractAudioUrls(blob, baseUrl)
    if (audio.length > 0) {
      candidates.push({
        pageUrl: link,
        directUrl: audio[0].url,
        title,
        quality: audio[0].quality,
        acfTitle,
        acfArtist
      })
    } else {
      pendingLinks.push({ pageUrl: link, title })
    }
  }
  return { candidates, pendingLinks }
}

export class WordPressAdapter extends BaseAdapter {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly capabilities: AdapterMeta['capabilities']
  readonly enabledByDefault: boolean
  readonly priority: number
  readonly version: string
  readonly tier: 'A' | 'B'
  private readonly config: WordPressConfig

  constructor(http: HttpLike, config: WordPressConfig) {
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

  private buildQuery(query: SourceQuery): string {
    const parts = [query.artist, query.title].map((p) => p?.trim()).filter(Boolean)
    return parts.join(' ')
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = this.buildQuery(query)
    if (!q) return []
    const maxFetches = this.config.maxPostFetches ?? 5

    const collected: SourceCandidate[] = []
    const pending: Array<{ pageUrl: string; title: string }> = []

    // 1) WordPress REST API.
    try {
      const apiPath = this.config.apiPath ?? '/wp-json/wp/v2/posts'
      const url = `${this.baseUrl}${apiPath}?search=${encodeURIComponent(q)}&per_page=10&_fields=title,link,acf,meta,content,excerpt`
      const { status, data } = await this.http.json<unknown>(url, {
        headers: { ...this.headers(), accept: 'application/json' },
        signal,
        timeoutMs: 15000,
        retries: 1
      })
      if (status === 200 && Array.isArray(data)) {
        const parsed = parseWordPressPosts(data, this.baseUrl)
        for (const c of parsed.candidates) {
          collected.push(
            this.toCandidate(
              c.pageUrl,
              c.directUrl,
              c.acfTitle ?? c.title,
              c.quality as SourceCandidate['quality'],
              c.acfArtist
            )
          )
        }
        pending.push(...parsed.pendingLinks)
      }
    } catch (err) {
      this.logSearchError(err)
    }

    // 2) HTML search page fallback.
    if (collected.length === 0 && pending.length === 0) {
      const searchPath = this.config.searchPath ?? '/?s='
      const candidatesQ = [encodeURIComponent(q), encodeURIComponent(encodeURIComponent(q))]
      if (!isAsciiOnly(q)) candidatesQ.reverse()
      for (const encoded of candidatesQ) {
        try {
          const url = `${this.baseUrl}${searchPath}${encoded}`
          const res = await this.http.text(url, { headers: this.headers(), signal, timeoutMs: 15000 })
          if (res.status !== 200) continue
          const links = extractPostLinks(res.text, this.baseUrl, safeHost(this.baseUrl))
          if (links.length === 0) continue
          for (const link of links.slice(0, maxFetches * 2)) {
            pending.push({ pageUrl: link.url, title: link.title ?? '' })
          }
          const inlineAudio = bestAudio(res.text, this.baseUrl)
          if (inlineAudio) {
            const firstLink = links[0]?.url ?? url
            collected.push(this.toCandidate(firstLink, inlineAudio.url, links[0]?.title ?? q, inlineAudio.quality))
          }
          break
        } catch (err) {
          this.logSearchError(err)
        }
      }
    }

    // 3) RSS fallback.
    if (collected.length === 0 && pending.length === 0 && this.config.preferRss) {
      const rssUrls = [
        `${this.baseUrl}/search/${encodeURIComponent(q)}/feed/rss2/`,
        `${this.baseUrl}/?s=${encodeURIComponent(q)}&feed=rss2`
      ]
      for (const rssUrl of rssUrls) {
        try {
          const res = await this.http.text(rssUrl, { headers: this.headers(), signal, timeoutMs: 15000 })
          if (res.status !== 200) continue
          const items = parseRss(res.text, this.baseUrl)
          if (items.length === 0) continue
          for (const item of items) {
            if (item.audioUrl) {
              collected.push(this.toCandidate(item.link, item.audioUrl, item.title, 'unknown'))
            } else {
              pending.push({ pageUrl: item.link, title: item.title })
            }
          }
          break
        } catch (err) {
          this.logSearchError(err)
        }
      }
    }

    // 4) Fetch individual post pages for direct audio.
    const seen = new Set<string>()
    for (const item of pending) {
      if (seen.size >= maxFetches) break
      if (seen.has(item.pageUrl)) continue
      seen.add(item.pageUrl)
      try {
        const res = await this.http.text(item.pageUrl, { headers: this.headers(), signal, timeoutMs: 15000 })
        if (res.status !== 200) continue
        const audio = bestAudio(res.text, item.pageUrl)
        if (audio) {
          collected.push(this.toCandidate(item.pageUrl, audio.url, item.title, audio.quality))
        }
      } catch (err) {
        this.logSearchError(err)
      }
    }

    return this.dedupe(collected).slice(0, 10)
  }

  override async resolve(pageUrl: string, signal: AbortSignal): Promise<SourceCandidate | null> {
    const res = await this.http.text(pageUrl, { headers: this.headers(), signal, timeoutMs: 20000 })
    if (res.status !== 200) return null
    const audio = bestAudio(res.text, pageUrl)
    if (!audio) return null
    const title = load(res.text)('title').first().text().trim()
    return this.toCandidate(pageUrl, audio.url, title, audio.quality)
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
      const parsed = parsePostTitle(decodeDoubleEncoded(title))
      candidate.artist = parsed.artist ?? ''
    }
    return candidate
  }
}

function safeHost(baseUrl: string): string | undefined {
  try {
    return new URL(baseUrl).hostname
  } catch {
    return undefined
  }
}
