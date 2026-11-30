import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  bestAudio,
  cleanSiteTitle,
  extractAudioUrls,
  extractPostLinks,
  parseFilenameMeta,
  parsePostTitle,
  parseRss
} from '../extractors'

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../__fixtures__/${name}`, import.meta.url)), 'utf8')
}

describe('audio URL extraction', () => {
  it('finds and sorts audio urls from wordpress acf json', () => {
    const urls = extractAudioUrls(fixture('wordpress-search.json'), 'https://musicdel.ir')
    expect(urls.length).toBeGreaterThanOrEqual(3)
    expect(urls[0].quality).toBe('mp3_320')
    expect(urls[0].url).toContain('%20(320).mp3')
  })

  it('ignores html and image links', () => {
    const html = '<a href="/song.html">x</a><img src="/cover.jpg"><audio src="https://cdn.x/a.mp3"></audio>'
    const urls = extractAudioUrls(html, 'https://x.com')
    expect(urls).toHaveLength(1)
    expect(urls[0].url).toBe('https://cdn.x/a.mp3')
  })

  it('decodes escaped slashes and protocol-relative urls', () => {
    const html = '<script>var f = "https:\\/\\/cdn.example.com\\/a.flac";</script><source src="//cdn.example.com/b.m4a">'
    const urls = extractAudioUrls(html, 'https://example.com')
    expect(urls.some((u) => u.url === 'https://cdn.example.com/a.flac')).toBe(true)
    expect(urls.some((u) => u.url === 'https://cdn.example.com/b.m4a')).toBe(true)
  })

  it('returns the best audio and its quality', () => {
    const best = bestAudio(fixture('songsara-player.json'), 'https://songsara.net')
    expect(best?.quality).toBe('flac')
  })
})

describe('title parsing', () => {
  it('parses persian "be nam" post titles', () => {
    const parsed = parsePostTitle('دانلود آهنگ جدید ماکان بند به نام خوشحالم با کیفیت 320')
    expect(parsed.title).toContain('خوشحالم')
    expect(parsed.artist).toContain('ماکان بند')
  })

  it('parses persian "az" post titles', () => {
    const parsed = parsePostTitle('دانلود آهنگ خوشحالم از ماکان بند')
    expect(parsed.title).toContain('خوشحالم')
    expect(parsed.artist).toContain('ماکان بند')
  })

  it('parses "artist - title" post titles', () => {
    const parsed = parsePostTitle('دانلود آهنگ Taylor Swift - Anti-Hero')
    expect(parsed.artist?.toLowerCase()).toContain('taylor swift')
    expect(parsed.title.toLowerCase()).toContain('anti hero')
  })

  it('derives artist and title from filenames', () => {
    const meta = parseFilenameMeta('https://dl.example.com/Macan%20Band%20-%20Khoshhalam%20(320).mp3')
    expect(meta.artist).toBe('macan band')
    expect(meta.title).toBe('khoshhalam')
  })

  it('cleans site noise from titles', () => {
    const cleaned = cleanSiteTitle('دانلود آهنگ جدید ماکان بند خوشحالم | سایت موزیک')
    expect(cleaned).not.toContain('دانلود')
  })
})

describe('post link and rss extraction', () => {
  it('extracts post links from a search page', () => {
    const links = extractPostLinks(fixture('ahaang-search.html'), 'https://ahaang.com/?s=x', 'ahaang.com')
    const urls = links.map((l) => l.url)
    expect(urls.some((u) => u.includes('/song/12345/'))).toBe(true)
  })

  it('parses rss enclosures and description audio', () => {
    const items = parseRss(fixture('rss-feed.xml'), 'https://mybia2music.com')
    expect(items).toHaveLength(2)
    expect(items[0].audioUrl).toContain('Adele%20-%20Hello.mp3')
    expect(items[1].audioUrl).toBeUndefined()
  })
})
