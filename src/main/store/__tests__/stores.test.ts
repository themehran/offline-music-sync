import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../db/database'
import { LibraryStore } from '../../db/library-store'
import { defaultSettings, SettingsStore } from '../settings'
import { SecretStore, type SecretCipher } from '../secrets'

describe('SettingsStore', () => {
  it('returns defaults when nothing is stored', () => {
    const store = new LibraryStore(openDatabase(':memory:'))
    const settings = new SettingsStore(store, defaultSettings(['a', 'b']))
    const current = settings.get()
    expect(current.language).toBe('fa')
    expect(current.enabledSources).toEqual(['a', 'b'])
    expect(current.qualityPreference).toBe('best')
    expect(current.concurrency.global).toBe(3)
    store.close()
  })

  it('patches and persists settings', () => {
    const store = new LibraryStore(openDatabase(':memory:'))
    const settings = new SettingsStore(store, defaultSettings(['a']))
    settings.patch({ qualityPreference: 'flac', allowDownconvert: true })
    settings.patch({ concurrency: { global: 5, perHost: 2 } })
    settings.patch({ language: 'en' })
    const current = settings.get()
    expect(current.language).toBe('en')
    expect(current.qualityPreference).toBe('flac')
    expect(current.allowDownconvert).toBe(true)
    expect(current.concurrency).toEqual({ global: 5, perHost: 2 })
    store.close()
  })

  it('clamps concurrency into safe bounds', () => {
    const store = new LibraryStore(openDatabase(':memory:'))
    store.setSetting('concurrency', { global: 999, perHost: 0 })
    const settings = new SettingsStore(store, defaultSettings(['a']))
    const current = settings.get()
    expect(current.concurrency.global).toBe(10)
    expect(current.concurrency.perHost).toBe(1)
    store.close()
  })
})

describe('SecretStore', () => {
  const cipher: SecretCipher = {
    available: () => true,
    encrypt: (plain) => Buffer.from(plain, 'utf8').toString('base64'),
    decrypt: (value) => Buffer.from(value, 'base64').toString('utf8')
  }

  it('persists encrypted secrets across instances', () => {
    const path = join(tmpdir(), `oms-secret-${Date.now()}-${Math.random().toString(36).slice(2)}.enc`)
    const store = new SecretStore(path, cipher)
    expect(store.set('spotify_refresh_token', 'refresh-123')).toEqual({ ok: true, encrypted: true })
    const reloaded = new SecretStore(path, cipher)
    expect(reloaded.get('spotify_refresh_token')).toBe('refresh-123')
    expect(reloaded.has('spotify_refresh_token')).toBe(true)
    reloaded.clear('spotify_refresh_token')
    expect(reloaded.has('spotify_refresh_token')).toBe(false)
  })

  it('falls back to memory when encryption is unavailable', () => {
    const path = join(tmpdir(), `oms-secret-nocrypt-${Date.now()}.enc`)
    const store = new SecretStore(path, { ...cipher, available: () => false })
    expect(store.set('k', 'v')).toEqual({ ok: true, encrypted: false })
    expect(store.get('k')).toBe('v')
    const reloaded = new SecretStore(path, { ...cipher, available: () => false })
    expect(reloaded.has('k')).toBe(false)
  })
})
