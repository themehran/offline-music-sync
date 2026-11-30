#!/usr/bin/env node
/* global fetch, Buffer */
// Downloads pinned third-party tool binaries into resources/bin/<platform>/.
// Binaries are not committed; run `npm run tools:fetch` before packaging.
// yt-dlp is Unlicense, Deno is MIT, uv is MIT/Apache-2.0.
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const YTDLP_VERSION = '2026.11.23'
const DENO_VERSION = 'v2.9.8'
const UV_VERSION = '0.13.10'

const platformArg = process.argv.find((arg) => arg.startsWith('--platform='))?.split('=')[1]
const platform = platformArg ?? (process.platform === 'darwin' ? 'macos' : process.platform)
const arch = process.arch

const YTDLP = {
  macos: { asset: 'yt-dlp_macos', sha: '57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb' },
  linux: {
    x64: { asset: 'yt-dlp_linux', sha: '249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d' },
    arm64: {
      asset: 'yt-dlp_linux_aarch64',
      sha: 'fb847a2e4a9ddc8cf5fcfb4bb7f42ba8969ecf72068def0278074f9d300bd13c'
    }
  },
  win32: {
    x64: { asset: 'yt-dlp.exe', sha: '622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c' },
    arm64: { asset: 'yt-dlp_arm64.exe', sha: '9bb324203d02970b70dab6c9f6a48bd5ff185db7859d562cdacd1dc655ccb72a' }
  }
}

const DENO = {
  macos: {
    x64: {
      asset: 'deno-x86_64-apple-darwin.zip',
      sha: '4b2f5edd2639b7470f034238b321d7002d8dfb4726d8558f52c17afac370eb2c'
    },
    arm64: {
      asset: 'deno-aarch64-apple-darwin.zip',
      sha: '9f0bf660393da2eaff044cdc7444cb08c73f235849b61d224d825a194ce7c98e'
    }
  },
  linux: {
    x64: {
      asset: 'deno-x86_64-unknown-linux-gnu.zip',
      sha: 'e890975bc2549807bbcc0b584ffafda72cc7c93349dd99c80483dd784f6c4609'
    },
    arm64: {
      asset: 'deno-aarch64-unknown-linux-gnu.zip',
      sha: 'd49596c20b9788cf8f5d8ddf644103d4bde56ed239753f0bdb92ba9361d51905'
    }
  },
  win32: {
    x64: {
      asset: 'deno-x86_64-pc-windows-msvc.zip',
      sha: 'cba84b26e0df5ae7f74fc66b86a95b866872a86292ebd84fa1e959927edd93bf'
    },
    arm64: {
      asset: 'deno-aarch64-pc-windows-msvc.zip',
      sha: 'b413b92b735b50c198e8fe3b85af1aa50e29d5f72e229aab701d132286e14cef'
    }
  }
}

const UV = {
  macos: {
    x64: {
      asset: 'uv-x86_64-apple-darwin.tar.gz',
      sha: '153e03197588204c04fc4c81cc4bafbfa4280222a385e4ee36a87aeec0ae63b4'
    },
    arm64: {
      asset: 'uv-aarch64-apple-darwin.tar.gz',
      sha: 'e419bf07533bdbf48795fc793601c834dd79db57a8c49ce8e25cfe3a8639958d'
    }
  },
  linux: {
    x64: {
      asset: 'uv-x86_64-unknown-linux-gnu.tar.gz',
      sha: 'bf65ac1a0af10f92c522d91ac096c7c0a39657647b155577e7836c2cbbb4526c'
    },
    arm64: {
      asset: 'uv-aarch64-unknown-linux-gnu.tar.gz',
      sha: '14590f644805a6234ffe071154340669e38137f38e60aa9629690119704107d2'
    }
  },
  win32: {
    x64: {
      asset: 'uv-x86_64-pc-windows-msvc.zip',
      sha: '297b3881fe1adfb922becc2c1613202abb41dc83ea5ff43d472aa087ca1f8683'
    },
    arm64: {
      asset: 'uv-aarch64-pc-windows-msvc.zip',
      sha: 'f223bcd3fa010174ffeeb885cc1d5334bb81388640c65baa5b8b42b47017337e'
    }
  }
}

function binaryNames() {
  const exe = platform === 'win32' ? '.exe' : ''
  return { ytdlp: `yt-dlp${exe}`, deno: `deno${exe}`, uv: `uv${exe}` }
}

function pick(map) {
  const direct = map[platform]
  const byArch = direct && direct[arch] ? direct[arch] : direct
  if (!byArch || !byArch.asset) {
    throw new Error(`No pinned tool asset for platform=${platform} arch=${arch}`)
  }
  return byArch
}

const outDir = join(process.cwd(), 'resources', 'bin', platform === 'win32' ? 'windows' : platform)
mkdirSync(outDir, { recursive: true })

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

async function download(url, dest) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  writeFileSync(`${dest}.part`, bytes)
  renameSync(`${dest}.part`, dest)
}

function verify(path, expected) {
  const actual = sha256(path)
  if (actual !== expected.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${path}\n  expected ${expected}\n  actual   ${actual}`)
  }
}

function extract(archive, outDirPath) {
  if (archive.endsWith('.zip')) {
    if (platform === 'win32') {
      // bsdtar (bundled with Windows) reads zip archives; PowerShell Expand-Archive
      // is not reliably available on CI runners.
      execFileSync('tar', ['-xf', archive, '-C', outDirPath])
    } else {
      execFileSync('unzip', ['-o', '-q', archive, '-d', outDirPath])
    }
    return
  }
  execFileSync('tar', ['-xzf', archive, '-C', outDirPath])
}

function markExecutable(path) {
  if (platform !== 'win32') chmodSync(path, 0o755)
}

console.log(`fetch-tools: platform=${platform} arch=${arch}`)
console.log(`  yt-dlp ${YTDLP_VERSION}  deno ${DENO_VERSION}  uv ${UV_VERSION}`)

const names = binaryNames()

const ytdlp = pick(YTDLP)
await download(`https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${ytdlp.asset}`, join(outDir, names.ytdlp))
verify(join(outDir, names.ytdlp), ytdlp.sha)
markExecutable(join(outDir, names.ytdlp))

const deno = pick(DENO)
const denoArchive = join(outDir, `.download-${deno.asset}`)
await download(`https://github.com/denoland/deno/releases/download/${DENO_VERSION}/${deno.asset}`, denoArchive)
verify(denoArchive, deno.sha)
const denoTemp = join(outDir, '.deno-extract')
rmSync(denoTemp, { recursive: true, force: true })
mkdirSync(denoTemp, { recursive: true })
extract(denoArchive, denoTemp)
const denoBinary = join(denoTemp, names.deno)
if (!existsSync(denoBinary)) throw new Error(`deno binary missing after extraction: ${denoBinary}`)
renameSync(denoBinary, join(outDir, names.deno))
rmSync(denoTemp, { recursive: true, force: true })
rmSync(denoArchive, { force: true })
markExecutable(join(outDir, names.deno))

const uv = pick(UV)
const uvArchive = join(outDir, `.download-${uv.asset}`)
await download(`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv.asset}`, uvArchive)
verify(uvArchive, uv.sha)
const uvTemp = join(outDir, '.uv-extract')
rmSync(uvTemp, { recursive: true, force: true })
mkdirSync(uvTemp, { recursive: true })
extract(uvArchive, uvTemp)
const uvBinary = findFile(uvTemp, names.uv)
if (!uvBinary) throw new Error('uv binary missing after extraction')
renameSync(uvBinary, join(outDir, names.uv))
rmSync(uvTemp, { recursive: true, force: true })
rmSync(uvArchive, { force: true })
markExecutable(join(outDir, names.uv))

console.log(`fetch-tools: installed into ${outDir}`)

function findFile(dir, name) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (entry === name) return path
    try {
      if (statSync(path).isDirectory()) {
        const nested = findFile(path, name)
        if (nested) return nested
      }
    } catch {
      // ignore unreadable entries
    }
  }
  return null
}