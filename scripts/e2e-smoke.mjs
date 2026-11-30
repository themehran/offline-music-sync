import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()

if (!existsSync(join(root, 'out', 'main', 'index.js'))) {
  console.error('Build output missing. Run `npm run build` before `npm run test:e2e`.')
  process.exit(1)
}

const preloadPath = join(root, 'out', 'preload', 'index.cjs')
if (!existsSync(preloadPath)) {
  console.error('Preload build missing. Run `npm run build` before `npm run test:e2e`.')
  process.exit(1)
}
const preloadCode = readFileSync(preloadPath, 'utf8')
const requires = [...preloadCode.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
const blockedRequires = requires.filter((id) => id !== 'electron')
if (blockedRequires.length > 0) {
  console.error(
    `Preload guard failed: out/preload/index.cjs requires ${blockedRequires.join(', ')}. ` +
      'A sandboxed preload may only require("electron").'
  )
  process.exit(1)
}

const electronPath = require('electron')
const env = { ...process.env, OMS_SMOKE: '1' }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, ['.'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
let stdout = ''
let stderr = ''
const timer = setTimeout(() => {
  console.error('Electron smoke test timed out after 60s')
  console.error(stderr.slice(-4000))
  child.kill('SIGKILL')
  process.exit(1)
}, 60000)

child.stdout.on('data', (data) => {
  stdout += data.toString()
})
child.stderr.on('data', (data) => {
  stderr += data.toString()
})

child.on('exit', (code) => {
  clearTimeout(timer)
  if (stdout.includes('OMS_SMOKE_OK')) {
    console.log('Electron smoke test passed (window loaded)')
    process.exit(0)
  }
  console.error(`Electron exited with code ${code} before reporting readiness`)
  console.error(stdout.slice(-2000))
  console.error(stderr.slice(-4000))
  process.exit(1)
})
