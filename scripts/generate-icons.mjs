#!/usr/bin/env node
// Renders resources/icon.svg into PNG, macOS .icns, and Windows .ico.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import pngToIco from 'png-to-ico'

const root = process.cwd()
const svgPath = join(root, 'resources', 'icon.svg')
if (!existsSync(svgPath)) {
  console.error(`Missing ${svgPath}`)
  process.exit(1)
}

const svg = await import('node:fs').then((fs) => fs.readFileSync(svgPath))
const render = (size) =>
  new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()

const png1024 = render(1024)
writeFileSync(join(root, 'resources', 'icon.png'), png1024)
console.log('wrote resources/icon.png')

if (process.platform === 'darwin') {
  const iconset = join(root, 'resources', 'icon.iconset')
  rmSync(iconset, { recursive: true, force: true })
  mkdirSync(iconset, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    writeFileSync(join(iconset, `icon_${size}x${size}.png`), render(size))
    writeFileSync(join(iconset, `icon_${size}x${size}@2x.png`), render(size * 2))
  }
  try {
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(root, 'resources', 'icon.icns')])
    console.log('wrote resources/icon.icns')
  } finally {
    rmSync(iconset, { recursive: true, force: true })
  }
} else {
  console.log('skipped .icns (macOS iconutil is only available on macOS)')
}

const ico = await pngToIco([render(16), render(32), render(48), render(64), render(128), render(256)])
writeFileSync(join(root, 'resources', 'icon.ico'), ico)
console.log('wrote resources/icon.ico')

// Renderer favicon (copied by Vite from src/renderer/public).
const publicDir = join(root, 'src', 'renderer', 'public')
mkdirSync(publicDir, { recursive: true })
copyFileSync(svgPath, join(publicDir, 'icon.svg'))
writeFileSync(join(publicDir, 'icon.png'), render(256))
console.log('wrote src/renderer/public/icon.svg and icon.png')