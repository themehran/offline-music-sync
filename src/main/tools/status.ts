import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import type { AppSettings, ToolReport, ToolStatus } from '@shared/types'
import { AppError } from '@shared/types'
import { ffmpegPath } from '../download/ffmpeg'
import { logger } from '../logger'
import { platformBinDir, type YtDlpClient } from './ytdlp'

const execFileAsync = promisify(execFile)
const IS_WIN = process.platform === 'win32'
const EXE = IS_WIN ? '.exe' : ''
const PYTHON_TOOLS = { gamdl: '4.1.2', spotdl: '4.6.0' } as const

export interface ToolReportInput {
  ytdlp: YtDlpClient
  settings: AppSettings
  userDataPath: string
}

export function toolsVenvDir(userDataPath: string): string {
  return join(userDataPath, 'tools', 'venv')
}

export function venvBinDir(userDataPath: string): string {
  return IS_WIN ? join(toolsVenvDir(userDataPath), 'Scripts') : join(toolsVenvDir(userDataPath), 'bin')
}

export function venvPython(userDataPath: string): string {
  return IS_WIN
    ? join(venvBinDir(userDataPath), 'python.exe')
    : join(venvBinDir(userDataPath), 'python')
}

function findOnPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function resolveBundledTool(name: string): string | null {
  const platform = platformBinDir()
  const file = `${name}${EXE}`
  const candidates = [
    process.resourcesPath ? join(process.resourcesPath, 'bin', platform, file) : '',
    process.resourcesPath ? join(process.resourcesPath, 'bin', file) : '',
    join(process.cwd(), 'resources', 'bin', platform, file),
    join(process.cwd(), 'resources', 'bin', file)
  ].filter(Boolean)
  const found = candidates.find((candidate) => existsSync(candidate))
  return found ?? findOnPath(file)
}

async function versionOf(binary: string, args: string[], parse?: (out: string, err: string) => string | undefined): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(binary, args, { timeout: 15000 })
    if (parse) return parse(stdout, stderr) ?? null
    return stdout.trim().split('\n')[0] || null
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? ''
    if (parse) {
      const parsed = parse('', stderr)
      if (parsed) return parsed
    }
    return null
  }
}

function statusFor(binary: string | null, version: string | null, hint?: string): ToolStatus {
  if (!binary || !version) {
    return { path: binary, version: null, ok: false, installHint: hint }
  }
  return {
    path: binary,
    version,
    ok: true,
    source: binary.includes('resources') ? 'bundled' : binary.includes('tools') ? 'userData' : 'path'
  }
}

async function statusOf(
  binary: string | null,
  args: string[],
  hint: string,
  parse?: (out: string, err: string) => string | undefined
): Promise<ToolStatus> {
  if (!binary) return statusFor(null, null, hint)
  const version = await versionOf(binary, args, parse)
  return statusFor(binary, version, hint)
}

export async function buildToolReport(input: ToolReportInput): Promise<ToolReport> {
  const { ytdlp, settings, userDataPath } = input
  const bin = venvBinDir(userDataPath)

  const bundledDeno = resolveBundledTool('deno')
  const bundledUv = resolveBundledTool('uv')

  const userSpotdl = settings.tools.spotdlPath ?? join(bin, `spotdl${EXE}`)
  const userGamdl = settings.tools.gamdlPath ?? join(bin, `gamdl${EXE}`)
  const spotdlPath = existsSync(userSpotdl) ? userSpotdl : findOnPath(`spotdl${EXE}`)
  const gamdlPath = existsSync(userGamdl) ? userGamdl : findOnPath(`gamdl${EXE}`)

  const [ytDlp, deno, uv, spotdl, gamdl] = await Promise.all([
    ytdlp.status(),
    statusOf(bundledDeno, ['--version'], 'Run `npm run tools:fetch` to bundle Deno.'),
    statusOf(bundledUv, ['--version'], 'Run `npm run tools:fetch` to bundle uv.'),
    statusOf(
      spotdlPath,
      ['--version'],
      'Optional: use "Install optional tools" to create a private Python environment.'
    ),
    statusOf(
      gamdlPath,
      ['--version'],
      'Optional Apple direct tool; requires the user to accept the separate warning.'
    )
  ])

  const ffmpegBinary = ffmpegPath()
  const ffmpeg = statusOf(ffmpegBinary, ['-version'], 'ffmpeg is bundled with the app.', (out, err) => {
    const line = (out || err).split('\n')[0] ?? ''
    return /ffmpeg version\s+(\S+)/i.exec(line)?.[1]
  })

  return {
    ytDlp,
    deno,
    uv,
    ffmpeg: await ffmpeg,
    spotdl,
    gamdl,
    pythonToolsInstalled: settings.tools.pythonToolsInstalled || Boolean(spotdlPath || gamdlPath)
  }
}

export async function installPythonTools(input: {
  userDataPath: string
  tools: Array<'gamdl' | 'spotdl'>
}): Promise<void> {
  const uv = resolveBundledTool('uv')
  if (!uv) {
    throw new AppError('tool_missing', 'uv is not bundled. Run `npm run tools:fetch` before installing Python tools.')
  }
  const venv = toolsVenvDir(input.userDataPath)
  const python = venvPython(input.userDataPath)
  try {
    if (!existsSync(python)) {
      await execFileAsync(uv, ['venv', '--python', '3.12', venv], { timeout: 5 * 60 * 1000 })
    }
    const packages = input.tools.map((tool) => `${tool}==${PYTHON_TOOLS[tool]}`)
    await execFileAsync(
      uv,
      ['pip', 'install', '--python', python, ...packages],
      { timeout: 15 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 }
    )
    logger.info('Installed optional Python tools', { packages })
  } catch (err) {
    throw new AppError('tool_failed', 'Installing optional Python tools failed', String(err))
  }
}

export async function removePythonTools(userDataPath: string): Promise<void> {
  await rm(toolsVenvDir(userDataPath), { recursive: true, force: true })
  logger.info('Removed optional Python tools environment')
}