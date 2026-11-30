import { describe, expect, it } from 'vitest'
import type { SourceCandidate } from '@shared/types'
import { AliasIndex } from '../aliases'
import { bestCandidate, evaluateCandidates, scoreCandidate } from '../matcher'

const aliases = new AliasIndex()

function candidate(overrides: Partial<SourceCandidate>): SourceCandidate {
  return {
    source: 'test',
    title: 'Khoshhalam',
    artist: 'Macan Band',
    quality: 'mp3_320',
    ...overrides
  }
}

describe('matching engine', () => {
  it('auto-accepts exact title and artist with matching duration', () => {
    const result = scoreCandidate(
      { title: 'Khoshhalam', artist: 'Macan Band', durationMs: 214000 },
      candidate({ durationMs: 214500 }),
      aliases
    )
    expect(result.decision).toBe('accepted')
    expect(result.score).toBeGreaterThanOrEqual(0.88)
    expect(result.kind).toBe('exact')
  })

  it('matches persian and english aliases', () => {
    const result = scoreCandidate(
      { title: 'Khoshhalam', artist: 'ماکان بند' },
      candidate({ artist: 'Macan Band' }),
      aliases
    )
    expect(result.artistSimilarity).toBe(1)
    expect(result.decision).toBe('accepted')
  })

  it('matches Persian title aliases to Latin transliterations', () => {
    const result = scoreCandidate(
      { title: 'هلی هلی', artist: 'ماکان بند' },
      candidate({ title: 'Heley Heley', artist: 'Macan Band' }),
      aliases
    )
    expect(result.titleSimilarity).toBe(1)
    expect(result.decision).toBe('accepted')
  })

  it('matches the Khoshhalam / خوشحالم title pair', () => {
    const result = scoreCandidate(
      { title: 'خوشحالم', artist: 'Macan Band' },
      candidate({ title: 'Khoshhalam', artist: 'Macan Band' }),
      aliases
    )
    expect(result.titleSimilarity).toBe(1)
    expect(result.decision).toBe('accepted')
  })

  it('exposes title variants for query generation without merging different songs', () => {
    expect(aliases.titleAliases('Khoshhalam')).toEqual(['خوشحالم'])
    expect(aliases.titleAliases('Khoshhalam')).not.toContain('هلی هلی')
    expect(aliases.titleAliases('Heley Heley')).toContain('هلی هلی')
  })

  it('caps remix version conflicts at 0.60', () => {
    const result = scoreCandidate(
      { title: 'Khoshhalam', artist: 'Macan Band' },
      candidate({ title: 'Khoshhalam (Remix)' }),
      aliases
    )
    expect(result.versionConflict).toBe(true)
    expect(result.score).toBeLessThanOrEqual(0.6)
    expect(result.decision).not.toBe('accepted')
  })

  it('penalizes large duration mismatches', () => {
    const result = scoreCandidate(
      { title: 'Khoshhalam', artist: 'Macan Band', durationMs: 214000 },
      candidate({ durationMs: 360000 }),
      aliases
    )
    expect(result.durationScore).toBe(0)
    expect(result.score).toBeLessThan(0.95)
  })

  it('short-circuits on matching ISRC', () => {
    const result = scoreCandidate(
      { title: 'Blinding Lights', artist: 'The Weeknd', isrc: 'USUG11904206' },
      candidate({ source: 'x', title: 'blinding lights', artist: 'the weeknd', isrc: 'USUG11904206' }),
      aliases
    )
    expect(result.kind).toBe('isrc')
    expect(result.score).toBe(1)
  })

  it('prefers better quality when scores tie', () => {
    const best = bestCandidate(
      { title: 'Time', artist: 'Hans Zimmer' },
      [
        candidate({ title: 'Time', artist: 'Hans Zimmer', quality: 'mp3_128' }),
        candidate({ title: 'Time', artist: 'Hans Zimmer', quality: 'flac' })
      ],
      aliases
    )
    expect(best?.candidate.quality).toBe('flac')
  })

  it('rejects unrelated candidates', () => {
    const scored = evaluateCandidates(
      { title: 'Khoshhalam', artist: 'Macan Band' },
      [candidate({ title: 'Completely Different Song', artist: 'Someone Else' })],
      aliases
    )
    expect(scored[0].decision).toBe('rejected')
  })

  it('surfaces ambiguous candidates when below auto threshold but strong', () => {
    const result = scoreCandidate(
      { title: 'Blinding Lights', artist: 'The Weeknd' },
      candidate({ title: 'Blinding Lights (Radio Edit)', artist: 'The Weeknd' }),
      aliases
    )
    expect(['ambiguous', 'accepted']).toContain(result.decision)
  })
})
