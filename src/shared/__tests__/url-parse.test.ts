import { describe, expect, it } from 'vitest'
import { parseShareUrl } from '../url-parse'

describe('share URL parsing', () => {
  it('parses spotify playlist urls with tracking params', () => {
    const ref = parseShareUrl(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123&pt=xyz'
    )
    expect(ref.kind).toBe('spotify_playlist')
    expect(ref.id).toBe('37i9dQZF1DXcBWIGoYBM5M')
  })

  it('parses spotify URIs', () => {
    expect(parseShareUrl('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M').kind).toBe('spotify_playlist')
    expect(parseShareUrl('spotify:track:2Fxmhks0bxGSBdJ92vM42m').kind).toBe('spotify_track')
  })

  it('rejects malformed spotify ids', () => {
    expect(parseShareUrl('https://open.spotify.com/playlist/short').kind).toBe('unsupported')
  })

  it('parses apple playlist urls with and without slug', () => {
    const withSlug = parseShareUrl(
      'https://music.apple.com/us/playlist/late-night-drive/pl.u-abc123?l=en'
    )
    expect(withSlug.kind).toBe('apple_playlist')
    expect(withSlug.storefront).toBe('us')
    expect(withSlug.id).toBe('pl.u-abc123')

    const compact = parseShareUrl('https://music.apple.com/gb/playlist/pl.u-zzz999')
    expect(compact.kind).toBe('apple_playlist')
    expect(compact.id).toBe('pl.u-zzz999')
  })

  it('parses apple album and song with track id', () => {
    const album = parseShareUrl('https://music.apple.com/us/album/after-hours/1499378108?i=1499378109')
    expect(album.kind).toBe('apple_album')
    expect(album.trackId).toBe('1499378109')
    const song = parseShareUrl('https://music.apple.com/ir/song/blinding-lights/1499378109')
    expect(song.kind).toBe('apple_song')
    expect(song.storefront).toBe('ir')
  })

  it('parses radiojavan playlists and songs', () => {
    expect(parseShareUrl('https://play.radiojavan.com/playlist/mp3/pl9000').kind).toBe('radiojavan_playlist')
    expect(parseShareUrl('https://play.radiojavan.com/song/abc123').kind).toBe('radiojavan_song')
    expect(parseShareUrl('https://www.radiojavan.com/playlists/playlist/demo/pl9000').id).toBe('pl9000')
    expect(parseShareUrl('https://www.radiojavan.com/mp3s/mp3/abc123').kind).toBe('radiojavan_song')
  })

  it('marks personalized Apple playlists separately', () => {
    const ref = parseShareUrl(
      'https://music.apple.com/us/playlist/new-music/pl.pm-d5779e520ff52d7f5c2967869e2c2d3a'
    )
    expect(ref.kind).toBe('apple_library_playlist')
    expect(ref.id).toBe('pl.pm-d5779e520ff52d7f5c2967869e2c2d3a')
  })

  it('detects podcast RSS feeds', () => {
    expect(parseShareUrl('https://example.com/podcast/feed').kind).toBe('podcast_rss')
    expect(parseShareUrl('https://example.com/feed.xml').kind).toBe('podcast_rss')
    expect(parseShareUrl('https://example.com/show?feed=rss').kind).toBe('podcast_rss')
  })

  it('marks unknown urls as unsupported', () => {
    expect(parseShareUrl('https://example.com/playlist/123').kind).toBe('unsupported')
    expect(parseShareUrl('not a url').kind).toBe('unsupported')
  })
})
