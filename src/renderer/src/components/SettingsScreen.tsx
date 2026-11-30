import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { IPC } from '@shared/ipc'
import type { AppSettings, ToolReport, ToolStatus } from '@shared/types'
import { useApp } from '../store'
import { Badge, Button, Card, Field, Input, SectionTitle, Select, Toggle } from './ui'
import { statusClass } from '../lib/format'
import type { Lang } from '../i18n'

function ToolRow({ name, tool }: { name: string; tool?: ToolStatus }): ReactNode {
  const { t } = useApp()
  if (!tool) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.03]">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm text-neutral-200">
          {name}
          <Badge
            className={
              tool.ok
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
            }
          >
            {tool.ok ? `v${tool.version}` : t('settings.missing')}
          </Badge>
        </p>
        <p className="truncate text-[11px] text-neutral-500">
          {tool.path ?? tool.installHint ?? t('settings.notFound')}
        </p>
      </div>
    </div>
  )
}

export function SettingsScreen(): ReactNode {
  const { settings, initError, init, sources, appInfo, saveSettings, toggleSource, checkHealth, pushNotice, t } = useApp()
  const [draft, setDraft] = useState<AppSettings | null>(settings)
  const [spotifyClientId, setSpotifyClientId] = useState(settings?.spotify.clientId ?? '')
  const [appleToken, setAppleToken] = useState('')
  const [appleUserToken, setAppleUserToken] = useState('')
  const [spotifyBusy, setSpotifyBusy] = useState(false)
  const [tools, setTools] = useState<ToolReport | null>(null)
  const [toolsBusy, setToolsBusy] = useState(false)
  const [directAccepted, setDirectAccepted] = useState(false)

  useEffect(() => {
    if (settings && !draft) {
      setDraft(settings)
      setSpotifyClientId(settings.spotify.clientId ?? '')
    }
  }, [settings, draft])

  useEffect(() => {
    let cancelled = false
    window.api
      .invoke(IPC.toolsStatus, {})
      .then((report) => {
        if (!cancelled) setTools(report)
      })
      .catch((err) => {
        if (!cancelled) pushNotice('error', t('settings.toolsRefreshError', { error: String(err) }))
      })
    return () => {
      cancelled = true
    }
  }, [pushNotice, t])

  if (!draft || !settings) {
    if (initError) {
      return (
        <Card className="space-y-3">
          <SectionTitle>{t('settings.settingsUnavailable')}</SectionTitle>
          <p className="text-sm text-rose-300">{t('settings.settingsLoadError', { error: initError })}</p>
          <p className="text-xs text-neutral-500">{t('settings.settingsLoadHint')}</p>
          <Button variant="primary" onClick={() => void init()}>
            {t('settings.retry')}
          </Button>
        </Card>
      )
    }
    return <Card>{t('settings.loadingSettings')}</Card>
  }

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]): void => {
    setDraft({ ...draft, [key]: value })
  }

  const chooseDir = async (): Promise<void> => {
    const result = await window.api.invoke(IPC.shellChooseDir, {})
    if (result.path) update('downloadDir', result.path)
  }

  const connectSpotify = async (): Promise<void> => {
    setSpotifyBusy(true)
    try {
      await saveSettings({ spotify: { clientId: spotifyClientId || undefined, connected: settings.spotify.connected } })
      const result = await window.api.invoke(IPC.spotifyConnect, {})
      if (result.ok) pushNotice('info', t('settings.spotifyConnected'))
      else pushNotice('error', result.error ?? t('settings.spotifyFailed'))
    } finally {
      setSpotifyBusy(false)
    }
  }

  const disconnectSpotify = async (): Promise<void> => {
    await window.api.invoke(IPC.spotifyDisconnect, {})
    pushNotice('info', t('settings.spotifyDisconnected'))
  }

  const saveAppleToken = async (): Promise<void> => {
    if (!appleToken.trim()) return
    await window.api.invoke(IPC.secretsSet, { key: 'apple_developer_token', value: appleToken.trim() })
    setAppleToken('')
    pushNotice('info', t('settings.appleDevStored'))
  }

  const clearAppleToken = async (): Promise<void> => {
    await window.api.invoke(IPC.secretsClear, { key: 'apple_developer_token' })
    pushNotice('info', t('settings.appleDevCleared'))
  }

  const saveAppleUserToken = async (): Promise<void> => {
    if (!appleUserToken.trim()) return
    await window.api.invoke(IPC.secretsSet, { key: 'apple_music_user_token', value: appleUserToken.trim() })
    setAppleUserToken('')
    pushNotice('info', t('settings.appleUserStored'))
  }

  const clearAppleUserToken = async (): Promise<void> => {
    await window.api.invoke(IPC.secretsClear, { key: 'apple_music_user_token' })
    pushNotice('info', t('settings.appleUserCleared'))
  }

  const refreshTools = async (): Promise<void> => {
    setToolsBusy(true)
    try {
      setTools(await window.api.invoke(IPC.toolsStatus, {}))
    } catch (err) {
      pushNotice('error', t('settings.toolsRefreshError', { error: String(err) }))
    } finally {
      setToolsBusy(false)
    }
  }

  const installTools = async (): Promise<void> => {
    setToolsBusy(true)
    try {
      setTools(await window.api.invoke(IPC.toolsInstall, { tools: ['gamdl', 'spotdl'] }))
      pushNotice('info', t('settings.toolsInstalled'))
    } catch (err) {
      pushNotice('error', t('settings.toolsInstallFailed', { error: String(err) }))
    } finally {
      setToolsBusy(false)
    }
  }

  const removeTools = async (): Promise<void> => {
    setToolsBusy(true)
    try {
      setTools(await window.api.invoke(IPC.toolsRemove, {}))
      pushNotice('info', t('settings.toolsRemoved'))
    } catch (err) {
      pushNotice('error', t('settings.toolsRemoveFailed', { error: String(err) }))
    } finally {
      setToolsBusy(false)
    }
  }

  const setDirectEnabled = async (enabled: boolean): Promise<void> => {
    if (enabled && !directAccepted) {
      pushNotice('warn', t('settings.directAckRequired'))
      return
    }
    const directDownloads = {
      ...draft.directDownloads,
      enabled,
      acceptedAt: enabled ? Date.now() : draft.directDownloads.acceptedAt,
      acceptedVersion: '1'
    }
    if (enabled) await window.api.invoke(IPC.directAccept, { acceptedVersion: '1' })
    await saveSettings({ directDownloads })
    setDraft({ ...draft, directDownloads })
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('settings.title')}</h1>
        <Button variant="primary" onClick={() => void saveSettings(draft)}>
          {t('settings.save')}
        </Button>
      </div>

      <Card className="space-y-3">
        <SectionTitle>{t('settings.language')}</SectionTitle>
        <Field label={t('settings.language')} hint={t('settings.languageHint')}>
          <Select
            value={draft.language}
            onChange={(e) => {
              const language = e.target.value as Lang
              update('language', language)
              void saveSettings({ language })
            }}
          >
            <option value="fa">فارسی</option>
            <option value="en">English</option>
          </Select>
        </Field>
      </Card>

      <Card className="space-y-4">
        <SectionTitle hint={t('settings.libraryHint')}>
          {t('settings.library')}
        </SectionTitle>
        <Field label={t('settings.downloadFolder')}>
          <div className="flex gap-2">
            <Input value={draft.downloadDir} onChange={(e) => update('downloadDir', e.target.value)} />
            <Button onClick={() => void chooseDir()}>{t('settings.choose')}</Button>
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('settings.quality')}>
            <Select
              value={draft.qualityPreference}
              onChange={(e) => update('qualityPreference', e.target.value as AppSettings['qualityPreference'])}
            >
              <option value="best">{t('settings.qualityBest')}</option>
              <option value="flac">{t('settings.qualityFlac')}</option>
              <option value="mp3_320">{t('settings.qualityMp3_320')}</option>
              <option value="m4a_256">{t('settings.qualityM4a_256')}</option>
              <option value="mp3_128">{t('settings.qualityMp3_128')}</option>
            </Select>
          </Field>
          <Field label={t('settings.filenameTemplate')} hint={t('settings.filenameHint')}>
            <Input value={draft.namingTemplate} onChange={(e) => update('namingTemplate', e.target.value)} />
          </Field>
          <Field label={t('settings.globalConcurrency')}>
            <Input
              type="number"
              min={1}
              max={10}
              value={draft.concurrency.global}
              onChange={(e) =>
                update('concurrency', { ...draft.concurrency, global: Number(e.target.value) || 1 })
              }
            />
          </Field>
          <Field label={t('settings.perHostConcurrency')}>
            <Input
              type="number"
              min={1}
              max={5}
              value={draft.concurrency.perHost}
              onChange={(e) =>
                update('concurrency', { ...draft.concurrency, perHost: Number(e.target.value) || 1 })
              }
            />
          </Field>
          <Field label={t('settings.requestDelay')}>
            <Input
              type="number"
              min={0}
              max={10000}
              value={draft.requestDelayMs}
              onChange={(e) => update('requestDelayMs', Number(e.target.value) || 0)}
            />
          </Field>
          <Field label={t('settings.proxyUrl')} hint={t('settings.proxyHint')}>
            <Input
              value={draft.proxyUrl ?? ''}
              placeholder="http://127.0.0.1:8080"
              onChange={(e) => update('proxyUrl', e.target.value)}
            />
          </Field>
        </div>
        <Toggle
          checked={draft.createAlbumFolders}
          onChange={(v) => update('createAlbumFolders', v)}
          label={t('settings.createAlbumFolders')}
        />
        <Toggle
          checked={draft.allowDownconvert}
          onChange={(v) => update('allowDownconvert', v)}
          label={t('settings.allowDownconvert')}
          hint={t('settings.allowDownconvertHint')}
        />
        <Toggle
          checked={draft.exportMissingCsv}
          onChange={(v) => update('exportMissingCsv', v)}
          label={t('settings.exportMissingCsv')}
        />
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <SectionTitle hint={t('settings.sourcesHint')}>
            {t('settings.sources')}
          </SectionTitle>
          <Button size="sm" variant="ghost" onClick={() => void checkHealth()}>
            {t('settings.checkAll')}
          </Button>
        </div>
        <div className="space-y-1">
          {sources.map((source) => (
            <div
              key={source.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-white/[0.03]"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm text-neutral-200">
                  {source.name}
                  <Badge className={source.tier === 'A' ? 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30' : 'bg-white/5 text-neutral-400 ring-white/10'}>
                    {source.tier}
                  </Badge>
                  {source.health ? (
                    <Badge className={statusClass(source.health.status === 'ok' ? 'matched' : source.health.status === 'degraded' ? 'ambiguous' : 'error')}>
                      {t('status.' + source.health.status)}
                    </Badge>
                  ) : null}
                </p>
                <p className="truncate text-[11px] text-neutral-500">
                  {source.capabilities.join(' · ')} · v{source.version}
                  {source.health?.message ? ` · ${source.health.message}` : ''}
                </p>
                {!source.enabled && source.disabledReason ? (
                  <p className="truncate text-[11px] text-amber-400/80">{source.disabledReason}</p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => void checkHealth(source.id)}>
                  {t('settings.check')}
                </Button>
                <Toggle
                  checked={source.enabled}
                  onChange={(v) => void toggleSource(source.id, v)}
                  label=""
                />
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <SectionTitle hint={t('settings.toolsHint')}>
            {t('settings.tools')}
          </SectionTitle>
          <Button size="sm" variant="ghost" disabled={toolsBusy} onClick={() => void refreshTools()}>
            {t('common.refresh')}
          </Button>
        </div>
        <ToolRow name="yt-dlp" tool={tools?.ytDlp} />
        <ToolRow name="Deno" tool={tools?.deno} />
        <ToolRow name="uv" tool={tools?.uv} />
        <ToolRow name="ffmpeg" tool={tools?.ffmpeg} />
        <ToolRow name={`spotdl${t('settings.optionalSuffix')}`} tool={tools?.spotdl} />
        <ToolRow name={`gamdl${t('settings.optionalSuffix')}`} tool={tools?.gamdl} />
        <Toggle
          checked={draft.tools.ytDlpEnabled}
          onChange={(v) => update('tools', { ...draft.tools, ytDlpEnabled: v })}
          label={t('settings.ytdlpSource')}
          hint={t('settings.ytdlpSourceHint')}
        />
        <Toggle
          checked={draft.tools.youtubeSearchEnabled}
          onChange={(v) => update('tools', { ...draft.tools, youtubeSearchEnabled: v })}
          label={t('settings.youtubeSearch')}
          hint={t('settings.youtubeSearchHint')}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={toolsBusy} onClick={() => void installTools()}>
            {toolsBusy ? t('settings.working') : t('settings.installOptional')}
          </Button>
          <Button size="sm" variant="ghost" disabled={toolsBusy} onClick={() => void removeTools()}>
            {t('settings.removeTools')}
          </Button>
        </div>
        <p className="text-[11px] text-neutral-500">{t('settings.optionalNote')}</p>
      </Card>

      <Card className="space-y-3">
        <SectionTitle hint={t('settings.directHint')}>
          {t('settings.directTitle')}
        </SectionTitle>
        <p className="text-xs text-neutral-400">{t('settings.directWarning')}</p>
        {draft.directDownloads.enabled ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('settings.directTool')}>
                <Select
                  value={draft.directDownloads.tool}
                  onChange={(e) =>
                    update('directDownloads', {
                      ...draft.directDownloads,
                      tool: e.target.value as AppSettings['directDownloads']['tool']
                    })
                  }
                >
                  <option value="auto">{t('settings.autoTool')}</option>
                  <option value="yt-dlp">yt-dlp</option>
                  <option value="spotdl">{`spotdl ${t('settings.ifInstalled')}`}</option>
                  <option value="gamdl">{`gamdl ${t('settings.ifInstalled')}`}</option>
                </Select>
              </Field>
              <Field label={t('settings.directFormat')}>
                <Select
                  value={draft.directDownloads.audioFormat}
                  onChange={(e) =>
                    update('directDownloads', {
                      ...draft.directDownloads,
                      audioFormat: e.target.value as AppSettings['directDownloads']['audioFormat']
                    })
                  }
                >
                  <option value="best">{t('settings.bestFormat')}</option>
                  <option value="m4a">M4A</option>
                  <option value="mp3">MP3</option>
                </Select>
              </Field>
              <Field label={t('settings.cookiesFile')} hint={t('settings.cookiesHint')}>
                <Input
                  value={draft.directDownloads.cookiesFile ?? ''}
                  placeholder="/Users/me/cookies.txt"
                  onChange={(e) =>
                    update('directDownloads', { ...draft.directDownloads, cookiesFile: e.target.value || undefined })
                  }
                />
              </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(['spotify', 'apple', 'youtube', 'soundcloud'] as const).map((source) => (
                <Toggle
                  key={source}
                  checked={draft.directDownloads.perSource[source]}
                  onChange={(v) =>
                    update('directDownloads', {
                      ...draft.directDownloads,
                      perSource: { ...draft.directDownloads.perSource, [source]: v }
                    })
                  }
                  label={t('settings.allowDirectSource', { source })}
                />
              ))}
            </div>
            <Button size="sm" variant="danger" onClick={() => void setDirectEnabled(false)}>
              {t('settings.disableDirect')}
            </Button>
          </>
        ) : (
          <>
            <label className="flex items-start gap-2 text-xs text-neutral-300">
              <input
                type="checkbox"
                checked={directAccepted}
                onChange={(e) => setDirectAccepted(e.target.checked)}
                className="mt-0.5 accent-indigo-500"
              />
              <span>{t('settings.directAck')}</span>
            </label>
            <Button
              size="sm"
              variant="danger"
              disabled={!directAccepted}
              onClick={() => void setDirectEnabled(true)}
            >
              {t('settings.enableDirect')}
            </Button>
          </>
        )}
      </Card>

      <Card className="space-y-4">
        <SectionTitle hint={t('settings.integrationsHint')}>
          {t('settings.integrations')}
        </SectionTitle>
        <Field
          label={t('settings.spotifyClientId')}
          hint={t('settings.spotifyHint')}
        >
          <div className="flex gap-2">
            <Input
              value={spotifyClientId}
              onChange={(e) => setSpotifyClientId(e.target.value)}
              placeholder={t('settings.spotifyPlaceholder')}
            />
            <Button variant="primary" disabled={spotifyBusy} onClick={() => void connectSpotify()}>
              {spotifyBusy ? t('settings.connecting') : t('common.connect')}
            </Button>
            <Button disabled={!settings.spotify.connected} onClick={() => void disconnectSpotify()}>
              {t('common.disconnect')}
            </Button>
          </div>
        </Field>
        <p className="text-xs text-neutral-500">
          {t('settings.spotifyStatus', {
            status: settings.spotify.connected ? t('settings.connected') : t('settings.notConnected')
          })}
        </p>
        <Field
          label={t('settings.appleDevToken')}
          hint={t('settings.appleDevHint')}
        >
          <div className="flex gap-2">
            <Input
              type="password"
              value={appleToken}
              onChange={(e) => setAppleToken(e.target.value)}
              placeholder={settings.appleMusic.developerTokenSet ? `•••••• ${t('settings.stored')}` : t('settings.pasteJwt')}
            />
            <Button onClick={() => void saveAppleToken()}>{t('common.save')}</Button>
            <Button variant="ghost" disabled={!settings.appleMusic.developerTokenSet} onClick={() => void clearAppleToken()}>
              {t('common.clear')}
            </Button>
          </div>
        </Field>
        <Field
          label={t('settings.appleUserToken')}
          hint={t('settings.appleUserHint')}
        >
          <div className="flex gap-2">
            <Input
              type="password"
              value={appleUserToken}
              onChange={(e) => setAppleUserToken(e.target.value)}
              placeholder={t('settings.pasteUserToken')}
            />
            <Button onClick={() => void saveAppleUserToken()}>{t('common.save')}</Button>
            <Button variant="ghost" onClick={() => void clearAppleUserToken()}>
              {t('common.clear')}
            </Button>
          </div>
        </Field>
      </Card>

      <Card className="space-y-2 text-xs text-neutral-400">
        <SectionTitle>{t('settings.about')}</SectionTitle>
        <p>{t('settings.version', { version: appInfo?.version ?? '' })}</p>
        <p>{t('settings.platform', { platform: appInfo?.platform ?? '' })}</p>
        <p>
          {t('settings.secretStorage', {
            status: appInfo?.safeStorageAvailable ? t('settings.secretEncrypted') : t('settings.secretMemory')
          })}
        </p>
        <p className="break-all">{t('settings.data', { path: appInfo?.userDataPath ?? '' })}</p>
        <p className="pt-2 text-neutral-500">{t('settings.personalNote')}</p>
      </Card>
    </div>
  )
}
