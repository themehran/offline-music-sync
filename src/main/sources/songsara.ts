import { load } from 'cheerio'
import type { SourceCandidate, SourceQuery } from '@shared/types'
import { detectQualityFromUrl } from '@shared/quality-detect'
import type { AdapterMeta } from './base/BaseAdapter'
import { BaseAdapter } from './base/BaseAdapter'
import type { HttpLike } from './base/http-like'
import {
  bestAudio,
  extractAudioUrls,
  extractDocumentTitle,
  extractPostLinks,
  parsePostTitle,
  walkJsonSafe,
  isAsciiOnly
} from './extractors'

export interface SongsaraItem {
  title: string
  artist?: string
  pageUrl?: string
  audioUrl?: string
}

const AUDIO_FIELDS = ['mp3', 'audio', 'file', 'stream_url', 'download', 'download_url', 'src', 'url']
const LINK_FIELDS = ['link', 'permalink', 'post_link', 'guid', 'post_url']

function firstString(item: Record<string, unknown>, fields: string[]): string | undefined {
  for (const field of fields) {
    const value = item[field]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (Array.isArray(value)) {
      const found = value.find((v) => typeof v === 'string' && v.trim())
      if (typeof found === 'string') return found
    }
    if (value && typeof value === 'object') {
      const nested = (value as Record<string, unknown>).url ?? (value as Record<string, unknown>).src
      if (typeof nested === 'string' && nested.trim()) return nested.trim()
    }
  }
  return undefined
}

export function extractSongsaraItems(data: unknown, baseUrl: string): SongsaraItem[] {
  let list: unknown[] | null = null

  const directArrays: unknown[][] = []
  walkJsonSafe(data, (node) => {
    for (const value of Object.values(node)) {
      if (Array.isArray(value) && value.length > 0) {
        const first = value[0]
        if (first && typeof first === 'object' && !Array.isArray(first)) {
          const record = first as Record<string, unknown>
          if (typeof record.title === 'string' || typeof record.name === 'string') directArrays.push(value)
        }
      }
    }
  })
  if (Array.isArray(data)) list = data
  else if (directArrays.length > 0) list = directArrays.sort((a, b) => b.length - a.length)[0]

  const items: SongsaraItem[] = []
  if (list) {
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue
      const record = raw as Record<string, unknown>
      const title = firstString(record, ['title', 'post_title', 'name', 'song_title'])
      if (!title) continue
      const artist = firstString(record, ['artist', 'singer', 'subtitle', 'artist_name'])
      const audioUrl = firstString(record, AUDIO_FIELDS)
      const pageUrl = firstString(record, LINK_FIELDS)
      items.push({
        title: decodeEntities(title),
        artist: artist ? decodeEntities(artist) : undefined,
        audioUrl: audioUrl ? new URL(audioUrl, baseUrl).toString() : undefined,
        pageUrl: pageUrl ? new URL(pageUrl, baseUrl).toString() : undefined
      })
    }
  }
  return items
}

function decodeEntities(text: string): string {
  return load(`<div>${text}</div>`)('div').text().trim()
}

export class SongsaraAdapter extends BaseAdapter {
  readonly id = 'songsara'
  readonly name = 'SongSara'
  readonly baseUrl = 'https://songsara.net'
  readonly capabilities: AdapterMeta['capabilities'] = ['foreign', 'iranian', 'flac']
  readonly enabledByDefault = false
  readonly priority = 5
  readonly version = '1.0.0'
  readonly tier = 'A'

  constructor(http: HttpLike) {
    super(http)
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!q) return []
    const collected: SourceCandidate[] = []
    const pendingPages: Array<{ pageUrl: string; title: string }> = []

    // 1) Dedicated player JSON endpoint.
    try {
      const url = `${this.baseUrl}/wp-json/aram-player/v1/car/posts?search=${encodeURIComponent(q)}&per_page=10`
      const { status, data } = await this.http.json<unknown>(url, {
        headers: { ...this.headers(), accept: 'application/json' },
        signal,
        timeoutMs: 15000,
        retries: 1
      })
      if (status === 200) {
        const items = extractSongsaraItems(data, this.baseUrl)
        for (const item of items) {
          if (item.audioUrl) {
            collected.push(this.buildCandidate(item.pageUrl ?? url, item.audioUrl, item.title, item.artist))
          } else if (item.pageUrl) {
            pendingPages.push({ pageUrl: item.pageUrl, title: item.title })
          }
        }
      }
    } catch (err) {
      this.logSearchError(err)
    }

    // 2) HTML search fallback.
    if (collected.length === 0 && pendingPages.length === 0) {
      const encodings = [encodeURIComponent(q), encodeURIComponent(encodeURIComponent(q))]
      if (!isAsciiOnly(q)) encodings.reverse()
      for (const encoded of encodings) {
        try {
          const url = `${this.baseUrl}/?s=${encoded}`
          const res = await this.http.text(url, { headers: this.headers(), signal, timeoutMs: 15000 })
          if (res.status !== 200) continue
          const links = extractPostLinks(res.text, this.baseUrl, 'songsara.net')
          if (links.length === 0) continue
          for (const link of links.slice(0, 8)) pendingPages.push({ pageUrl: link.url, title: link.title ?? '' })
          const inline = extractAudioUrls(res.text, this.baseUrl).slice(0, 3)
          for (const audio of inline) {
            collected.push(this.buildCandidate(links[0]?.url ?? url, audio.url, links[0]?.title ?? q))
          }
          break
        } catch (err) {
          this.logSearchError(err)
        }
      }
    }

    // 3) Fetch post pages for direct audio.
    for (const page of pendingPages.slice(0, 6)) {
      if (collected.length >= 10) break
      try {
        const res = await this.http.text(page.pageUrl, { headers: this.headers(), signal, timeoutMs: 15000 })
        if (res.status !== 200) continue
        const audio = bestAudio(res.text, page.pageUrl)
        if (!audio) continue
        const title = extractDocumentTitle(res.text) ?? page.title
        collected.push(this.buildCandidate(page.pageUrl, audio.url, title))
      } catch (err) {
        this.logSearchError(err)
      }
    }

    return this.dedupe(collected).slice(0, 10)
  }

  private buildCandidate(
    pageUrl: string,
    directUrl: string,
    title: string,
    artist?: string
  ): SourceCandidate {
    const parsed = parsePostTitle(title)
    const quality = detectQualityFromUrl(directUrl)
    return {
      source: this.id,
      pageUrl,
      directUrl,
      title: parsed.title || title,
      artist: artist ?? parsed.artist ?? '',
      quality
    }
  }
}
