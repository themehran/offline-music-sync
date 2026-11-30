import { describe, expect, it } from 'vitest'
import type { AppSettings, Health, SourceCandidate, SourceCapability } from '@shared/types'
import { openDatabase } from '../../db/database'
import { LibraryStore } from '../../db/library-store'
import { defaultSettings } from '../../store/settings'
import { SourceManager, type AdapterRegistry } from '../../sources/registry'
import type { SourceAdapter } from '../../sources/types'
import { AliasIndex } from '../../matching/aliases'
import { SearchOrchestrator } from '../orchestrator'

class StaticAdapter implements SourceAdapter {
  readonly name = 'Static'
  readonly baseUrl = 'https://static.example'
  readonly capabilities: SourceCapability[] = ['iranian']
  readonly enabledByDefault = true
  readonly priority = 1
  readonly version = '1.0.0'
  readonly tier = 'A'
  constructor(
    readonly id: string,
    private results: SourceCandidate[]
  ) {}

  async healthCheck(): Promise<Health> {
    return { ok: true, status: 'ok', checkedAt: Date.now() }
  }
  async search(): Promise<SourceCandidate[]> {
    return this.results
  }
  async resolve(): Promise<SourceCandidate | null> {
    return this.results[0] ?? null
  }
}

function setup(results: SourceCandidate[]): {
  store: LibraryStore
  orchestrator: SearchOrchestrator
  trackId: string
} {
  const store = new LibraryStore(openDatabase(':memory:'))
  const now = Date.now()
  store.upsertPlaylist({
    id: 'p1',
    source: 'spotify',
    title: 'P',
    trackCount: 1,
    createdAt: now,
    updatedAt: now
  })
  store.insertTracks([
    {
      id: 't1',
      playlistId: 'p1',
      position: 0,
      title: 'Khoshhalam',
      artist: 'Macan Band',
      durationMs: 214000,
      status: 'pending',
      createdAt: now
    }
  ])
  const adapter = new StaticAdapter('fake', results)
  const registry: AdapterRegistry = { adapters: [adapter] }
  const settings: AppSettings = defaultSettings(['fake'])
  const sources = new SourceManager(registry, settings)
  const orchestrator = new SearchOrchestrator({
    store,
    sources,
    aliases: new AliasIndex(),
    getSettings: () => settings,
    emitProgress: () => undefined
  })
  return { store, orchestrator, trackId: 't1' }
}

async function waitForStatus(store: LibraryStore, trackId: string): Promise<string> {
  for (let i = 0; i < 100; i += 1) {
    const status = store.getTrack(trackId)?.status
    if (status && status !== 'searching' && status !== 'pending') return status
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return store.getTrack(trackId)?.status ?? 'timeout'
}

describe('SearchOrchestrator', () => {
  it('auto-accepts a strong match and persists candidates', async () => {
    const { store, orchestrator, trackId } = setup([
      {
        source: 'fake',
        title: 'Khoshhalam',
        artist: 'Macan Band',
        quality: 'mp3_320',
        durationMs: 214500,
        directUrl: 'https://cdn.example/khoshhalam.mp3'
      }
    ])
    orchestrator.start([trackId])
    const status = await waitForStatus(store, trackId)
    expect(status).toBe('matched')
    const candidates = store.listCandidates(trackId)
    expect(candidates).toHaveLength(1)
    expect(candidates[0].status).toBe('chosen')
    expect(candidates[0].matchScore).toBeGreaterThan(0.88)
    store.close()
  })

  it('marks tracks ambiguous when only weaker candidates exist', async () => {
    const { store, orchestrator, trackId } = setup([
      {
        source: 'fake',
        title: 'Khoshhalam (Live)',
        artist: 'Macan Band',
        quality: 'mp3_128',
        durationMs: 214000,
        directUrl: 'https://cdn.example/live.mp3'
      }
    ])
    orchestrator.start([trackId])
    const status = await waitForStatus(store, trackId)
    expect(status).toBe('ambiguous')
    store.close()
  })

  it('marks not_found when no source returns candidates', async () => {
    const { store, orchestrator, trackId } = setup([])
    orchestrator.start([trackId])
    const status = await waitForStatus(store, trackId)
    expect(status).toBe('not_found')
    expect(store.listCandidates(trackId)).toHaveLength(0)
    store.close()
  })

  it('reuses cached search results on a second run', async () => {
    let calls = 0
    const adapter = new StaticAdapter('fake', [
      { source: 'fake', title: 'Khoshhalam', artist: 'Macan Band', quality: 'mp3_320' }
    ])
    const originalSearch = adapter.search.bind(adapter)
    adapter.search = async () => {
      calls += 1
      return originalSearch()
    }
    const store = new LibraryStore(openDatabase(':memory:'))
    const now = Date.now()
    store.upsertPlaylist({ id: 'p1', source: 'spotify', title: 'P', trackCount: 1, createdAt: now, updatedAt: now })
    store.insertTracks([
      { id: 't1', playlistId: 'p1', position: 0, title: 'Khoshhalam', artist: 'Macan Band', status: 'pending', createdAt: now }
    ])
    const settings = defaultSettings(['fake'])
    const sources = new SourceManager({ adapters: [adapter] }, settings)
    const orchestrator = new SearchOrchestrator({
      store,
      sources,
      aliases: new AliasIndex(),
      getSettings: () => settings,
      emitProgress: () => undefined
    })
    orchestrator.start(['t1'])
    await waitForStatus(store, 't1')
    store.updateTrackStatus('t1', 'pending')
    orchestrator.start(['t1'])
    await waitForStatus(store, 't1')
    expect(calls).toBe(1)
    store.close()
  })
})
