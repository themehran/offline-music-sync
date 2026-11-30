import type { SourceCandidate, SourceQuery, SourceCapability } from '@shared/types'
import type { RadiojavanClient } from '../radiojavan/client'
import { rjSongCandidate } from '../radiojavan/client'
import { BaseAdapter } from './base/BaseAdapter'
import type { HttpLike } from './base/http-like'
import { bestAudio } from './extractors'

export class RadiojavanSource extends BaseAdapter {
  readonly id = 'radiojavan'
  readonly name = 'Radiojavan'
  readonly baseUrl = 'https://play.radiojavan.com'
  readonly capabilities: SourceCapability[] = ['iranian', 'foreign']
  readonly enabledByDefault = true
  readonly priority = 10
  readonly version = '1.0.0'
  readonly tier = 'A'

  constructor(
    http: HttpLike,
    private client: RadiojavanClient
  ) {
    super(http)
  }

  async search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]> {
    const q = [query.artist, query.title].filter(Boolean).join(' ').trim()
    if (!q) return []
    const songs = await this.client.search(q, signal)
    return songs.slice(0, 10).map((song) => rjSongCandidate(song))
  }

  override async resolve(pageUrl: string, signal: AbortSignal): Promise<SourceCandidate | null> {
    const idMatch = /(?:song|mp3)\/([A-Za-z0-9]+)/.exec(pageUrl)
    if (idMatch) {
      const song = await this.client.getSong(idMatch[1], signal)
      return rjSongCandidate(song)
    }
    const html = await this.http.text(pageUrl, { headers: this.headers(), signal, timeoutMs: 15000 })
    if (html.status !== 200) return null
    const audio = bestAudio(html.text, pageUrl)
    if (!audio) return null
    return {
      source: this.id,
      pageUrl,
      directUrl: audio.url,
      title: pageUrl,
      artist: '',
      quality: audio.quality
    }
  }
}
