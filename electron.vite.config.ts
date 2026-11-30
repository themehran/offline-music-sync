import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

// The preload runs with sandbox: true, so it may only require("electron").
// Anything else (e.g. zod leaking in through @shared/ipc) crashes the preload
// before contextBridge runs and leaves window.api undefined.
function preloadGuard(): Plugin {
  return {
    name: 'oms-preload-guard',
    closeBundle() {
      const target = resolve('out/preload/index.cjs')
      if (!existsSync(target)) return
      const code = readFileSync(target, 'utf8')
      const required = [...code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
      const blocked = required.filter((id) => id !== 'electron')
      if (blocked.length > 0) {
        throw new Error(
          `Preload build guard failed: out/preload/index.cjs requires ${blocked.join(', ')}. ` +
            'The sandboxed preload may only require("electron"); import channel constants from @shared/channels.'
        )
      }
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@main': resolve('src/main')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), preloadGuard()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs'
        }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})