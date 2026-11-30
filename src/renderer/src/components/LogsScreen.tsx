import type { ReactNode } from 'react'
import { useApp } from '../store'
import { Button, Card } from './ui'

export function LogsScreen(): ReactNode {
  const { logs, logsError, loadLogs, t } = useApp()

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{t('logs.title')}</h1>
          <p className="text-xs text-neutral-500">{t('logs.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => void loadLogs()}>
            {t('common.refresh')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void navigator.clipboard?.writeText(logs.join('\n'))
            }}
          >
            {t('common.copy')}
          </Button>
        </div>
      </div>
      <Card className="p-0">
        <pre className="max-h-[calc(100vh-220px)] overflow-auto whitespace-pre-wrap p-3 text-[11px] leading-relaxed text-neutral-400">
          {logsError
            ? t('logs.unable', { error: logsError })
            : logs.length > 0
              ? logs.join('\n')
              : t('logs.empty')}
        </pre>
      </Card>
    </div>
  )
}
