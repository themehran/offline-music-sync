import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { useApp } from '../store'
import { Badge, Button, Card, EmptyState } from './ui'
import { formatDuration, qualityClass, qualityLabel, statusClass } from '../lib/format'

export function MatchesScreen(): ReactNode {
  const { activePlaylist, tracks, candidates, loadCandidates, chooseCandidate, setTab, runSearch, t } = useApp()

  useEffect(() => {
    for (const track of tracks) {
      if (!candidates[track.id] && (track.status === 'matched' || track.status === 'ambiguous')) {
        void loadCandidates(track.id)
      }
    }
  }, [tracks, candidates, loadCandidates])

  if (!activePlaylist) {
    return (
      <EmptyState title={t('matches.noPlaylistTitle')} hint={t('matches.noPlaylistHint')} />
    )
  }

  const reviewTracks = tracks.filter(
    (t) => t.status === 'matched' || t.status === 'ambiguous' || t.status === 'not_found' || (candidates[t.id]?.length ?? 0) > 0
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{t('matches.title')}</h1>
          <p className="text-xs text-neutral-500">
            {t('matches.subtitle')}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setTab('main')}>
          {t('matches.backToTracks')}
        </Button>
      </div>

      {reviewTracks.length === 0 ? (
        <EmptyState
          title={t('matches.noCandidatesTitle')}
          hint={t('matches.noCandidatesHint')}
        />
      ) : (
        <div className="space-y-3">
          {reviewTracks.map((track) => {
            const list = candidates[track.id]
            return (
              <Card key={track.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-neutral-100" dir="auto">
                      {track.title}
                    </p>
                    <p className="truncate text-xs text-neutral-400" dir="auto">
                      {track.artist} · {formatDuration(track.durationMs)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={statusClass(track.status)}>{t('status.' + track.status)}</Badge>
                    <Button size="sm" variant="ghost" onClick={() => void runSearch([track.id])}>
                      {t('matches.reSearch')}
                    </Button>
                    {!list ? (
                      <Button size="sm" onClick={() => void loadCandidates(track.id)}>
                        {t('matches.loadCandidates')}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {list ? (
                  list.length === 0 ? (
                    <p className="text-xs text-neutral-500">{t('matches.noCandidatesForTrack')}</p>
                  ) : (
                    <div className="divide-y divide-white/5">
                      {list.map((candidate) => (
                        <div
                          key={candidate.id}
                          className="flex flex-wrap items-center gap-3 py-2"
                        >
                          <Badge className="bg-white/5 text-neutral-300 ring-white/10">{candidate.source}</Badge>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm text-neutral-100" dir="auto">
                              {candidate.title}
                            </p>
                            <p className="truncate text-[11px] text-neutral-500" dir="auto">
                              {candidate.artist || t('common.unknownArtist')} · {formatDuration(candidate.durationMs)}
                            </p>
                          </div>
                          <Badge className={qualityClass(candidate.quality)}>
                            {qualityLabel(candidate.quality, t('common.unknown'))}
                          </Badge>
                          <span className="w-14 text-end text-xs text-neutral-400">
                            {candidate.matchScore !== undefined
                              ? `${Math.round(candidate.matchScore * 100)}%`
                              : '—'}
                          </span>
                          <Badge
                            className={
                              candidate.status === 'chosen'
                                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                                : 'bg-neutral-500/15 text-neutral-400 ring-neutral-500/20'
                            }
                          >
                            {t('status.' + (candidate.matchKind ?? 'candidate'))}
                          </Badge>
                          {candidate.pageUrl ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => window.open(candidate.pageUrl, '_blank')}
                            >
                              {t('common.open')}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant={candidate.status === 'chosen' ? 'secondary' : 'primary'}
                            disabled={candidate.status === 'chosen'}
                            onClick={() => void chooseCandidate(track.id, candidate.id)}
                          >
                            {candidate.status === 'chosen' ? t('matches.chosen') : t('matches.useThis')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )
                ) : null}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
