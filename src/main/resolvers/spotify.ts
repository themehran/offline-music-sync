import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { AppError, type ResolvedPlaylist, type Track } from '@shared/types'
import type { ShareRef } from '@shared/url-parse'
import type { HttpLike } from '../sources/base/http-like'
import type { SecretStore } from '../store/secrets'
import { logger } from '../logger'
import { artistFrom, buildPlaylist, buildTrack, normalizeDurationMs, pickString, walkJson } from './util'

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize'
const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const API_BASE = 'https://api.spotify.com/v1'
const SCOPES = 'playlist-read-private playlist-read-collaborative'
const SECRET_KEY = 'spotify_refresh_token'

interface CachedToken {
  accessToken: string
  expiresAt: number
}

interface SpotifyDeps {
  http: HttpLike
  secrets: SecretStore
  getClientId: () => string | undefined
  openExternal: (url: string) => Promise<void>
}

interface SpotifyTrackObject {
  id?: string | null
  name?: string
  artists?: Array<{ name?: string }>
  album?: { name?: string }
  duration_ms?: number
  external_ids?: { isrc?: string }
  is_local?: boolean
}

export class SpotifyResolver {
  private token: CachedToken | null = null

  constructor(private deps: SpotifyDeps) {}

  isConnected(): boolean {
    return this.deps.secrets.has(SECRET_KEY)
  }

  disconnect(): void {
    this.deps.secrets.clear(SECRET_KEY)
    this.token = null
  }

  async connect(): Promise<{ ok: boolean; connected: boolean; error?: string }> {
    const clientId = this.deps.getClientId()
    if (!clientId) {
      return { ok: false, connected: false, error: 'Set a Spotify Client ID in Settings first.' }
    }
    const verifier = randomBytes(64).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(16).toString('base64url')
    const { server, port, wait } = await startLoopback()
    const redirectUri = `http://127.0.0.1:${port}/callback`
    const authorizeUrl = new URL(AUTHORIZE_URL)
    authorizeUrl.searchParams.set('response_type', 'code')
    authorizeUrl.searchParams.set('client_id', clientId)
    authorizeUrl.searchParams.set('redirect_uri', redirectUri)
    authorizeUrl.searchParams.set('scope', SCOPES)
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')
    authorizeUrl.searchParams.set('code_challenge', challenge)
    authorizeUrl.searchParams.set('state', state)

    try {
      await this.deps.openExternal(authorizeUrl.toString())
      const result = await wait
      if (result.error) throw new AppError('auth_required', result.error)
      if (result.state !== state) throw new AppError('auth_required', 'Spotify state mismatch')
      if (!result.code) throw new AppError('auth_required', 'Spotify authorization was cancelled')
      const tokens = await this.exchangeCode(clientId, result.code, verifier, redirectUri)
      if (!tokens.refresh_token) throw new AppError('auth_required', 'Spotify did not return a refresh token')
      this.deps.secrets.set(SECRET_KEY, tokens.refresh_token)
      this.token = {
        accessToken: tokens.access_token,
        expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
      }
      return { ok: true, connected: true }
    } catch (err) {
      logger.warn('Spotify connect failed', { error: String(err) })
      return { ok: false, connected: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      server.close()
    }
  }

  private async exchangeCode(
    clientId: string,
    code: string,
    verifier: string,
    redirectUri: string
  ): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier
    })
    const res = await this.deps.http.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      timeoutMs: 20000
    })
    if (!res.ok) throw new AppError('auth_required', `Spotify token exchange failed (${res.status})`)
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number }
  }

  private async getAccessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30000) return this.token.accessToken
    const refreshToken = this.deps.secrets.get(SECRET_KEY)
    const clientId = this.deps.getClientId()
    if (!refreshToken || !clientId) throw new AppError('auth_required', 'Spotify is not connected')
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId
    })
    const res = await this.deps.http.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      timeoutMs: 20000
    })
    if (!res.ok) throw new AppError('auth_required', `Spotify token refresh failed (${res.status})`)
    const tokens = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number }
    if (tokens.refresh_token) this.deps.secrets.set(SECRET_KEY, tokens.refresh_token)
    this.token = {
      accessToken: tokens.access_token,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
    }
    return this.token.accessToken
  }

  private async apiJson<T>(path: string, signal: AbortSignal): Promise<T> {
    const token = await this.getAccessToken()
    const url = path.startsWith('http') ? path : `${API_BASE}${path}`
    const res = await this.deps.http.fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal,
      timeoutMs: 20000
    })
    if (res.status === 401) {
      this.token = null
      const retryToken = await this.getAccessToken()
      const retry = await this.deps.http.fetch(url, {
        headers: { authorization: `Bearer ${retryToken}`, accept: 'application/json' },
        signal,
        timeoutMs: 20000
      })
      if (!retry.ok) throw new AppError('auth_required', `Spotify API error ${retry.status}`)
      return (await retry.json()) as T
    }
    if (!res.ok) throw new AppError('network_error', `Spotify API error ${res.status}`)
    return (await res.json()) as T
  }

  async resolve(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    if (this.isConnected()) {
      try {
        return await this.resolveViaApi(ref, signal)
      } catch (err) {
        if (err instanceof AppError && err.code === 'auth_required') {
          logger.warn('Spotify API resolve failed; falling back to public embed', { error: err.message })
        } else {
          throw err
        }
      }
    }
    return this.resolveViaEmbed(ref, signal)
  }

  private async resolveViaApi(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    if (ref.kind === 'spotify_track') {
      const track = await this.apiJson<SpotifyTrackObject>(`/tracks/${ref.id}?market=from_token`, signal)
      const built = buildPlaylist('spotify', ref.id, ref.url, this.trackTitle(track), undefined, 1)
      return { playlist: built, tracks: [this.mapTrack(built.id, 0, track)] }
    }
    if (ref.kind === 'spotify_album') {
      const album = await this.apiJson<{
        id: string
        name: string
        artists?: Array<{ name?: string }>
        tracks?: { items?: SpotifyTrackObject[]; next?: string | null }
      }>(`/albums/${ref.id}?market=from_token`, signal)
      const items = [...(album.tracks?.items ?? [])]
      let next = album.tracks?.next ?? null
      while (next) {
        const page = await this.apiJson<{ items?: SpotifyTrackObject[]; next?: string | null }>(next, signal)
        items.push(...(page.items ?? []))
        next = page.next ?? null
      }
      const built = buildPlaylist('spotify', ref.id, ref.url, album.name, artistFrom(album.artists), items.length)
      return { playlist: built, tracks: items.map((t, i) => this.mapTrack(built.id, i, t)) }
    }
    if (ref.kind === 'spotify_playlist') {
      let page = await this.apiJson<{
        name?: string
        owner?: { display_name?: string }
        items?: Array<{ track?: SpotifyTrackObject | null } | SpotifyTrackObject | null>
        next?: string | null
      }>(`/playlists/${ref.id}/tracks?limit=100&offset=0&market=from_token`, signal)
      const collected: SpotifyTrackObject[] = []
      const first = page
      let next = page.next ?? null
      this.collectItems(first.items, collected)
      while (next) {
        page = await this.apiJson(next, signal)
        this.collectItems(page.items, collected)
        next = page.next ?? null
      }
      const title = first.name ?? `Spotify playlist ${ref.id}`
      const built = buildPlaylist('spotify', ref.id, ref.url, title, first.owner?.display_name, collected.length)
      return { playlist: built, tracks: collected.map((t, i) => this.mapTrack(built.id, i, t)) }
    }
    throw new AppError('not_found', `Unsupported Spotify share type ${ref.kind}`)
  }

  private collectItems(
    items: Array<{ track?: SpotifyTrackObject | null } | SpotifyTrackObject | null> | undefined,
    out: SpotifyTrackObject[]
  ): void {
    for (const entry of items ?? []) {
      if (!entry) continue
      const track = 'track' in entry && entry.track !== undefined ? entry.track : (entry as SpotifyTrackObject)
      if (!track || typeof track !== 'object') continue
      out.push(track as SpotifyTrackObject)
    }
  }

  private mapTrack(playlistId: string, position: number, track: SpotifyTrackObject): Track {
    const local = track.is_local || !track.id
    return buildTrack(playlistId, position, {
      title: track.name,
      artist: artistFrom(track.artists),
      album: track.album?.name,
      durationMs: normalizeDurationMs(track.duration_ms),
      isrc: track.external_ids?.isrc,
      sourceTrackId: local ? undefined : (track.id ?? undefined)
    })
  }

  private trackTitle(track: SpotifyTrackObject): string {
    return `${artistFrom(track.artists)} - ${track.name ?? 'Unknown'}`
  }

  async resolveViaEmbed(ref: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    const kindPath =
      ref.kind === 'spotify_track' ? 'track' : ref.kind === 'spotify_album' ? 'album' : 'playlist'
    const url = `https://open.spotify.com/embed/${kindPath}/${ref.id}`
    const res = await this.deps.http.text(url, {
      signal,
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'en-US,en;q=0.9'
      },
      timeoutMs: 20000
    })
    if (res.status !== 200) throw new AppError('network_error', `Spotify embed returned ${res.status}`)
    const nextData = extractNextData(res.text)
    if (!nextData) throw new AppError('adapter_error', 'Could not read Spotify embed metadata')

    const tracks = this.extractEmbedTracks(nextData)
    if (tracks.length === 0) throw new AppError('not_found', 'Spotify embed had no tracks')

    let title = ''
    walkJson(nextData, (node) => {
      const entity = node.entity as Record<string, unknown> | undefined
      if (!title && entity && typeof entity.title === 'string') title = entity.title
    })
    if (!title) title = ref.kind === 'spotify_track' ? 'Spotify track' : 'Spotify playlist'
    const built = buildPlaylist('spotify', ref.id, ref.url, title, undefined, tracks.length)
    return {
      playlist: built,
      tracks: tracks.map((t, i) =>
        buildTrack(built.id, i, {
          title: t.title,
          artist: t.artist,
          durationMs: t.durationMs,
          sourceTrackId: t.sourceTrackId
        })
      )
    }
  }

  private extractEmbedTracks(nextData: unknown): Array<{
    title: string
    artist: string
    durationMs?: number
    sourceTrackId?: string
  }> {
    let list: unknown[] | null = null
    walkJson(nextData, (node) => {
      if (list) return
      for (const key of ['trackList', 'tracks']) {
        const candidate = node[key]
        if (Array.isArray(candidate) && candidate.length > 0) {
          list = candidate
          return
        }
      }
    })
    if (!list) return []
    const out: Array<{ title: string; artist: string; durationMs?: number; sourceTrackId?: string }> = []
    for (const raw of list as unknown[]) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const title = pickString(item.title, item.name)
      if (!title) continue
      const artist = pickString(item.subtitle, item.artistName, item.artist) ?? 'Unknown artist'
      const uri = pickString(item.uri)
      const sourceTrackId = uri?.startsWith('spotify:track:') ? uri.split(':').pop() : undefined
      out.push({ title, artist, durationMs: normalizeDurationMs(item.duration), sourceTrackId })
    }
    return out
  }
}

function extractNextData(html: string): unknown | null {
  const match = /<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html)
  if (!match) return null
  try {
    return JSON.parse(match[1])
  } catch {
    return null
  }
}

interface LoopbackResult {
  code?: string
  state?: string
  error?: string
}

function startLoopback(): Promise<{ server: Server; port: number; wait: Promise<LoopbackResult> }> {
  return new Promise((resolve, reject) => {
    let settle: (result: LoopbackResult) => void = () => undefined
    const wait = new Promise<LoopbackResult>((res) => {
      settle = res
    })
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const result: LoopbackResult = {
        code: url.searchParams.get('code') ?? undefined,
        state: url.searchParams.get('state') ?? undefined,
        error: url.searchParams.get('error') ?? undefined
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(
        '<!doctype html><html><body style="font-family:system-ui;padding:2rem">' +
          '<h2>Offline Music Sync</h2><p>Spotify authorization received. You can close this tab.</p>' +
          '</body></html>'
      )
      settle(result)
      server.close()
    })
    const timer = setTimeout(() => {
      settle({ error: 'Spotify authorization timed out' })
      server.close()
    }, 180000)
    timer.unref?.()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to start loopback server'))
        return
      }
      resolve({ server, port: address.port, wait })
    })
  })
}
