import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../database'
import { LibraryStore } from '../library-store'
import type { Playlist, Track } from '@shared/types'

function makeStore(): LibraryStore {
  return new LibraryStore(openDatabase(':memory:'))
}

function playlist(overrides: Partial<Playlist> = {}): Playlist {
  const now = Date.now()
  return {
    id: 'p1',
    source: 'spotify',
    sourceId: 'src1',
    url: 'https://open.spotify.com/playlist/src1',
    title: 'Test Playlist',
    owner: 'tester',
    trackCount: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

function track(id: string, position: number): Track {
  return {
    id,
    playlistId: 'p1',
    position,
    title: `Title ${id}`,
    artist: 'Artist',
    album: 'Album',
    durationMs: 200000,
    status: 'pending',
    createdAt: Date.now()
  }
}

describe('LibraryStore', () => {
  it('round-trips playlists and tracks', () => {
    const store = makeStore()
    store.upsertPlaylist(playlist())
    store.insertTracks([track('t1', 0), track('t2', 1)])
    expect(store.listPlaylists()).toHaveLength(1)
    const tracks = store.listTracks('p1')
    expect(tracks.map((t) => t.id)).toEqual(['t1', 't2'])
    expect(store.getTrack('t1')?.title).toBe('Title t1')
    store.updateTrackStatus('t1', 'matched')
    expect(store.getTrack('t1')?.status).toBe('matched')
    store.close()
  })

  it('replaces playlist tracks atomically', () => {
    const store = makeStore()
    store.upsertPlaylist(playlist())
    store.insertTracks([track('t1', 0)])
    store.replacePlaylistTracks('p1', [track('t9', 0)])
    expect(store.listTracks('p1').map((t) => t.id)).toEqual(['t9'])
    store.close()
  })

  it('stores candidates and tracks chosen status', () => {
    const store = makeStore()
    store.upsertPlaylist(playlist())
    store.insertTracks([track('t1', 0)])
    const inserted = store.replaceCandidates('t1', [
      { trackId: 't1', source: 'a', title: 'A', artist: 'X', quality: 'mp3_320', status: 'candidate', matchScore: 0.9 },
      { trackId: 't1', source: 'b', title: 'B', artist: 'Y', quality: 'flac', status: 'candidate', matchScore: 0.7 }
    ])
    expect(inserted).toHaveLength(2)
    expect(store.listCandidates('t1')[0].matchScore).toBe(0.9)
    store.setChosenCandidate('t1', inserted[1].id)
    const after = store.listCandidates('t1')
    expect(after.find((c) => c.id === inserted[1].id)?.status).toBe('chosen')
    expect(after.find((c) => c.id === inserted[0].id)?.status).toBe('candidate')
    store.close()
  })

  it('cascades playlist deletion to tracks and candidates', () => {
    const store = makeStore()
    store.upsertPlaylist(playlist())
    store.insertTracks([track('t1', 0)])
    store.replaceCandidates('t1', [
      { trackId: 't1', source: 'a', title: 'A', artist: 'X', quality: 'mp3_320', status: 'candidate' }
    ])
    store.deletePlaylist('p1')
    expect(store.listTracks('p1')).toHaveLength(0)
    expect(store.listCandidates('t1')).toHaveLength(0)
    store.close()
  })

  it('expires search cache entries', () => {
    const store = makeStore()
    store.putCache('k', 'src', 'query', { items: [1] }, 60000)
    expect(store.getCache<{ items: number[] }>('k')?.payload.items).toEqual([1])
    store.putCache('e', 'src', 'query', {}, -1)
    expect(store.getCache('e')).toBeNull()
    store.close()
  })

  it('persists settings key/value pairs', () => {
    const store = makeStore()
    store.setSetting('qualityPreference', 'flac')
    store.setSetting('concurrency', { global: 2, perHost: 1 })
    expect(store.getAllSettings()).toEqual({ qualityPreference: 'flac', concurrency: { global: 2, perHost: 1 } })
    store.close()
  })

  it('finds playlists by source id', () => {
    const store = makeStore()
    store.upsertPlaylist(playlist())
    expect(store.findPlaylistBySourceId('spotify', 'src1')?.id).toBe('p1')
    expect(store.findPlaylistBySourceId('spotify', 'nope')).toBeNull()
    store.close()
  })
})

describe('database migrations', () => {
  it('sets WAL and user_version on a file database', () => {
    const path = join(tmpdir(), `oms-db-${Date.now()}.db`)
    const db = openDatabase(path)
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(Number(version.user_version)).toBe(2)
    db.close()
    // Re-open is idempotent.
    const db2 = openDatabase(path)
    expect(() => db2.prepare('SELECT 1').get()).not.toThrow()
    db2.close()
  })
})
