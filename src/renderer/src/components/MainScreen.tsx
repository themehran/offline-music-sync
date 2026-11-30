import { useState } from 'react'
import type { ReactNode } from 'react'
import { useApp } from '../store'
import { Badge, Button, Card, EmptyState, Input } from './ui'
import { cn, formatDuration, statusClass } from '../lib/format'

export function MainScreen(): ReactNode {
  const {
    activePlaylist,
    tracks,
    selected,
    playlists,
    busy,
    resolveUrl,
    selectPlaylist,
    runSearch,
    enqueue,
    enqueueDirect,
    settings,
    exportMissing,
    openDownloadFolder,
    toggleSelect,
    selectAll,
    setTab,
    loadCandidates,
    candidates,
    t
  } = useApp()
  const [url, setUrl] = useState('')

  const selectedIds = selected.length > 0 ? selected : []
  const allIds = tracks.map((tr) => tr.id)
  const matched = tracks.filter((tr) => tr.status === 'matched' || tr.status === 'downloaded')
  const ambiguous = tracks.filter((tr) => tr.status === 'ambiguous')

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void resolveUrl(url)
            }}
            placeholder={t('main.urlPlaceholder')}
            spellCheck={false}
          />
          <Button variant="primary" disabled={busy || !url.trim()} onClick={() => void resolveUrl(url)}>
            {busy ? t('main.resolving') : t('main.resolve')}
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-neutral-500">
          {t('main.metadataNote')}
        </p>
        {playlists.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-neutral-500">{t('main.library')}</span>
            {playlists.slice(0, 6).map((p) => (
              <button
                key={p.id}
                onClick={() => void selectPlaylist(p.id)}
                className={cn(
                  'max-w-[260px] truncate rounded-full px-3 py-1 text-xs ring-1 ring-inset transition',
                  activePlaylist?.id === p.id
                    ? 'bg-indigo-500/15 text-indigo-200 ring-indigo-400/30'
                    : 'bg-white/5 text-neutral-300 ring-white/10 hover:bg-white/10'
                )}
                title={p.title}
                dir="auto"
              >
                {p.title}
              </button>
            ))}
          </div>
        ) : null}
      </Card>

      {!activePlaylist ? (
        <EmptyState
          title={t('main.emptyTitle')}
          hint={t('main.emptyHint')}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold text-neutral-100" dir="auto">
                {activePlaylist.title}
              </h1>
              <p className="mt-0.5 text-xs text-neutral-500">
                {activePlaylist.source.replace('_', ' ')} · {t('main.trackCount', { count: tracks.length })}
                {activePlaylist.owner ? ` · ${activePlaylist.owner}` : ''} ·{' '}
                {t('main.matchedCount', { count: matched.length })} ·{' '}
                {t('main.reviewCount', { count: ambiguous.length })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={allIds.length === 0}
                onClick={() => void runSearch(selectedIds.length > 0 ? selectedIds : allIds)}
              >
                {selectedIds.length > 0
                  ? t('main.searchSelected', { count: selectedIds.length })
                  : t('main.searchAll')}
              </Button>
              <Button
                size="sm"
                disabled={matched.length === 0}
                onClick={() => void enqueue(matched.map((tr) => tr.id))}
              >
                {t('main.downloadMatched', { count: matched.length })}
              </Button>
              {settings?.directDownloads.enabled ? (
                <Button
                  size="sm"
                  variant="danger"
                  title={t('main.directTitleHint')}
                  disabled={allIds.length === 0}
                  onClick={() => void enqueueDirect(selectedIds.length > 0 ? selectedIds : allIds)}
                >
                  {t('main.directDownload')}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => void exportMissing()}>
                {t('main.exportMissing')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void openDownloadFolder()}>
                {t('main.openFolder')}
              </Button>
            </div>
          </div>

          <Card className="p-0">
            <div className="max-h-[calc(100vh-300px)] overflow-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-neutral-900/95 backdrop-blur">
                  <tr className="text-start text-[11px] uppercase tracking-wide text-neutral-500">
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={selected.length === allIds.length && allIds.length > 0}
                        onChange={() => selectAll(allIds)}
                        className="accent-indigo-500"
                      />
                    </th>
                    <th className="w-10 px-2 py-2">#</th>
                    <th className="px-3 py-2">{t('main.colTitle')}</th>
                    <th className="px-3 py-2">{t('main.colArtist')}</th>
                    <th className="w-20 px-3 py-2">{t('main.colTime')}</th>
                    <th className="w-28 px-3 py-2">{t('main.colStatus')}</th>
                    <th className="w-24 px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((track) => {
                    const hasCandidates = (candidates[track.id]?.length ?? 0) > 0
                    return (
                      <tr key={track.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selected.includes(track.id)}
                            onChange={() => toggleSelect(track.id)}
                            className="accent-indigo-500"
                          />
                        </td>
                        <td className="px-2 py-2 text-xs text-neutral-500">{track.position + 1}</td>
                        <td className="max-w-[320px] px-3 py-2">
                          <span className="block truncate text-neutral-100" dir="auto">
                            {track.title}
                          </span>
                        </td>
                        <td className="max-w-[220px] px-3 py-2">
                          <span className="block truncate text-neutral-400" dir="auto">
                            {track.artist}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs text-neutral-500">
                          {formatDuration(track.durationMs)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge className={statusClass(track.status)}>{t('status.' + track.status)}</Badge>
                        </td>
                        <td className="px-3 py-2 text-end">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setTab('matches')
                              if (!hasCandidates) void loadCandidates(track.id)
                            }}
                          >
                            {t('main.matchesButton')}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
