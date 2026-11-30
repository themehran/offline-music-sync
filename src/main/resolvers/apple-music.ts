import { AppError, type ResolvedPlaylist, type Track } from '@shared/types'
import type { ShareRef } from '@shared/url-parse'
import type { HttpLike } from '../sources/base/http-like'
import type { SecretStore } from '../store/secrets'
import { logger } from '../logger'
import { artistFrom, buildPlaylist, buildTrack, normalizeDurationMs, pickString, walkJson } from './util'

const BROWSER_HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9'
}

interface AppleDeps {
  http: HttpLike
  secrets: SecretStore
}

interface AppleTrackFields {
  title: string
  artist: string
  album?: string
  durationMs?: number
  isrc?: string
  sourceTrackId?: string
}

export class AppleMusicResolver {
  constructor(private deps: AppleDeps) {}

  hasDeveloperToken(): boolean {
    return this.deps.secrets.has('apple_developer_token')
  }

  hasUserToken(): boolean {
    return this.deps.secrets.has('apple_music_user_token')
  }

  async resolve(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    if (ref.kind === 'apple_library_playlist') {
      return this.resolveLibraryPlaylist(ref, signal)
    }
    if (this.hasDeveloperToken() && (ref.kind === 'apple_playlist' || ref.kind === 'apple_album')) {
      try {
        return await this.resolveViaApi(ref, signal)
      } catch (err) {
        logger.warn('Apple Music API resolve failed; falling back to page parse', { error: String(err) })
      }
    }
    if (ref.kind === 'apple_album' || ref.kind === 'apple_song') {
      try {
        return await this.resolveViaPage(ref, signal)
      } catch (err) {
        logger.info('Apple Music page parse yielded no tracks; trying iTunes Lookup', {
          error: String(err)
        })
        return this.resolveViaItunesLookup(ref, signal)
      }
    }
    return this.resolveViaPage(ref, signal)
  }

  private async resolveViaPage(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const res = await this.deps.http.text(ref.url, { headers: BROWSER_HEADERS, signal, timeoutMs: 25000 })
    if (res.status !== 200) {
      throw new AppError('network_error', `Apple Music page returned ${res.status}`)
    }
    const data = extractSerializedServerData(res.text)
    if (!data) throw new AppError('adapter_error', 'Apple Music page had no serialized server data')

    const fields = this.extractTracksFromPageData(data)
    if (fields.length === 0) {
      throw new AppError('not_found', 'Apple Music page had no tracks (it may require JavaScript)')
    }
    const title =
      findPageTitle(data) ?? (ref.slug ? decodeURIComponent(ref.slug).replace(/-/g, ' ') : 'Apple Music')
    const built = buildPlaylist('apple_music', ref.id, ref.url, title, undefined, fields.length)
    return { playlist: built, tracks: fields.map((f, i) => this.toTrack(built.id, i, f)) }
  }

  private extractTracksFromPageData(data: unknown): AppleTrackFields[] {
    const collected: AppleTrackFields[] = []
    const seen = new Set<string>()
    walkJson(data, (node) => {
      const title = pickString(node.title, node.name)
      if (!title) return
      const artistLinks = node.artistLinks as Array<Record<string, unknown>> | undefined
      const subLinks = node.subtitleLinks as Array<Record<string, unknown>> | undefined
      const artist =
        pickString(node.artistName, node.artist) ??
        artistFrom(artistLinks) ??
        artistFrom(subLinks) ??
        (Array.isArray(node.artists) ? artistFrom(node.artists) : '')
      const duration = normalizeDurationMs(node.durationInMillis ?? node.duration ?? node.playbackDuration)
      const descriptor =
        node.contentDescriptor && typeof node.contentDescriptor === 'object'
          ? (node.contentDescriptor as Record<string, unknown>)
          : undefined
      const kind = pickString(descriptor?.kind, node.kind, node.type, node.contentType)?.toLowerCase() ?? ''
      const looksLikeSong = kind === 'song' || kind === 'songs' || kind === 'track' || kind === 'music-video'
      const plausibleDuration = duration !== undefined && duration >= 5000 && duration <= 1800000
      if (!looksLikeSong && !plausibleDuration) return
      if (!artist && !plausibleDuration) return
      const id =
        pickString(
          descriptor?.identifiers &&
            (descriptor.identifiers as Record<string, unknown> | undefined)?.storeAdamID,
          node.contentId,
          node.id,
          node.catalogId,
          (node.identifiers as Record<string, unknown> | undefined)?.storeAdamID
        ) ?? `${title}:${artist}`
      if (seen.has(id)) return
      seen.add(id)
      collected.push({
        title,
        artist: artist || 'Unknown artist',
        album: pickString(node.albumName, (node.album as Record<string, unknown> | undefined)?.title),
        durationMs: duration,
        isrc: pickString(node.isrc, (node.identifiers as Record<string, unknown> | undefined)?.isrc),
        sourceTrackId: pickString(
          descriptor?.identifiers &&
            (descriptor.identifiers as Record<string, unknown> | undefined)?.storeAdamID,
          node.contentId,
          node.id
        )
      })
    })
    return collected
  }

  private async resolveLibraryPlaylist(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const developerToken = this.deps.secrets.get('apple_developer_token')
    const userToken = this.deps.secrets.get('apple_music_user_token')
    if (!developerToken || !userToken) {
      throw new AppError(
        'auth_required',
        'Personalized Apple Music playlists (pl.pm-…) need your Apple Music user token and a developer token. Add them in Settings or use a public playlist link.'
      )
    }
    const url = `https://amp-api.music.apple.com/v1/me/library/playlists/${encodeURIComponent(ref.id)}?include=tracks&l=en-US`
    const res = await this.deps.http.fetch(url, {
      headers: {
        authorization: `Bearer ${developerToken}`,
        'music-user-token': userToken,
        origin: 'https://music.apple.com',
        accept: 'application/json',
        'accept-language': 'en-US'
      },
      signal,
      timeoutMs: 20000
    })
    if (res.status === 401 || res.status === 403) {
      throw new AppError(
        'auth_required',
        'Apple Music rejected the user token. Re-copy the Music-User-Token from a signed-in music.apple.com session.'
      )
    }
    if (!res.ok) throw new AppError('network_error', `Apple Music library API returned ${res.status}`)
    const body = (await res.json()) as AppleApiResponse
    const entry = body.data?.[0]
    const items = entry?.relationships?.tracks?.data ?? []
    if (items.length === 0) {
      throw new AppError('not_found', 'Apple Music library playlist returned no tracks')
    }
    const title = entry?.attributes?.name ?? `Apple Music library playlist ${ref.id}`
    const built = buildPlaylist('apple_music', ref.id, ref.url, title, entry?.attributes?.artistName, items.length)
    const tracks = items.map((item, i) =>
      buildTrack(built.id, i, {
        title: item.attributes?.name,
        artist: item.attributes?.artistName,
        album: item.attributes?.albumName,
        durationMs: normalizeDurationMs(item.attributes?.durationInMillis),
        isrc: item.attributes?.isrc,
        sourceTrackId: item.id
      })
    )
    return { playlist: built, tracks }
  }

  private async resolveViaItunesLookup(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const lookupId = ref.kind === 'apple_song' && ref.trackId ? ref.trackId : ref.id
    const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(lookupId)}&entity=song&limit=200`
    const { status, data } = await this.deps.http.json<ItunesLookupResponse>(url, {
      headers: { accept: 'application/json', 'accept-language': 'en-US,en;q=0.9' },
      signal,
      timeoutMs: 20000,
      retries: 1
    })
    if (status !== 200) throw new AppError('network_error', `iTunes Lookup returned ${status}`)
    const results = data.results ?? []
    const collection = results.find((r) => r.wrapperType === 'collection')
    let tracks = results.filter((r) => r.wrapperType === 'track' || r.kind === 'song')
    if (ref.kind === 'apple_song') {
      const only = tracks.filter((r) => String(r.trackId) === lookupId)
      tracks = only.length > 0 ? only : tracks.slice(0, 1)
    } else if (ref.trackId) {
      const only = tracks.filter((r) => String(r.trackId) === ref.trackId)
      if (only.length > 0) tracks = only
    }
    if (tracks.length === 0) {
      throw new AppError('not_found', 'iTunes Lookup found no tracks for this Apple Music link')
    }
    tracks.sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0))
    const title =
      collection?.collectionName ??
      tracks[0]?.collectionName ??
      (ref.slug ? decodeURIComponent(ref.slug).replace(/-/g, ' ') : 'Apple Music')
    const built = buildPlaylist(
      'apple_music',
      ref.id,
      ref.url,
      title,
      collection?.artistName ?? tracks[0]?.artistName,
      tracks.length
    )
    return {
      playlist: built,
      tracks: tracks.map((track, i) =>
        buildTrack(built.id, i, {
          title: track.trackName,
          artist: track.artistName,
          album: track.collectionName,
          durationMs: normalizeDurationMs(track.trackTimeMillis),
          isrc: track.isrc,
          sourceTrackId: track.trackId !== undefined ? String(track.trackId) : undefined
        })
      )
    }
  }

  private async resolveViaApi(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const token = this.deps.secrets.get('apple_developer_token')
    if (!token) throw new AppError('auth_required', 'Apple developer token missing')
    const storefront = ref.storefront ?? 'us'
    const type = ref.kind === 'apple_album' ? 'albums' : 'playlists'
    const url = `https://amp-api.music.apple.com/v1/catalog/${storefront}/${type}/${encodeURIComponent(ref.id)}?include=tracks&l=en-US`
    const res = await this.deps.http.fetch(url, {
      headers: {
        authorization: `Bearer ${token}`,
        origin: 'https://music.apple.com',
        accept: 'application/json',
        'accept-language': 'en-US'
      },
      signal,
      timeoutMs: 20000
    })
    if (!res.ok) throw new AppError('auth_required', `Apple Music API error ${res.status}`)
    const body = (await res.json()) as {
      data?: Array<{
        id: string
        attributes?: { name?: string; artistName?: string; isrc?: string }
        relationships?: {
          tracks?: {
            data?: Array<{
              id: string
              attributes?: {
                name?: string
                artistName?: string
                albumName?: string
                durationInMillis?: number
                isrc?: string
              }
            }>
          }
        }
      }>
    }
    const entry = body.data?.[0]
    const items = entry?.relationships?.tracks?.data ?? []
    const title = entry?.attributes?.name ?? `Apple Music ${ref.id}`
    const built = buildPlaylist('apple_music', ref.id, ref.url, title, entry?.attributes?.artistName, items.length)
    const tracks = items.map((item, i) =>
      buildTrack(built.id, i, {
        title: item.attributes?.name,
        artist: item.attributes?.artistName,
        album: item.attributes?.albumName,
        durationMs: normalizeDurationMs(item.attributes?.durationInMillis),
        isrc: item.attributes?.isrc,
        sourceTrackId: item.id
      })
    )
    return { playlist: built, tracks }
  }

  private toTrack(playlistId: string, position: number, f: AppleTrackFields): Track {
    return buildTrack(playlistId, position, {
      title: f.title,
      artist: f.artist,
      album: f.album,
      durationMs: f.durationMs,
      isrc: f.isrc,
      sourceTrackId: f.sourceTrackId
    })
  }
}

interface AppleApiResponse {
  data?: Array<{
    id: string
    attributes?: { name?: string; artistName?: string; isrc?: string }
    relationships?: {
      tracks?: {
        data?: Array<{
          id: string
          attributes?: {
            name?: string
            artistName?: string
            albumName?: string
            durationInMillis?: number
            isrc?: string
          }
        }>
      }
    }
  }>
}

interface ItunesLookupResponse {
  resultCount?: number
  results?: Array<{
    wrapperType?: string
    kind?: string
    trackId?: number
    trackName?: string
    artistName?: string
    collectionName?: string
    collectionId?: number
    trackTimeMillis?: number
    trackNumber?: number
    discNumber?: number
    isrc?: string
  }>
}

function extractSerializedServerData(html: string): unknown | null {
  const patterns = [
    /<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/i,
    /<script[^>]*type="application\/json"[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/i
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(html)
    if (match) {
      try {
        return JSON.parse(match[1].trim())
      } catch {
        // try next pattern
      }
    }
  }
  // Fall back to an inline assignment if present.
  const inline = /serialized-server-data\s*=\s*(\[[\s\S]*?\])\s*;?\s*<\/script>/i.exec(html)
  if (inline) {
    try {
      return JSON.parse(inline[1])
    } catch {
      return null
    }
  }
  return null
}

function findPageTitle(data: unknown): string | undefined {
  let title: string | undefined
  walkJson(data, (node) => {
    if (title) return
    const kind = pickString(node.type, node.kind)?.toLowerCase()
    if ((kind === 'playlist' || kind === 'album' || kind === 'library-playlist') && typeof node.title === 'string') {
      title = node.title
    }
  })
  return title
}
