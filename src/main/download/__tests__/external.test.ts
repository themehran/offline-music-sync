import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../../store/settings'
import { chooseExternalTool, ExternalDownloader } from '../external'

function settingsWith(spotdlPath?: string) {
  const settings = defaultSettings(['radiojavan'])
  settings.downloadDir = join(tmpdir(), 'oms-ext-test')
  settings.directDownloads = {
    ...settings.directDownloads,
    enabled: true,
    acceptedVersion: '1',
    tool: 'auto'
  }
  settings.tools = { ...settings.tools, spotdlPath }
  return settings
}

function fakeSpotdl(): string {
  const dir = mkdtempSync(join(tmpdir(), 'oms-spotdl-'))
  const path = join(dir, 'spotdl')
  writeFileSync(
    path,
    `#!/bin/sh
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--output" ]; then out="$2"; fi
  shift
done
mkdir -p "$(dirname "$out")"
echo "fake audio" > "$out.m4a"
echo "[download] 100% of 1.00MiB"
exit 0
`,
    'utf8'
  )
  chmodSync(path, 0o755)
  return path
}

describe('external direct downloads', () => {
  it('returns no tool when nothing is installed', () => {
    const settings = settingsWith()
    expect(chooseExternalTool(settings, 'spotify', join(tmpdir(), 'oms-empty-venv'))).toBeNull()
  })

  it('prefers spotdl for Spotify when configured', () => {
    const settings = settingsWith(fakeSpotdl())
    expect(chooseExternalTool(settings, 'spotify', join(tmpdir(), 'oms-empty-venv'))).toBe('spotdl')
  })

  it.skipIf(process.platform === 'win32')('spawns the tool with an argument array and finds the audio file', async () => {
    const spotdl = fakeSpotdl()
    const settings = settingsWith(spotdl)
    const downloader = new ExternalDownloader({
      getSettings: () => settings,
      userDataPath: join(tmpdir(), 'oms-unused-userdata')
    })
    const outputBase = join(mkdtempSync(join(tmpdir(), 'oms-ext-out-')), 'audio')
    const file = await downloader.download({
      url: 'https://open.spotify.com/track/abc',
      tool: 'spotdl',
      outputBase,
      signal: new AbortController().signal
    })
    expect(file).toBe(`${outputBase}.m4a`)
  })

  it('refuses direct downloads when the tool is missing', async () => {
    const settings = settingsWith()
    const downloader = new ExternalDownloader({
      getSettings: () => settings,
      userDataPath: join(tmpdir(), 'oms-empty-userdata')
    })
    await expect(
      downloader.download({
        url: 'https://open.spotify.com/track/abc',
        tool: 'spotdl',
        outputBase: join(tmpdir(), 'oms-missing-tool', 'audio'),
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'tool_missing' })
  })
})