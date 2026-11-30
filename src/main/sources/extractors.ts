import { load } from 'cheerio'
import type { Quality } from '@shared/types'
import { detectQualityFromText, detectQualityFromUrl } from '@shared/quality-detect'
import { normalize, stripNoise, unifyPersian } from '@shared/normalize'

const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|opus|wav)(?:$|[?#])/i
const REJECT_EXT = /\.(html?|js|mjs|css|json|png|jpe?g|gif|webp|svg|ico|php)(?:$|[?#])/i

const ATTRIBUTE_PATTERNS = [
  /<audio[^>]+src\s*=\s*["']([^"']+)["']/gi,
  /<source[^>]+src\s*=\s*["']([^"']+)["']/gi,
  /(?:href|src)\s*=\s*["']([^"']+)["']/gi,
  /data-[\w-]+\s*=\s*["']([^"']+)["']/gi
]

const KEY_PATTERNS = [
  /"(?:mp3|mp3_link|mp3_320|mp3_128|audio|audio_url|file|filename|download_link|download|download_url|link320|link_320|f320|music320|music_320|link128|link_128|f128|music128|music_128|high_quality|low_quality|music_link|stream_url|src|url)"\s*:\s*"([^"]+)"/gi,
  /'(?:mp3|audio|file|download_link|link320|link128|f320|music320|music128|high_quality|low_quality|music_link|stream_url|src|url)'\s*:\s*'([^']+)'/gi
]

const QUOTED_AUDIO = /["']([^"']+\.(?:mp3|m4a|aac|flac|ogg|opus|wav)(?:\?[^"']*)?)["']/gi

const BARE_URL = /https?:\\?\/\\?\/[^\s"'<>()]+/gi
const PROTOCOL_RELATIVE = /(?:^|["'(\s])(\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'<>()]+)/gi

export interface ExtractedAudio {
  url: string
  quality: Quality
}

function htmlDecode(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\\//g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/\\u002F/g, '/')
}

function absolutize(raw: string, baseUrl?: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (value.startsWith('//')) return `https:${value}`
  if (/^https?:\/\//i.test(value)) return value
  if (!baseUrl) return null
  try {
    return new URL(value, baseUrl).toString()
  } catch {
    return null
  }
}

function looksLikeAudioUrl(url: string): boolean {
  if (REJECT_EXT.test(url)) return false
  if (AUDIO_EXT.test(url)) return true
  return /\/(?:mp3|audio|music|media|download)\//i.test(url)
}

const PRIORITY_KEYS = /link320|f320|music_320|high_quality|hq/i
const LOW_KEYS = /link128|f128|music_128|low_quality|lq/i

export function extractAudioUrls(input: string, baseUrl?: string): ExtractedAudio[] {
  const decoded = htmlDecode(input)
  const found = new Map<string, Quality>()

  const consider = (raw: string, hint?: string): void => {
    const url = absolutize(raw, baseUrl)
    if (!url || !/^https?:\/\//i.test(url)) return
    if (!looksLikeAudioUrl(url)) return
    const quality =
      hint && PRIORITY_KEYS.test(hint)
        ? 'mp3_320'
        : hint && LOW_KEYS.test(hint)
          ? 'mp3_128'
          : detectQualityFromUrl(url)
    const existing = found.get(url)
    found.set(url, existing && existing !== 'unknown' ? existing : quality)
  }

  for (const pattern of ATTRIBUTE_PATTERNS) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(decoded))) consider(match[1])
  }
  for (const pattern of KEY_PATTERNS) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(decoded))) consider(match[1], match[0])
  }
  for (const pattern of [QUOTED_AUDIO, BARE_URL, PROTOCOL_RELATIVE]) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(decoded))) {
      const candidate = match[1] ?? match[0]
      consider(candidate.replace(/^["'(\s]+/, '').replace(/["')\s]+$/, ''))
    }
  }

  // Sites like Ahaang ship a main file plus an explicit "(128)" sibling.
  // Infer 320 for the unmarked sibling so we never prefer the 128 variant.
  const groups = new Map<string, Array<{ url: string; quality: Quality }>>()
  for (const [url, quality] of found.entries()) {
    const key = baseGroupKey(url)
    const list = groups.get(key) ?? []
    list.push({ url, quality })
    groups.set(key, list)
  }
  for (const list of groups.values()) {
    if (!list.some((entry) => entry.quality === 'mp3_128')) continue
    for (const entry of list) {
      if (entry.quality === 'unknown') found.set(entry.url, 'mp3_320')
    }
  }

  return [...found.entries()]
    .map(([url, quality]) => ({ url, quality }))
    .sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality))
}

function baseGroupKey(url: string): string {
  try {
    const path = decodeURIComponent(new URL(url).pathname)
    const base = path.split('/').pop() ?? path
    return base
      .replace(/\.(?:mp3|m4a|aac|flac|ogg|opus|wav)$/i, '')
      .replace(/\((?:128|256|320)\)/g, '')
      .replace(/\[(?:128|256|320)\]/g, '')
      .replace(/\b(?:128|256|320)\b/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
      .trim()
  } catch {
    return url
  }
}

function qualityScore(q: Quality): number {
  switch (q) {
    case 'flac':
      return 100
    case 'mp3_320':
      return 90
    case 'm4a_256':
      return 80
    case 'mp3_256':
      return 70
    case 'mp3_128':
      return 60
    default:
      return 10
  }
}

export function bestAudio(input: string, baseUrl?: string): ExtractedAudio | null {
  const all = extractAudioUrls(input, baseUrl)
  return all[0] ?? null
}

export interface ParsedTitle {
  title: string
  artist?: string
  album?: string
}

export function extractDocumentTitle(html: string): string | undefined {
  const $ = load(html)
  const title = $('title').first().text().trim()
  if (title) return title
  const og = $('meta[property="og:title"]').attr('content')
  return og?.trim() || undefined
}

export function cleanSiteTitle(raw: string): string {
  let text = unifyPersian(raw)
  text = text.replace(/[-–—_|]+/g, ' - ')
  const parts = text
    .split(/\s+-\s+/)
    .map((p) => stripNoise(normalize(p)))
    .filter((p) => p.length > 1)
  if (parts.length === 0) return stripNoise(normalize(text))
  return parts.sort((a, b) => b.length - a.length)[0]
}

export function parsePostTitle(raw: string): ParsedTitle {
  const text = unifyPersian(raw)
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/[«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const beNam = /(?:^|\s)به\s+نام\s+(.+)$/i.exec(text)
  if (beNam) {
    const title = stripNoise(normalize(beNam[1]))
    const before = text.slice(0, beNam.index).replace(/(?:^|\s)دانلود\s+آهنگ(?:\s+جدید)?/gi, ' ')
    const artistMatch = /(?:^|\s)از\s+(.+)$/i.exec(before)
    const artist = stripNoise(normalize(artistMatch ? artistMatch[1] : before))
    if (title) return { title, artist: artist || undefined }
  }

  const az = /\s+از\s+([^|]+?)(?:\s+با\s+کیفیت.*|\s*[-–|].*)?$/i.exec(text)
  if (az) {
    const before = text.slice(0, az.index).replace(/(?:^|\s)دانلود\s+آهنگ(?:\s+جدید)?/gi, ' ')
    const title = stripNoise(normalize(before))
    const artist = stripNoise(normalize(az[1]))
    if (title) return { title, artist: artist || undefined }
  }

  const segments = text
    .split(/\s+[-–|]\s+/)
    .map((s) => stripNoise(normalize(s)))
    .filter((s) => s.length > 1)
  if (segments.length >= 2) {
    return { artist: segments[0], title: segments[1] }
  }
  return { title: stripNoise(normalize(text)) }
}


export function isAsciiOnly(text: string): boolean {
  for (const ch of text) {
    if (ch.charCodeAt(0) > 0x7f) return false
  }
  return true
}

export function parseFilenameMeta(url: string): ParsedTitle {
  let base: string
  try {
    const parsed = new URL(url)
    base = decodeURIComponent(parsed.pathname.split('/').pop() ?? '')
  } catch {
    base = url.split('/').pop() ?? url
  }
  base = base.replace(AUDIO_EXT, '').replace(/\+/g, ' ').replace(/_/g, ' ').trim()
  base = base.replace(/^\d{1,3}[\s.\-_]+/, '').trim()
  const cleaned = unifyPersian(base).replace(/\s+/g, ' ')
  const parts = cleaned.split(/\s+-\s+/)
  if (parts.length >= 2) {
    const artist = stripNoise(normalize(parts[0]))
    const title = stripNoise(normalize(parts.slice(1).join(' - ')))
    if (title.length > 1) return { title, artist: artist || undefined }
  }
  return { title: stripNoise(normalize(cleaned)) }
}

export interface PostLink {
  url: string
  title?: string
}

export function extractPostLinks(html: string, baseUrl: string, baseHost?: string): PostLink[] {
  const $ = load(html)
  const out = new Map<string, PostLink>()
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')
    if (!href) return
    let url: URL
    try {
      url = new URL(href, baseUrl)
    } catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    if (baseHost && !url.hostname.endsWith(baseHost)) return
    const path = url.pathname.toLowerCase()
    const isPost =
      /\/(?:mp3|song|music|track|download|آهنگ|ahang)\//.test(path) ||
      /-\d{2,}\/?$/.test(path) ||
      /\/(?:[a-z0-9-]+)\/?$/.test(path)
    if (!isPost) return
    if (/\/(?:category|tag|author|page|search|about|contact|dmca|privacy)\//.test(path)) return
    const text = $(el).text().trim().replace(/\s+/g, ' ')
    if (!out.has(url.toString())) out.set(url.toString(), { url: url.toString(), title: text || undefined })
  })
  return [...out.values()].slice(0, 40)
}

export interface RssItem {
  title: string
  link: string
  audioUrl?: string
  description?: string
}

export function parseRss(xml: string, baseUrl: string): RssItem[] {
  const $ = load(xml, { xmlMode: true })
  const items: RssItem[] = []
  $('item').each((_, el) => {
    const title = $(el).find('title').first().text().trim()
    const link = $(el).find('link').first().text().trim()
    const enclosure = $(el).find('enclosure').attr('url')
    const description = $(el).find('description').first().text()
    const fromDescription = description ? bestAudio(description, baseUrl)?.url : undefined
    const audioUrl = enclosure || fromDescription
    if (link) items.push({ title, link: new URL(link, baseUrl).toString(), audioUrl, description })
  })
  return items
}

export function decodeDoubleEncoded(value: string): string {
  try {
    const once = decodeURIComponent(value)
    if (/%[0-9A-Fa-f]{2}/.test(once)) return decodeURIComponent(once)
    return once
  } catch {
    return value
  }
}

export function qualityHintForSite(text: string): Quality {
  return detectQualityFromText(text)
}

export function walkJsonSafe(
  root: unknown,
  visit: (node: Record<string, unknown>) => void,
  maxNodes = 50000
): void {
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
