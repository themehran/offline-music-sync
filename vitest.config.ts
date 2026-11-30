import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main')
    }
  },
  test: {
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 120000,
    globals: true,
    include: ['src/**/*.{test,spec}.ts', 'tests/**/*.{test,spec}.ts'],
    exclude: ['**/node_modules/**', '**/out/**'],
    coverage: {
      reporter: ['text', 'lcov'],
      include: ['src/main/**', 'src/shared/**'],
      exclude: ['src/main/index.ts']
    }
  }
})
