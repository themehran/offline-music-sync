import { load } from 'cheerio'
import { AppError, type ResolvedPlaylist, type Track } from '@shared/types'
import { detectQualityFromUrl } from '@shared/quality-detect'
import type { ShareRef } from '@shared/url-parse'
import type { HttpLike } from '../sources/base/http-like'
import { buildPlaylist, buildTrack } from './util'

const FEED_HEADERS = {
  accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  'accept-language': 'en-US,en;q=0.9,fa;q=0.8'
}

export interface FeedEpisode {
  title: string
  pageUrl?: string
  audioUrl: string
  durationMs?: number
  guid?: string
}

export function parseFeed(xml: string, baseUrl: string): { title: string; episodes: FeedEpisode[] } {
  const $ = load(xml, { xmlMode: true })
  const title =
    text($('channel > title').first()) ||
    text($('feed > title').first()) ||
    text($('title').first()) ||
    'Podcast feed'

  const nodes = $('item').length > 0 ? $('item') : $('entry')
  const episodes: FeedEpisode[] = []
  nodes.each((_, el) => {
    const node = $(el)
    const episodeTitle = text(node.find('title').first()) || 'Untitled episode'
    const enclosure = node.find('enclosure').first()
    const mediaContent = node.find('media\\:content, content[url]').first()
    const rawAudio =
      enclosure.attr('url') ??
      mediaContent.attr('url') ??
      node.find('link[rel="enclosure"]').attr('href')
    if (!rawAudio) return
    let audioUrl: string
    try {
      audioUrl = new URL(rawAudio, baseUrl).toString()
    } catch {
      return
    }
    if (!/^https?:\/\//i.test(audioUrl)) return
    const linkNode = node.find('link[rel="alternate"]').first()
    const rawLink = text(linkNode.attr('href') ? linkNode : node.find('link').first())
    let pageUrl: string | undefined
    try {
      pageUrl = rawLink ? new URL(rawLink, baseUrl).toString() : undefined
    } catch {
      pageUrl = undefined
    }
    const guid = text(node.find('guid').first()) || text(node.find('id').first()) || undefined
    const durationMs = parseDuration(
      text(node.find('itunes\\:duration').first()) || text(node.find('duration').first())
    )
    episodes.push({ title: episodeTitle, pageUrl, audioUrl, durationMs, guid })
  })
  return { title, episodes }
}

export class RssResolver {
  constructor(private http: HttpLike) {}

  async resolve(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const res = await this.http.text(ref.url, {
      headers: FEED_HEADERS,
      signal,
      timeoutMs: 25000,
      retries: 1
    })
    if (res.status !== 200) throw new AppError('network_error', `Feed returned HTTP ${res.status}`)
    if (!/<(?:rss|feed)[\s>]/i.test(res.text)) {
      throw new AppError('adapter_error', 'URL did not return an RSS or Atom feed')
    }
    const feed = parseFeed(res.text, ref.url)
    if (feed.episodes.length === 0) {
      throw new AppError('not_found', 'Feed had no audio episodes with an enclosure URL')
    }
    const built = buildPlaylist('podcast', ref.url, ref.url, feed.title, undefined, feed.episodes.length)
    const tracks: Track[] = feed.episodes.map((episode, index) =>
      buildTrack(built.id, index, {
        title: episode.title,
        artist: feed.title,
        album: feed.title,
        durationMs: episode.durationMs,
        sourceTrackId: episode.audioUrl
      })
    )
    return { playlist: built, tracks }
  }
}

export function podcastCandidateFor(track: Track): {
  directUrl: string
  quality: ReturnType<typeof detectQualityFromUrl>
} | null {
  if (!track.sourceTrackId) return null
  if (!/^https?:\/\//i.test(track.sourceTrackId)) return null
  if (/\.(?:m3u8|mpd)(?:[?#]|$)/i.test(track.sourceTrackId)) return null
  return { directUrl: track.sourceTrackId, quality: detectQualityFromUrl(track.sourceTrackId) }
}

function text(node: { text: () => string }): string {
  return node.text().trim()
}

function parseDuration(value: string): number | undefined {
  if (!value) return undefined
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const seconds = Number(value)
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined
  }
  const parts = value.split(':').map(Number)
  if (parts.some((p) => !Number.isFinite(p))) return undefined
  let seconds = 0
  for (const part of parts) seconds = seconds * 60 + part
  return seconds > 0 ? Math.round(seconds * 1000) : undefined
}