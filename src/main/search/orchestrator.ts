import { randomUUID } from 'node:crypto'
import pLimit from 'p-limit'
import type { AppSettings, Candidate, SearchProgress, SourceCandidate, Track } from '@shared/types'
import { AppError } from '@shared/types'
import { normalize, containsPersian } from '@shared/normalize'
import type { LibraryStore } from '../db/library-store'
import type { SourceManager } from '../sources/registry'
import type { SourceAdapter } from '../sources/types'
import { AliasIndex } from '../matching/aliases'
import { evaluateCandidates } from '../matching/matcher'
import { logger } from '../logger'

const SUCCESS_TTL = 30 * 24 * 60 * 60 * 1000
const EMPTY_TTL = 7 * 24 * 60 * 60 * 1000

export interface SearchDeps {
  store: LibraryStore
  sources: SourceManager
  aliases: AliasIndex
  getSettings: () => AppSettings
  emitProgress: (progress: SearchProgress) => void
}

interface Job {
  controller: AbortController
  cancelled: boolean
}

export class SearchOrchestrator {
  private jobs = new Map<string, Job>()

  constructor(private deps: SearchDeps) {}

  start(trackIds: string[], sourceIds?: string[]): { jobId: string } {
    const jobId = randomUUID()
    const controller = new AbortController()
    const job: Job = { controller, cancelled: false }
    this.jobs.set(jobId, job)
    void this.run(jobId, job, trackIds, sourceIds).catch((err) => {
      logger.error('Search job failed', { jobId, error: String(err) })
    })
    return { jobId }
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId)
    if (!job) return false
    job.cancelled = true
    job.controller.abort()
    this.jobs.delete(jobId)
    return true
  }

  private async run(jobId: string, job: Job, trackIds: string[], sourceIds?: string[]): Promise<void> {
    const adapters = this.deps.sources
      .enabledAdapters()
      .filter((a) => !sourceIds || sourceIds.includes(a.id))
    if (adapters.length === 0) {
      logger.warn('Search requested with no enabled sources')
    }
    const trackLimit = pLimit(2)
    try {
      await Promise.all(
        trackIds.map((trackId) =>
          trackLimit(() => this.processTrack(jobId, job, trackId, adapters)).catch((err) => {
            if (job.cancelled) return
            logger.warn('Track search failed', { trackId, error: String(err) })
            this.deps.emitProgress({
              jobId,
              trackId,
              source: '*',
              state: 'error',
              message: err instanceof Error ? err.message : String(err)
            })
          })
        )
      )
    } finally {
      if (!job.cancelled) this.jobs.delete(jobId)
    }
  }

  private async processTrack(
    jobId: string,
    job: Job,
    trackId: string,
    adapters: SourceAdapter[]
  ): Promise<void> {
    if (job.cancelled) return
    const track = this.deps.store.getTrack(trackId)
    if (!track) return
    this.deps.store.updateTrackStatus(trackId, 'searching')
    this.deps.emitProgress({ jobId, trackId, source: '*', state: 'searching' })

    const collected: SourceCandidate[] = []
    const persianQuery = containsPersian(`${track.title} ${track.artist}`)
    const trackAdapters = persianQuery ? adapters.filter((a) => a.id !== 'audius') : adapters
    const adapterLimit = pLimit(4)
    await Promise.all(
      trackAdapters.map((adapter) =>
        adapterLimit(async () => {
          if (job.cancelled || job.controller.signal.aborted) return
          this.deps.emitProgress({ jobId, trackId, source: adapter.id, state: 'searching' })
          try {
            const results = await this.searchWithCache(adapter, track, job.controller.signal)
            if (results.length > 0) {
              collected.push(...results)
              this.deps.sources.recordSuccess(adapter.id)
              this.deps.emitProgress({ jobId, trackId, source: adapter.id, state: 'done' })
            } else {
              this.deps.emitProgress({ jobId, trackId, source: adapter.id, state: 'done', message: 'no results' })
            }
          } catch (err) {
            if (job.cancelled || (err instanceof AppError && err.code === 'cancelled')) return
            this.deps.sources.recordFailure(adapter.id)
            this.deps.emitProgress({
              jobId,
              trackId,
              source: adapter.id,
              state: 'error',
              message: err instanceof Error ? err.message : String(err)
            })
          }
        })
      )
    )
    if (job.cancelled) return

    const scored = evaluateCandidates(
      {
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        isrc: track.isrc
      },
      collected,
      this.deps.aliases
    )

    const rows: Array<Omit<Candidate, 'id'>> = scored.map((s, index) => ({
      trackId,
      source: s.candidate.source,
      pageUrl: s.candidate.pageUrl,
      directUrl: s.candidate.directUrl,
      title: s.candidate.title,
      artist: s.candidate.artist,
      album: s.candidate.album,
      coverUrl: s.candidate.coverUrl,
      quality: s.candidate.quality,
      durationMs: s.candidate.durationMs,
      matchScore: s.score,
      matchKind: s.kind,
      status: index === 0 && s.decision === 'accepted' ? 'chosen' : 'candidate',
      resolvedAt: Date.now()
    }))
    this.deps.store.replaceCandidates(trackId, rows)

    const best = scored[0]
    if (best && best.decision === 'accepted') {
      this.deps.store.updateTrackStatus(trackId, 'matched')
    } else if (scored.some((s) => s.decision === 'ambiguous')) {
      this.deps.store.updateTrackStatus(trackId, 'ambiguous')
    } else {
      this.deps.store.updateTrackStatus(trackId, 'not_found')
    }
    this.deps.emitProgress({
      jobId,
      trackId,
      source: '*',
      state: 'done',
      message: best ? `best ${best.score.toFixed(2)} (${best.decision})` : 'no candidates'
    })
  }

  private async searchWithCache(
    adapter: SourceAdapter,
    track: Track,
    signal: AbortSignal
  ): Promise<SourceCandidate[]> {
    const baseQuery = [track.artist, track.title].filter(Boolean).join(' ').trim()
    if (!baseQuery) return []
    const cacheKey = `${adapter.id}|${normalize(baseQuery)}|v3`
    const cached = this.deps.store.getCache<SourceCandidate[]>(cacheKey)
    if (cached) return cached.payload

    const variants: Array<{ title: string; artist: string }> = [
      { title: track.title, artist: track.artist }
    ]
    const titleOnly = track.title.trim()
    if (titleOnly && titleOnly !== baseQuery) variants.push({ title: titleOnly, artist: '' })
    for (const alias of this.deps.aliases.titleAliases(track.title).slice(0, 3)) {
      variants.push({ title: alias, artist: track.artist })
      variants.push({ title: alias, artist: '' })
    }

    const seen = new Set<string>()
    let results: SourceCandidate[] = []
    for (const variant of variants) {
      const key = `${normalize(variant.artist)}|${normalize(variant.title)}`
      if (seen.has(key)) continue
      seen.add(key)
      results = await adapter.search(
        {
          title: variant.title,
          artist: variant.artist,
          album: track.album,
          isrc: track.isrc,
          durationMs: track.durationMs
        },
        signal
      )
      if (results.length > 0) break
    }
    this.deps.store.putCache(cacheKey, adapter.id, baseQuery, results, results.length > 0 ? SUCCESS_TTL : EMPTY_TTL)
    return results
  }
}
