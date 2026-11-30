import type { ReactNode } from 'react'
import { useApp } from '../store'
import { Badge, Button, Card, EmptyState, ProgressBar } from './ui'
import { formatBytes, formatEta, formatSpeed, statusClass } from '../lib/format'

export function DownloadsScreen(): ReactNode {
  const { downloads, downloadProgress, downloadAction, openDownloadFolder, refreshDownloads, t } = useApp()

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{t('downloads.title')}</h1>
          <p className="text-xs text-neutral-500">
            {t('downloads.subtitle')}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void refreshDownloads()}>
          {t('common.refresh')}
        </Button>
      </div>

      {downloads.length === 0 ? (
        <EmptyState
          title={t('downloads.emptyTitle')}
          hint={t('downloads.emptyHint')}
        />
      ) : (
        <div className="space-y-2">
          {downloads.map((job) => {
            const progress = downloadProgress[job.id]
            const done = progress?.bytesDone ?? job.bytesDone ?? 0
            const total = progress?.bytesTotal ?? job.bytesTotal ?? 0
            const status = progress?.status ?? job.status
            const name = job.destPath ? job.destPath.split('/').pop() : job.trackId.slice(0, 8)
            return (
              <Card key={job.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-neutral-100" dir="auto">
                      {name}
                    </p>
                    <p className="truncate text-[11px] text-neutral-500">
                      {formatBytes(done)} / {formatBytes(total)}
                      {progress ? ` · ${formatSpeed(progress.speed)} · ${t('downloads.eta', { time: formatEta(progress.eta) })}` : ''}
                      {job.strategy === 'external' && job.externalTool ? ` · ${t('downloads.via', { tool: job.externalTool })}` : ''}
                      {job.error ? ` · ${job.error}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={statusClass(status)}>{t('status.' + status)}</Badge>
                    {status === 'downloading' ? (
                      <Button size="sm" variant="ghost" onClick={() => void downloadAction('pause', job.id)}>
                        {t('downloads.pause')}
                      </Button>
                    ) : null}
                    {status === 'paused' || status === 'queued' ? (
                      <Button size="sm" variant="ghost" onClick={() => void downloadAction('resume', job.id)}>
                        {t('downloads.resume')}
                      </Button>
                    ) : null}
                    {status === 'failed' || status === 'cancelled' ? (
                      <Button size="sm" onClick={() => void downloadAction('retry', job.id)}>
                        {t('downloads.retry')}
                      </Button>
                    ) : null}
                    {status === 'completed' && job.destPath ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void openDownloadFolder(job.destPath!.split('/').slice(0, -1).join('/'))}
                      >
                        {t('main.openFolder')}
                      </Button>
                    ) : null}
                    {status !== 'completed' && status !== 'cancelled' ? (
                      <Button size="sm" variant="danger" onClick={() => void downloadAction('cancel', job.id)}>
                        {t('downloads.cancel')}
                      </Button>
                    ) : null}
                  </div>
                </div>
                {status === 'downloading' || status === 'paused' ? (
                  <ProgressBar value={done} max={total || done || 1} />
                ) : null}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
