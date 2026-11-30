import { describe, expect, it } from 'vitest'
import {
  extractFlags,
  levenshteinRatio,
  normalize,
  normalizeForMatch,
  similarity,
  stripNoise,
  tokenSetRatio,
  unifyPersian
} from '../normalize'

describe('persian normalization', () => {
  it('unifies arabic yeh and kaf', () => {
    expect(unifyPersian('علي كريمي')).toBe('علی کریمی')
  })

  it('unifies hamza forms to alef', () => {
    expect(unifyPersian('أحمد آمد إمام')).toContain('احمد')
  })

  it('removes ZWNJ and diacritics', () => {
    expect(unifyPersian('می\u200cخواهم')).toBe('میخواهم')
    expect(unifyPersian('مُحَمَّد')).toBe('محمد')
  })

  it('converts persian and arabic digits to latin', () => {
    expect(unifyPersian('۳۲۰ و ١٢٨')).toBe('320 و 128')
  })

  it('strips download noise', () => {
    const cleaned = stripNoise('دانلود آهنگ جدید ماکان بند خوشحالم 320')
    expect(cleaned).not.toContain('دانلود')
    expect(cleaned).not.toContain('320')
    expect(cleaned).toContain('ماکان بند')
    expect(cleaned).toContain('خوشحالم')
  })

  it('extracts version flags', () => {
    const result = extractFlags('Song Name (Remix) [Live]')
    expect(result.flags).toContain('remix')
    expect(result.flags).toContain('live')
    expect(result.normalized).not.toContain('remix')
    expect(result.normalized).not.toContain('live')
  })

  it('extracts persian remix flags', () => {
    expect(extractFlags('آهنگ جدید ریمیکس').flags).toContain('remix')
  })
})

describe('similarity helpers', () => {
  it('treats exact normalized strings as identical', () => {
    expect(normalize('Hello World!')).toBe('hello world')
    expect(similarity('Blinding Lights', 'بلایندینگ لایتس')).toBeLessThan(0.4)
  })

  it('scores token overlap highly', () => {
    expect(tokenSetRatio('macan band khoshhalam', 'khoshhalam macan band')).toBeGreaterThan(0.8)
  })

  it('levenshtein ratio handles small typos', () => {
    expect(levenshteinRatio('shadmehr', 'shadmeher')).toBeGreaterThan(0.85)
  })

  it('normalizeForMatch returns text and flags', () => {
    const { text, flags } = normalizeForMatch('دانلود آهنگ X (Acoustic)')
    expect(flags).toContain('acoustic')
    expect(text).not.toContain('دانلود')
  })
})
