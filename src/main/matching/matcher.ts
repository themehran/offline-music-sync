import type { MatchKind, Quality, SourceCandidate } from '@shared/types'
import { qualityRank } from '@shared/types'
import { normalizeForMatch, type VersionFlag } from '@shared/normalize'
import { AliasIndex, similarText } from './aliases'

export interface MatchTarget {
  title: string
  artist: string
  album?: string
  durationMs?: number
  isrc?: string
}

export type MatchDecision = 'accepted' | 'ambiguous' | 'rejected'

export interface ScoredCandidate {
  candidate: SourceCandidate
  score: number
  kind: MatchKind
  decision: MatchDecision
  reason: string
  titleSimilarity: number
  artistSimilarity: number
  durationScore: number
  albumSimilarity: number
  versionConflict: boolean
}

const VERSION_FLAGS: VersionFlag[] = [
  'remix',
  'live',
  'acoustic',
  'instrumental',
  'cover',
  'spedup',
  'slowed',
  'nightcore',
  'extended',
  'feat'
]

function flagsConflict(a: VersionFlag[], b: VersionFlag[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  return VERSION_FLAGS.some((flag) => setA.has(flag) !== setB.has(flag))
}

export function durationScore(target?: number, candidate?: number): number {
  if (!target || !candidate) return 0.5
  const diff = Math.abs(target - candidate) / 1000
  if (diff <= 7) return 1
  if (diff <= 15) return 0.5
  return 0
}

export function scoreCandidate(
  target: MatchTarget,
  candidate: SourceCandidate,
  aliases: AliasIndex = new AliasIndex()
): ScoredCandidate {
  const targetTitle = normalizeForMatch(target.title)
  const candTitle = normalizeForMatch(candidate.title)
  const targetArtist = normalizeForMatch(target.artist)
  const candArtist = normalizeForMatch(candidate.artist ?? '')

  if (target.isrc && candidate.isrc && candidate.isrc === target.isrc) {
    return {
      candidate,
      score: 1,
      kind: 'isrc',
      decision: 'accepted',
      reason: 'ISRC match',
      titleSimilarity: 1,
      artistSimilarity: 1,
      durationScore: 1,
      albumSimilarity: 1,
      versionConflict: false
    }
  }

  let titleSim = similarText(target.title, candidate.title)
  if (aliases.sameTitleGroup(target.title, candidate.title)) titleSim = 1
  let artistSim: number
  if (targetArtist.text && candArtist.text && aliases.sameGroup(target.artist, candidate.artist ?? '')) {
    artistSim = 1
  } else if (!targetArtist.text || !candArtist.text) {
    artistSim = 0.5
  } else {
    artistSim = similarText(target.artist, candidate.artist)
  }
  const durScore = durationScore(target.durationMs, candidate.durationMs)
  const albumSim =
    target.album && candidate.album ? similarText(target.album, candidate.album) : 0.5

  const conflict = flagsConflict(targetTitle.flags, candTitle.flags)
  const titleExact = targetTitle.text === candTitle.text && targetTitle.text.length > 0
  const artistExact =
    targetArtist.text === candArtist.text && targetArtist.text.length > 0
  const artistAlias = aliases.sameGroup(target.artist, candidate.artist ?? '')

  let raw = 0.5 * titleSim + 0.3 * artistSim + 0.1 * durScore + 0.1 * albumSim
  if (conflict) raw = Math.min(raw, 0.6)
  const score = Math.round(raw * 1000) / 1000

  const kind: MatchKind = titleExact && (artistExact || artistAlias) ? 'exact' : 'fuzzy'

  let decision: MatchDecision
  if (score >= 0.88 && !conflict) decision = 'accepted'
  else if (score >= 0.65) decision = 'ambiguous'
  else if (titleSim >= 0.85 && durScore === 1) decision = 'ambiguous'
  else decision = 'rejected'

  const reasons: string[] = []
  if (titleExact) reasons.push('title exact')
  else reasons.push(`title ${titleSim.toFixed(2)}`)
  if (artistAlias && !artistExact) reasons.push('artist alias')
  else if (artistExact) reasons.push('artist exact')
  else if (!candArtist.text) reasons.push('artist unknown')
  else reasons.push(`artist ${artistSim.toFixed(2)}`)
  if (conflict) reasons.push('version flag conflict')
  if (durScore === 0) reasons.push('duration mismatch')

  return {
    candidate,
    score,
    kind,
    decision,
    reason: reasons.join(', '),
    titleSimilarity: titleSim,
    artistSimilarity: artistSim,
    durationScore: durScore,
    albumSimilarity: albumSim,
    versionConflict: conflict
  }
}

export function evaluateCandidates(
  target: MatchTarget,
  candidates: SourceCandidate[],
  aliases: AliasIndex = new AliasIndex()
): ScoredCandidate[] {
  return candidates
    .map((candidate) => scoreCandidate(target, candidate, aliases))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return qualityRank(b.candidate.quality as Quality) - qualityRank(a.candidate.quality as Quality)
    })
}

export function bestCandidate(
  target: MatchTarget,
  candidates: SourceCandidate[],
  aliases: AliasIndex = new AliasIndex()
): ScoredCandidate | null {
  const scored = evaluateCandidates(target, candidates, aliases)
  return scored[0] ?? null
}
