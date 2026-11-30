import type { ResolvedPlaylist } from '@shared/types'
import { parseShareUrl, type ShareRef } from '@shared/url-parse'
import type { HttpLike } from '../sources/base/http-like'
import type { RadiojavanClient } from '../radiojavan/client'
import { buildPlaylist, buildTrack } from './util'

export class RadiojavanResolver {
  constructor(
    private client: RadiojavanClient,
    private http: HttpLike
  ) {}

  async resolve(refInput: ShareRef, signal: AbortSignal): Promise<ResolvedPlaylist> {
    let ref = refInput
    if (ref.original.includes('rj.app')) {
      if (!this.http.resumeUrl) throw new Error('HTTP client cannot resolve short links')
      const resolved = await this.http.resumeUrl(ref.original, signal)
      ref = parseShareUrl(resolved)
    }

    if (ref.kind === 'radiojavan_playlist') {
      const playlist = await this.client.getPlaylist(ref.id, signal)
      const built = buildPlaylist(
        'radiojavan',
        playlist.id,
        ref.url,
        playlist.title,
        playlist.owner,
        playlist.songs.length
      )
      const tracks = playlist.songs.map((song, index) =>
        buildTrack(built.id, index, {
          title: song.name,
          artist: song.artist,
          album: song.album,
          durationMs: song.durationMs,
          sourceTrackId: song.id
        })
      )
      return { playlist: built, tracks }
    }

    if (ref.kind === 'radiojavan_song') {
      const song = await this.client.getSong(ref.id, signal)
      const built = buildPlaylist('radiojavan', `song:${song.id}`, ref.url, `${song.artist} - ${song.name}`, song.artist, 1)
      const track = buildTrack(built.id, 0, {
        title: song.name,
        artist: song.artist,
        album: song.album,
        durationMs: song.durationMs,
        sourceTrackId: song.id
      })
      return { playlist: built, tracks: [track] }
    }

    throw new Error(`RadiojavanResolver cannot handle ${ref.kind}`)
  }
}
