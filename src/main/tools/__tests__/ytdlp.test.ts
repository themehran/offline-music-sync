import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { YtDlpClient } from '../ytdlp'

const tempRoots: string[] = []
const canSpawnShellScripts = process.platform !== 'win32'

function writeScript(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'oms-ytdlp-'))
  tempRoots.push(dir)
  const path = join(dir, name)
  writeFileSync(path, body, 'utf8')
  chmodSync(path, 0o755)
  return path
}

function fakeYtDlp(): string {
  return writeScript(
    'yt-dlp',
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "2026.11.23"
  exit 0
fi
for arg in "$@"; do
  if [ "$arg" = "--dump-single-json" ]; then
    cat <<'JSON'
{"_type":"playlist","entries":[{"id":"abc","title":"Taylor Swift - Opalite (Official Audio)","uploader":"Taylor Swift - Topic","duration":200,"webpage_url":"https://www.youtube.com/watch?v=abc","thumbnails":[{"url":"https://i.ytimg.com/abc.jpg"}]}]}
JSON
    exit 0
  fi
done
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-o" ]; then out="$2"; fi
  shift
done
out=$(echo "$out" | sed 's/%(ext)s/m4a/')
mkdir -p "$(dirname "$out")"
echo "fake audio" > "$out"
echo "[download] 100% of 1.00MiB"
exit 0
`
  )
}

afterEach(() => {
  delete process.env.OMS_YTDLP_PATH
})

describe('YtDlpClient', () => {
  it('reports missing tool without spawning', async () => {
    const client = new YtDlpClient('/nonexistent/yt-dlp', true)
    const status = await client.status()
    expect(status.ok).toBe(false)
    expect(status.installHint).toBeTruthy()
    expect(await client.search('anything')).toEqual([])
  })

  it.skipIf(!canSpawnShellScripts)('parses search JSON and resolves metadata', async () => {
    const client = new YtDlpClient(fakeYtDlp())
    const status = await client.status()
    expect(status.ok).toBe(true)
    expect(status.version).toBe('2026.11.23')

    const entries = await client.search('Taylor Swift Opalite', 1)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'abc',
      title: 'Taylor Swift - Opalite (Official Audio)',
      uploader: 'Taylor Swift - Topic',
      duration: 200,
      webpage_url: 'https://www.youtube.com/watch?v=abc'
    })

    const info = await client.info('https://www.youtube.com/watch?v=abc')
    expect(info?.id).toBe('abc')
  })

  it.skipIf(!canSpawnShellScripts)('downloads into the requested output base', async () => {
    const client = new YtDlpClient(fakeYtDlp())
    const dir = mkdtempSync(join(tmpdir(), 'oms-ytdlp-out-'))
    tempRoots.push(dir)
    const base = join(dir, 'oms-test')
    const file = await client.download('https://www.youtube.com/watch?v=abc', base)
    expect(file).toBe(`${base}.m4a`)
  })

  it.skipIf(!canSpawnShellScripts)('cancels a running process group', async () => {
    const script = writeScript(
      'yt-dlp',
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "2026.11.23"; exit 0; fi
sleep 30
`
    )
    const client = new YtDlpClient(script)
    const controller = new AbortController()
    const pending = client.search('anything', 1, controller.signal)
    setTimeout(() => controller.abort(), 100)
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
  })
})