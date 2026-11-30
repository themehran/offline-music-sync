import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { useApp, type Tab } from './store'
import { MainScreen } from './components/MainScreen'
import { MatchesScreen } from './components/MatchesScreen'
import { DownloadsScreen } from './components/DownloadsScreen'
import { SettingsScreen } from './components/SettingsScreen'
import { LogsScreen } from './components/LogsScreen'
import { cn } from './lib/format'

export default function App(): ReactNode {
  const { init, initialized, tab, setTab, sources, notices, dismissNotice, downloads, appInfo, t, language } = useApp()

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr'
  }, [language])

  const NAV = [
    { id: 'main' as Tab, label: t('nav.tracks'), hint: t('nav.tracksHint') },
    { id: 'matches' as Tab, label: t('nav.matches'), hint: t('nav.matchesHint') },
    { id: 'downloads' as Tab, label: t('nav.downloads'), hint: t('nav.downloadsHint') },
    { id: 'settings' as Tab, label: t('nav.settings'), hint: t('nav.settingsHint') },
    { id: 'logs' as Tab, label: t('nav.logs'), hint: t('nav.logsHint') }
  ]

  const activeDownloads = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued' || d.status === 'verifying'
  ).length
  const enabledSources = sources.filter((s) => s.enabled).length

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0b0d12]">
      <aside className="flex w-60 shrink-0 flex-col border-e border-white/5 bg-black/20 px-3 py-4">
        <div className="flex items-center gap-2 px-2 pb-4">
            <svg viewBox="0 0 1024 1024" className="h-7 w-7 shrink-0" aria-hidden="true">
              <rect width="1024" height="1024" rx="224" fill="#0B0D12" />
              <defs>
                <linearGradient id="oms-accent" x1="220" y1="140" x2="820" y2="880" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="#6D5CFF" />
                  <stop offset="1" stopColor="#22D3EE" />
                </linearGradient>
              </defs>
              <circle cx="512" cy="500" r="250" fill="none" stroke="url(#oms-accent)" strokeWidth="104" />
              <path d="M300 500h56l34-96 46 190 44-132 32 76h212" fill="none" stroke="#F8FAFC" strokeWidth="46" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M700 664v144m0 0-64-64m64 64 64-64" fill="none" stroke="url(#oms-accent)" strokeWidth="56" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-neutral-100">Offline Music Sync</h1>
              <p className="mt-0.5 text-[11px] text-neutral-500">
                {initialized ? t('app.sourcesEnabled', { count: enabledSources }) : t('app.starting')}
              </p>
            </div>
          </div>
        <nav className="space-y-1">
          {NAV.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setTab(item.id)
                if (item.id === 'logs') void useApp.getState().loadLogs()
              }}
              className={cn(
                'flex w-full items-center justify-between rounded-lg px-3 py-2 text-start transition',
                tab === item.id ? 'bg-white/8 text-neutral-100' : 'text-neutral-400 hover:bg-white/5'
              )}
            >
              <span>
                <span className="block text-sm">{item.label}</span>
                <span className="block text-[10px] text-neutral-500">{item.hint}</span>
              </span>
              {item.id === 'downloads' && activeDownloads > 0 ? (
                <span className="rounded-full bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {activeDownloads}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
        <div className="mt-auto px-2 pt-4 text-[10px] leading-relaxed text-neutral-600">
          <p>{t('app.personalUse')}</p>
          <p className="mt-1">
            {t('app.personalNote')}
          </p>
          {appInfo ? <p className="mt-2">v{appInfo.version}</p> : null}
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto max-w-6xl animate-in">
          {tab === 'main' ? <MainScreen /> : null}
          {tab === 'matches' ? <MatchesScreen /> : null}
          {tab === 'downloads' ? <DownloadsScreen /> : null}
          {tab === 'settings' ? <SettingsScreen /> : null}
          {tab === 'logs' ? <LogsScreen /> : null}
        </div>
      </main>

      <div className="pointer-events-none fixed bottom-4 end-4 z-50 flex w-80 flex-col gap-2">
        {notices.map((notice) => (
          <button
            key={notice.id}
            onClick={() => dismissNotice(notice.id)}
            className={cn(
              'pointer-events-auto rounded-lg border px-3 py-2 text-start text-xs shadow-lg backdrop-blur transition',
              notice.level === 'error'
                ? 'border-rose-500/30 bg-rose-950/80 text-rose-100'
                : notice.level === 'warn'
                  ? 'border-amber-500/30 bg-amber-950/70 text-amber-100'
                  : 'border-white/10 bg-neutral-900/90 text-neutral-100'
            )}
          >
            {notice.message}
          </button>
        ))}
      </div>
    </div>
  )
}
