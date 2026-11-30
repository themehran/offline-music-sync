import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeHttp } from '../../../../tests/helpers'
import { SecretStore } from '../../store/secrets'
import { parseShareUrl } from '@shared/url-parse'
import { SpotifyResolver } from '../spotify'
import { AppleMusicResolver } from '../apple-music'
import { RadiojavanResolver } from '../radiojavan'
import { RssResolver } from '../rss'
import { RadiojavanClient } from '../../radiojavan/client'

function songsaraFixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../../sources/__fixtures__/${name}`, import.meta.url)), 'utf8')
}
function rjFixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../../radiojavan/__fixtures__/${name}`, import.meta.url)), 'utf8')
}

const signal = AbortSignal.timeout(5000)
const secrets = new SecretStore(join(tmpdir(), `oms-test-${Date.now()}.enc`), null)

describe('SpotifyResolver public embed fallback', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('open.spotify.com/embed'),
      respond: () => ({ status: 200, body: songsaraFixture('spotify-embed.html') })
    }
  ])
  const resolver = new SpotifyResolver({
    http,
    secrets,
    getClientId: () => undefined,
    openExternal: async () => undefined
  })

  it('parses playlist embed metadata', async () => {
    const ref = parseShareUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
    const result = await resolver.resolve(ref, signal)
    expect(result.playlist.title).toBe('Late Night Drive')
    expect(result.tracks).toHaveLength(2)
    expect(result.tracks[0].title).toBe('Blinding Lights')
    expect(result.tracks[0].artist).toBe('The Weeknd')
    expect(result.tracks[0].durationMs).toBe(200040)
  })
})

describe('AppleMusicResolver public page parse', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('music.apple.com'),
      respond: () => ({ status: 200, body: songsaraFixture('apple-playlist.html') })
    }
  ])
  const resolver = new AppleMusicResolver({ http, secrets })

  it('parses serialized-server-data tracks', async () => {
    const ref = parseShareUrl('https://music.apple.com/us/playlist/late-night-drive/pl.u-abc123')
    const result = await resolver.resolve(ref, signal)
    expect(result.playlist.title).toBe('Late Night Drive')
    expect(result.tracks).toHaveLength(2)
    expect(result.tracks[0].title).toBe('Blinding Lights')
    expect(result.tracks[0].isrc).toBe('USUG11904206')
    expect(result.tracks[0].durationMs).toBe(200040)
  })
})

describe('RadiojavanResolver', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('mp3_playlist_with_items'),
      respond: () => ({ status: 200, body: rjFixture('playlist.json') })
    },
    {
      matches: (url) => url.includes('/mp3?id='),
      respond: () => ({ status: 200, body: rjFixture('song.json') })
    }
  ])
  const client = new RadiojavanClient(http)
  const resolver = new RadiojavanResolver(client, http)

  it('resolves a playlist into tracks', async () => {
    const ref = parseShareUrl('https://play.radiojavan.com/playlist/mp3/pl9000')
    const result = await resolver.resolve(ref, signal)
    expect(result.playlist.title).toBe('Persian Road Trip')
    expect(result.tracks).toHaveLength(2)
    expect(result.tracks[0].title).toBe('Khoshhalam')
    expect(result.tracks[0].durationMs).toBe(214000)
  })

  it('resolves a single song into a one-track playlist', async () => {
    const ref = parseShareUrl('https://play.radiojavan.com/song/abc123')
    const result = await resolver.resolve(ref, signal)
    expect(result.tracks).toHaveLength(1)
    expect(result.tracks[0].artist).toBe('Macan Band')
  })
})

describe('AppleMusicResolver personalized playlists and iTunes fallback', () => {
  it('parses pl.pm URLs as apple_library_playlist', () => {
    const ref = parseShareUrl(
      'https://music.apple.com/us/playlist/new-music/pl.pm-d5779e520ff52d7f5c2967869e2c2d3a'
    )
    expect(ref.kind).toBe('apple_library_playlist')
    expect(ref.id).toBe('pl.pm-d5779e520ff52d7f5c2967869e2c2d3a')
  })

  it('requires a user token for personalized playlists', async () => {
    const localSecrets = new SecretStore(join(tmpdir(), `oms-apple-${Date.now()}.enc`), null)
    localSecrets.set('apple_developer_token', 'developer')
    const resolver = new AppleMusicResolver({ http: new FakeHttp([]), secrets: localSecrets })
    const ref = parseShareUrl(
      'https://music.apple.com/us/playlist/new-music/pl.pm-d5779e520ff52d7f5c2967869e2c2d3a'
    )
    await expect(resolver.resolve(ref, signal)).rejects.toMatchObject({ code: 'auth_required' })
  })

  it('maps library API tracks when both tokens exist', async () => {
    const localSecrets = new SecretStore(join(tmpdir(), `oms-apple-${Date.now()}-b.enc`), null)
    localSecrets.set('apple_developer_token', 'developer')
    localSecrets.set('apple_music_user_token', 'user')
    const http = new FakeHttp([
      {
        matches: (url) => url.includes('/v1/me/library/playlists/'),
        respond: () => ({ status: 200, body: songsaraFixture('apple-library-playlist.json') })
      }
    ])
    const resolver = new AppleMusicResolver({ http, secrets: localSecrets })
    const ref = parseShareUrl(
      'https://music.apple.com/us/playlist/new-music/pl.pm-d5779e520ff52d7f5c2967869e2c2d3a'
    )
    const result = await resolver.resolve(ref, signal)
    expect(result.playlist.title).toBe('My Library Mix')
    expect(result.tracks).toHaveLength(2)
    expect(result.tracks[0].title).toBe('Blinding Lights')
    expect(result.tracks[1].artist).toBe('Macan Band')
    expect(http.calls[0]).toContain('/v1/me/library/playlists/pl.pm-')
  })

  it('falls back to iTunes Lookup for the supplied album', async () => {
    const http = new FakeHttp([
      {
        matches: (url) => url.includes('music.apple.com'),
        respond: () => ({ status: 200, body: '<html><head><title>Apple Music</title></head><body></body></html>' })
      },
      {
        matches: (url) => url.includes('itunes.apple.com/lookup'),
        respond: () => ({ status: 200, body: songsaraFixture('itunes-lookup.json') })
      }
    ])
    const resolver = new AppleMusicResolver({ http, secrets })
    const ref = parseShareUrl('https://music.apple.com/us/album/adhd-focus-music-for-work/1820383671')
    const result = await resolver.resolve(ref, signal)
    expect(result.tracks).toHaveLength(20)
    expect(result.playlist.title).toBe('ADHD Focus Music for Work')
    expect(result.tracks[0].artist).toBe('WorkFlow Music')
    expect(result.tracks[0].durationMs).toBeGreaterThan(1000)
  })
})

describe('RssResolver podcasts', () => {
  const http = new FakeHttp([
    {
      matches: (url) => url.includes('/podcast/feed'),
      respond: () => ({ status: 200, body: songsaraFixture('rss-feed.xml') })
    }
  ])
  const resolver = new RssResolver(http)

  it('maps enclosure episodes to downloadable tracks', async () => {
    const ref = parseShareUrl('https://example.com/podcast/feed')
    expect(ref.kind).toBe('podcast_rss')
    const result = await resolver.resolve(ref, signal)
    expect(result.playlist.source).toBe('podcast')
    expect(result.playlist.title).toBe('MyBia2Music Search')
    expect(result.tracks).toHaveLength(1)
    expect(result.tracks[0].title).toContain('Adele')
    expect(result.tracks[0].sourceTrackId).toContain('Adele%20-%20Hello.mp3')
  })
})

describe('live-captured fixtures', () => {
  it('parses a real Apple Music playlist page', async () => {
    const http = new FakeHttp([
      {
        matches: (url) => url.includes('music.apple.com'),
        respond: () => ({ status: 200, body: songsaraFixture('apple-playlist-real.html') })
      }
    ])
    const resolver = new AppleMusicResolver({ http, secrets })
    const ref = parseShareUrl(
      'https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb'
    )
    const result = await resolver.resolve(ref, signal)
    expect(result.tracks.length).toBeGreaterThan(5)
    const sample = result.tracks[0]
    expect(sample.title.length).toBeGreaterThan(0)
    expect(sample.artist.length).toBeGreaterThan(0)
    expect(sample.durationMs ?? 0).toBeGreaterThan(1000)
  })

  it('parses a real Spotify embed page', async () => {
    const http = new FakeHttp([
      {
        matches: (url) => url.includes('open.spotify.com/embed'),
        respond: () => ({ status: 200, body: songsaraFixture('spotify-embed-real.html') })
      }
    ])
    const resolver = new SpotifyResolver({
      http,
      secrets,
      getClientId: () => undefined,
      openExternal: async () => undefined
    })
    const ref = parseShareUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
    const result = await resolver.resolve(ref, signal)
    expect(result.tracks.length).toBeGreaterThan(5)
    expect(result.tracks[0].title.length).toBeGreaterThan(0)
    expect(result.tracks[0].artist.length).toBeGreaterThan(0)
  })

  it('maps a real Radiojavan search response', async () => {
    const http = new FakeHttp([
      {
        matches: (url) => url.includes('api2/search'),
        respond: () => ({ status: 200, body: rjFixture('search-real.json') })
      },
      {
        matches: (url) => url.includes('mp3_playlist_with_items'),
        respond: () => ({ status: 200, body: rjFixture('playlist-real.json') })
      }
    ])
    const client = new RadiojavanClient(http)
    const songs = await client.search('macan band', signal)
    expect(songs.length).toBeGreaterThan(0)
    expect(songs[0].name.length).toBeGreaterThan(0)
    expect(songs[0].artist.length).toBeGreaterThan(0)
    expect(songs[0].durationMs ?? 0).toBeGreaterThan(20000)

    const resolver = new RadiojavanResolver(client, http)
    const playlist = await resolver.resolve(
      parseShareUrl('https://play.radiojavan.com/playlist/mp3/ccd3d0d1a875'),
      signal
    )
    expect(playlist.playlist.title).toContain('Macan')
    expect(playlist.tracks.length).toBe(3)
  })
})
