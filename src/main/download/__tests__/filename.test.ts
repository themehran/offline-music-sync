import { describe, expect, it } from 'vitest'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings, Track } from '@shared/types'
import { buildDestination, sanitizeSegment, withCollisionSuffix } from '../filename'

const settings: AppSettings = {
  language: 'fa',
  downloadDir: join(homedir(), 'Music', 'OfflineMusicSync'),
  qualityPreference: 'best',
  allowDownconvert: false,
  namingTemplate: '{artist} - {title}',
  createAlbumFolders: false,
  concurrency: { global: 3, perHost: 1 },
  sourceOrder: [],
  enabledSources: [],
  spotify: { connected: false },
  appleMusic: { developerTokenSet: false },
  requestDelayMs: 750,
  writeLyrics: false,
  exportMissingCsv: true,
  tools: {
    ytDlpEnabled: true,
    youtubeSearchEnabled: true,
    pythonToolsInstalled: false
  },
  directDownloads: {
    enabled: false,
    acceptedVersion: '1',
    tool: 'auto',
    audioFormat: 'best',
    perSource: { spotify: false, apple: false, youtube: true, soundcloud: true }
  }
}

const track: Track = {
  id: 't1',
  playlistId: 'p1',
  position: 0,
  title: 'Khoshhalam',
  artist: 'Macan Band',
  status: 'pending',
  createdAt: Date.now()
}

describe('filename sanitizer', () => {
  it('removes path separators and traversal', () => {
    const sanitized = sanitizeSegment('../../etc/passwd')
    expect(sanitized).not.toContain('/')
    expect(sanitized).not.toContain('..')
  })

  it('removes control characters and reserved symbols', () => {
    expect(sanitizeSegment('a\u0000b:c*d?e"f<g>h|i')).toBe('a b c d e f g h i')
  })

  it('strips trailing dots and spaces', () => {
    expect(sanitizeSegment('name...')).toBe('name')
  })

  it('falls back on empty or dot-only names', () => {
    expect(sanitizeSegment('')).toBe('Untitled')
    expect(sanitizeSegment('..')).toBe('Untitled')
  })

  it('bounds long unicode names by byte length', () => {
    const long = 'آ'.repeat(300)
    const out = sanitizeSegment(long)
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(180)
  })
})

describe('destination builder', () => {
  it('builds a path under the download root', () => {
    const dest = buildDestination({ settings, track, playlistTitle: 'Road Trip', extension: 'mp3' })
    expect(dest.startsWith(settings.downloadDir)).toBe(true)
    expect(dest.endsWith('Macan Band - Khoshhalam.mp3')).toBe(true)
    expect(dest).toContain('Road Trip')
  })

  it('adds album folders when enabled', () => {
    const dest = buildDestination({
      settings: { ...settings, createAlbumFolders: true },
      track: { ...track, album: 'Single' },
      playlistTitle: 'Road Trip',
      extension: 'm4a'
    })
    expect(dest).toContain('Single')
  })

  it('applies the naming template', () => {
    const dest = buildDestination({
      settings: { ...settings, namingTemplate: '{track}. {title} - {artist}' },
      track,
      playlistTitle: 'P',
      extension: 'mp3'
    })
    expect(dest.endsWith('01. Khoshhalam - Macan Band.mp3')).toBe(true)
  })

  it('suffixes collisions', () => {
    expect(withCollisionSuffix('/a/b.mp3', 1)).toBe('/a/b.mp3')
    expect(withCollisionSuffix('/a/b.mp3', 2)).toBe('/a/b (2).mp3')
  })
})
