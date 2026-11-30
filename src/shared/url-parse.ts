export type ShareKind =
  | 'spotify_playlist'
  | 'spotify_track'
  | 'spotify_album'
  | 'apple_playlist'
  | 'apple_library_playlist'
  | 'apple_album'
  | 'apple_song'
  | 'radiojavan_playlist'
  | 'radiojavan_song'
  | 'podcast_rss'
  | 'unsupported'

export interface ShareRef {
  kind: ShareKind
  id: string
  url: string
  storefront?: string
  slug?: string
  trackId?: string
  original: string
}

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/

function spotifyRef(id: string, kind: ShareKind, url: string): ShareRef | null {
  if (!SPOTIFY_ID.test(id)) return null
  return { kind, id, url, original: url }
}

function parseSpotify(input: string): ShareRef | null {
  const uri = /^spotify:(playlist|track|album):([A-Za-z0-9]+)/i.exec(input)
  if (uri) {
    const map: Record<string, ShareKind> = {
      playlist: 'spotify_playlist',
      track: 'spotify_track',
      album: 'spotify_album'
    }
    return spotifyRef(uri[2], map[uri[1].toLowerCase()], input)
  }
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (!/(^|\.)spotify\.com$/.test(url.hostname)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  const idx = parts.findIndex((p) => ['playlist', 'track', 'album'].includes(p))
  if (idx < 0 || !parts[idx + 1]) return null
  const map: Record<string, ShareKind> = {
    playlist: 'spotify_playlist',
    track: 'spotify_track',
    album: 'spotify_album'
  }
  return spotifyRef(parts[idx + 1], map[parts[idx]], input)
}

function parseApple(input: string): ShareRef | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (!/(^|\.)music\.apple\.com$/.test(url.hostname)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const storefront = /^[a-z]{2}$/i.test(parts[0]) ? parts[0].toLowerCase() : 'us'
  const offset = /^[a-z]{2}$/i.test(parts[0]) ? 1 : 0
  const type = parts[offset]
  const slug = parts[offset + 1]
  const id = parts[offset + 2]
  if (type === 'playlist' && slug) {
    const maybeId = id ?? slug
    const plId = /^pl\.[A-Za-z0-9._-]+$/.test(maybeId) ? maybeId : id ?? slug
    if (!plId) return null
    return {
      kind: /^pl\.pm-/i.test(plId) ? 'apple_library_playlist' : 'apple_playlist',
      id: plId,
      url: input,
      storefront,
      slug,
      original: input
    }
  }
  if ((type === 'album' || type === 'song') && slug) {
    const mediaId = id ?? slug
    const trackId = url.searchParams.get('i') ?? undefined
    return {
      kind: type === 'album' ? 'apple_album' : 'apple_song',
      id: mediaId,
      url: input,
      storefront,
      slug,
      trackId,
      original: input
    }
  }
  return null
}

function parseRadiojavan(input: string): ShareRef | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^www\./, '')
  if (!['play.radiojavan.com', 'radiojavan.com', 'rj.app'].includes(host)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (host === 'play.radiojavan.com') {
    if (parts[0] === 'playlist' && parts[1] === 'mp3' && parts[2]) {
      return { kind: 'radiojavan_playlist', id: parts[2], url: input, original: input }
    }
    if (parts[0] === 'song' && parts[1]) {
      return { kind: 'radiojavan_song', id: parts[1], url: input, original: input }
    }
  }
  if (host === 'radiojavan.com' || host === 'www.radiojavan.com') {
    if (parts[0] === 'playlists' && parts[1] === 'playlist' && parts[3]) {
      return { kind: 'radiojavan_playlist', id: parts[3], url: input, original: input }
    }
    if (parts[0] === 'playlists' && parts[2]) {
      return { kind: 'radiojavan_playlist', id: parts[2], url: input, original: input }
    }
    if (parts[0] === 'mp3s' && parts[1] === 'mp3' && parts[2]) {
      return { kind: 'radiojavan_song', id: parts[2], url: input, original: input }
    }
    if (parts[0] === 'mp3' && parts[1]) {
      return { kind: 'radiojavan_song', id: parts[1], url: input, original: input }
    }
  }
  if (host === 'rj.app') {
    return { kind: 'unsupported', id: url.pathname, url: input, original: input }
  }
  return null
}

function parsePodcast(input: string): ShareRef | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const path = url.pathname.toLowerCase()
  const looksRss =
    /\/(?:feed|rss|atom)(?:\/|$)/.test(path) ||
    /\.(?:rss|xml)$/.test(path) ||
    url.searchParams.get('feed') === 'rss' ||
    url.searchParams.get('format') === 'rss'
  if (!looksRss) return null
  return { kind: 'podcast_rss', id: input, url: input, original: input }
}

export function parseShareUrl(input: string): ShareRef {
  const trimmed = input.trim()
  if (!trimmed) return { kind: 'unsupported', id: '', url: trimmed, original: trimmed }
  return (
    parseSpotify(trimmed) ??
    parseApple(trimmed) ??
    parseRadiojavan(trimmed) ??
    parsePodcast(trimmed) ?? {
      kind: 'unsupported',
      id: '',
      url: trimmed,
      original: trimmed
    }
  )
}

export function isSupportedShareUrl(input: string): boolean {
  return parseShareUrl(input).kind !== 'unsupported'
}

export function isShortRadiojavanUrl(input: string): boolean {
  try {
    const url = new URL(input)
    return url.hostname === 'rj.app' || /^rj\.app$/.test(url.hostname)
  } catch {
    return false
  }
}
