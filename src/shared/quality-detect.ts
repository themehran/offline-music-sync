import type { Quality } from './types'

export function detectQualityFromText(text: string): Quality {
  const t = text.toLowerCase()
  if (/\bflac\b|\.flac(\b|$)/.test(t)) return 'flac'
  if (/\bm3u8\b|\.m3u8(\b|$)|hls/.test(t)) return 'hls'
  if (/\bm4a\b|\.m4a(\b|$)|\baac\b/.test(t)) return 'm4a_256'
  if (/320\s*kbps|\b320\b|_320\b|\/320\//.test(t)) return 'mp3_320'
  if (/256\s*kbps|\b256\b/.test(t)) return 'mp3_256'
  if (/128\s*kbps|\b128\b|_128\b|\/128\//.test(t)) return 'mp3_128'
  return 'unknown'
}

export function detectQualityFromUrl(url: string): Quality {
  try {
    const parsed = new URL(url)
    const path = decodeURIComponent(parsed.pathname)
    const base = path.split('/').pop() ?? path
    return detectQualityFromText(base) === 'unknown' ? detectQualityFromText(url) : detectQualityFromText(base)
  } catch {
    return detectQualityFromText(url)
  }
}

export function extensionForQuality(quality: Quality, url?: string): string {
  if (url) {
    const ext = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase()
    if (ext && ['mp3', 'm4a', 'flac', 'aac', 'ogg', 'opus', 'wav'].includes(ext)) return ext
  }
  switch (quality) {
    case 'flac':
      return 'flac'
    case 'm4a_256':
    case 'hls':
      return 'm4a'
    default:
      return 'mp3'
  }
}

export function qualityFromCodec(codecName: string | undefined, bitRate: number | undefined): Quality {
  const codec = (codecName ?? '').toLowerCase()
  const kbps = bitRate ? Math.round(bitRate / 1000) : undefined
  if (codec.includes('flac')) return 'flac'
  if (codec === 'aac' || codec === 'alac') {
    if (kbps && kbps >= 220) return 'm4a_256'
    return 'm4a_256'
  }
  if (codec === 'mp3') {
    if (kbps && kbps >= 300) return 'mp3_320'
    if (kbps && kbps >= 220) return 'mp3_256'
    return 'mp3_128'
  }
  return 'unknown'
}
