#!/usr/bin/env node
// Fails packaging when the pinned tool binaries for the current platform are missing.
import { existsSync, accessSync, constants } from 'node:fs'
import { join } from 'node:path'

if (process.env.OMS_SKIP_TOOLS === '1') {
  console.log('tools:check skipped (OMS_SKIP_TOOLS=1)')
  process.exit(0)
}

const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux'
const exe = process.platform === 'win32' ? '.exe' : ''
const dir = join(process.cwd(), 'resources', 'bin', platform)
const required = ['yt-dlp', 'deno', 'uv'].map((name) => join(dir, `${name}${exe}`))
const missing = required.filter((path) => !existsSync(path))

if (missing.length > 0) {
  console.error('Missing bundled tools:')
  for (const path of missing) console.error(`  - ${path}`)
  console.error('\nRun `npm run tools:fetch` before packaging (or set OMS_SKIP_TOOLS=1).')
  process.exit(1)
}

for (const path of required) {
  try {
    accessSync(path, constants.X_OK)
  } catch {
    console.error(`Tool is not executable: ${path}`)
    process.exit(1)
  }
}

console.log(`tools:check ok (${platform})`)