const { existsSync, readdirSync, rmSync } = require('node:fs')
const { join } = require('node:path')

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName // darwin | win32 | linux
  const arch = context.arch === 3 ? 'arm64' : context.arch === 1 ? 'x64' : null
  if (!arch) return

  const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
  const binRoot = join(
    resourcesDir,
    'app.asar.unpacked',
    'node_modules',
    'ffprobe-static',
    'bin'
  )
  if (!existsSync(binRoot)) {
    console.log(`afterPack: ffprobe-static bin directory not found at ${binRoot}`)
    return
  }

  for (const entry of readdirSync(binRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== platform) {
      rmSync(join(binRoot, entry.name), { recursive: true, force: true })
    }
  }

  const platformDir = join(binRoot, platform)
  if (existsSync(platformDir)) {
    for (const entry of readdirSync(platformDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== arch) {
        rmSync(join(platformDir, entry.name), { recursive: true, force: true })
      }
    }
  }

  console.log(`afterPack: pruned ffprobe-static to ${platform}/${arch}`)
}
