import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FakeHttp } from '../../../../tests/helpers'
import { WordPressAdapter } from '../base/WordPressAdapter'
import { HtmlSearchAdapter } from '../base/HtmlSearchAdapter'
import { SongsaraAdapter } from '../songsara'
import { WaakmanAdapter } from '../waakman'
import { RadiojavanSource } from '../radiojavan'
import { AudiusAdapter } from '../audius'
import { youtubeEntriesToCandidates } from '../ytdlp'
import { RadiojavanClient } from '../../radiojavan/client'

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../__fixtures__/${name}`, import.meta.url)), 'utf8')
}

function rjFixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../../radiojavan/__fixtures__/${name}`, import.meta.url)),
    'utf8'
  )
}

const signal = AbortSignal.timeout(5000)

describe('WordPressAdapter contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('/wp-json/wp/v2/posts'),
      respond: () => ({ status: 200, body: fixture('wordpress-search.json') })
    },
    {
      matches: (url) => url.includes('mohsen-yeganeh-nafas'),
      respond: () => ({
        status: 200,
        body: '<html><head><title>Mohsen Yeganeh - Nafas</title></head><body><audio src="https://dl.musicdel.ir/2025/Mohsen%20Yeganeh%20-%20Nafas.mp3"></audio></body></html>'
      })
    }
  ])

  const adapter = new WordPressAdapter(http, {
    id: 'musicdel',
    name: 'MusicDel',
    baseUrl: 'https://musicdel.ir',
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabledByDefault: true,
    priority: 20,
    version: '1.0.0',
    tier: 'A'
  })

  it('parses wp rest results and fetches pending post pages', async () => {
    const results = await adapter.search({ title: 'خوشحالم', artist: 'ماکان بند' }, signal)
    expect(results).toHaveLength(3)
    expect(results[0].directUrl).toContain('(320).mp3')
    expect(results[0].quality).toBe('mp3_320')
    expect(results[0].artist).toBe('macan band')
    const nafas = results.find((r) => (r.directUrl ?? '').includes('Nafas'))
    expect(nafas).toBeDefined()
  })

  it('returns no candidates when every endpoint fails', async () => {
    const failing = new FakeHttp([])
    const none = new WordPressAdapter(failing, {
      id: 'dead',
      name: 'Dead',
      baseUrl: 'https://dead.example',
      capabilities: ['iranian'],
      enabledByDefault: false,
      priority: 99,
      version: '1.0.0',
      tier: 'B'
    })
    await expect(none.search({ title: 'x', artist: 'y' }, signal)).resolves.toHaveLength(0)
  })
})

describe('WordPressAdapter RSS fallback', () => {
  const http = new FakeHttp([
    { matches: (url) => url.includes('/wp-json/'), respond: () => ({ status: 404 }) },
    { matches: (url) => url.includes('/?s='), respond: () => ({ status: 404 }) },
    {
      matches: (url) => url.includes('feed/rss2'),
      respond: () => ({ status: 200, body: fixture('rss-feed.xml') })
    },
    {
      matches: (url) => url.includes('no-direct'),
      respond: () => ({
        status: 200,
        body: '<audio src="https://mybia2music.com/uploads/Pending%20-%20Track.mp3"></audio>'
      })
    }
  ])
  const adapter = new WordPressAdapter(http, {
    id: 'mybia2music',
    name: 'MyBia2Music',
    baseUrl: 'https://mybia2music.com',
    capabilities: ['iranian', 'rss'],
    enabledByDefault: true,
    priority: 45,
    version: '1.0.0',
    tier: 'A',
    preferRss: true
  })

  it('falls back to rss then post pages', async () => {
    const results = await adapter.search({ title: 'Hello', artist: 'Adele' }, signal)
    expect(results.length).toBe(2)
    expect(results.some((r) => (r.directUrl ?? '').includes('Adele'))).toBe(true)
    expect(results.some((r) => (r.directUrl ?? '').includes('Pending'))).toBe(true)
  })
})

describe('HtmlSearchAdapter contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('ahaang.com/?s='),
      respond: () => ({ status: 200, body: fixture('ahaang-search.html') })
    }
  ])
  const adapter = new HtmlSearchAdapter(http, {
    id: 'ahaang',
    name: 'Ahaang',
    baseUrl: 'https://ahaang.com',
    capabilities: ['iranian', 'foreign'],
    enabledByDefault: true,
    priority: 35,
    version: '1.0.0',
    tier: 'A',
    fetchPosts: true
  })

  it('extracts direct dl.ahaang.com files from search results', async () => {
    const results = await adapter.search({ title: 'Lavender Haze', artist: 'Taylor Swift' }, signal)
    expect(results.length).toBeGreaterThanOrEqual(2)
    expect(results.every((r) => r.directUrl?.startsWith('https://dl.ahaang.com'))).toBe(true)
    // Ahaang ships a main file plus an explicit "(128)" sibling; the main file
    // must be inferred as 320 rather than left unknown or ranked below 128.
    expect(results.some((r) => r.quality === 'mp3_320')).toBe(true)
  })
})

describe('SongsaraAdapter contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('aram-player'),
      respond: () => ({ status: 200, body: fixture('songsara-player.json') })
    },
    {
      matches: (url) => url.includes('/4244/no-direct/'),
      respond: () => ({
        status: 200,
        body: '<html><head><title>Rescued Track</title></head><audio src="https://kk.songsara.net/mp3/rescued.mp3"></audio></html>'
      })
    }
  ])
  const adapter = new SongsaraAdapter(http)

  it('parses player json and post pages', async () => {
    const results = await adapter.search({ title: 'Time', artist: 'Hans Zimmer' }, signal)
    expect(results.length).toBe(3)
    expect(results.some((r) => r.quality === 'flac')).toBe(true)
    expect(results.some((r) => r.directUrl?.includes('rescued.mp3'))).toBe(true)
  })
})

describe('WaakmanAdapter contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('/api/search'),
      respond: () => ({ status: 200, body: fixture('waakman-search.json') })
    }
  ])
  const adapter = new WaakmanAdapter(http)

  it('parses json tracks and marks hls streams', async () => {
    const results = await adapter.search({ title: 'To Ki Boodi', artist: 'Shadmehr' }, signal)
    expect(results.length).toBe(2)
    expect(results.some((r) => r.quality === 'hls')).toBe(true)
  })
})

describe('AudiusAdapter contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('/v1/tracks/search'),
      respond: () => ({ status: 200, body: fixture('audius-search.json') })
    }
  ])
  const adapter = new AudiusAdapter(http)

  it('maps real search JSON and never claims a bitrate', async () => {
    const results = await adapter.search({ title: 'Opalite', artist: 'Taylor Swift' }, signal)
    expect(results.length).toBeGreaterThan(0)
    expect(results.length).toBeLessThanOrEqual(10)
    for (const result of results) {
      expect(result.source).toBe('audius')
      expect(result.quality).toBe('unknown')
      expect(result.directUrl).toMatch(/^https:\/\//)
      expect(result.pageUrl).toMatch(/^https:\/\/audius\.co\//)
      expect(result.durationMs ?? 0).toBeGreaterThan(1000)
    }
  })
})

describe('YouTube yt-dlp source mapping', () => {
  it('maps a real flat search result and strips video noise', () => {
    const parsed = JSON.parse(fixture('youtube-search.json')) as {
      entries: Array<{ id: string; title: string; uploader?: string; duration?: number; url?: string; thumbnails?: Array<{ url?: string }> }>
    }
    const entries = parsed.entries.map((entry) => ({
      id: entry.id,
      title: entry.title,
      uploader: entry.uploader,
      duration: entry.duration,
      webpage_url: entry.url ?? '',
      thumbnail: entry.thumbnails?.at(-1)?.url
    }))
    const candidates = youtubeEntriesToCandidates(entries)
    expect(candidates.length).toBeGreaterThan(0)
    const first = candidates[0]
    expect(first.source).toBe('youtube')
    expect(first.quality).toBe('unknown')
    expect(first.pageUrl).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/)
    expect(first.title.toLowerCase()).toContain('opalite')
    expect(first.title.toLowerCase()).not.toContain('lyric video')
    expect(first.artist.toLowerCase()).toContain('taylor swift')
    expect(first.durationMs ?? 0).toBeGreaterThan(1000)
  })
})

describe('RadiojavanSource contract', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('rj-deskcloud.com/api2/search'),
      respond: () => ({ status: 200, body: rjFixture('search.json') })
    }
  ])
  const client = new RadiojavanClient(http)
  const source = new RadiojavanSource(http, client)

  it('maps search results to AAC 256 candidates', async () => {
    const results = await source.search({ title: 'Khoshhalam', artist: 'Macan Band' }, signal)
    expect(results).toHaveLength(1)
    expect(results[0].quality).toBe('m4a_256')
    expect(results[0].directUrl).toContain('.m4a')
    expect(results[0].coverUrl).toContain('.jpg')
    expect(results[0].title).toBe('Heley Heley')
    expect(results[0].artist).toBe('Macan Band')
  })
})
