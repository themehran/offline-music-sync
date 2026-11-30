export function formatDuration(ms?: number): string {
  if (!ms || ms <= 0) return '—'
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '—'
  return `${formatBytes(bytesPerSecond)}/s`
}

export function formatEta(seconds: number): string {
  if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '—'
  if (seconds < 60) return `${Math.round(seconds)}s`
  const mins = Math.floor(seconds / 60)
  const secs = Math.round(seconds % 60)
  return `${mins}m ${secs}s`
}

export function qualityLabel(quality: string, unknownLabel = 'Unknown'): string {
  switch (quality) {
    case 'flac':
      return 'FLAC'
    case 'mp3_320':
      return 'MP3 320'
    case 'm4a_256':
      return 'AAC 256'
    case 'mp3_256':
      return 'MP3 256'
    case 'mp3_128':
      return 'MP3 128'
    case 'hls':
      return 'HLS'
    default:
      return unknownLabel
  }
}

export function qualityClass(quality: string): string {
  switch (quality) {
    case 'flac':
      return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
    case 'mp3_320':
      return 'bg-sky-500/15 text-sky-300 ring-sky-500/30'
    case 'm4a_256':
      return 'bg-violet-500/15 text-violet-300 ring-violet-500/30'
    case 'mp3_256':
      return 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30'
    case 'mp3_128':
      return 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
    default:
      return 'bg-neutral-500/15 text-neutral-300 ring-neutral-500/30'
  }
}

export function statusClass(status: string): string {
  switch (status) {
    case 'matched':
    case 'downloaded':
    case 'completed':
      return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
    case 'ambiguous':
    case 'searching':
    case 'downloading':
    case 'verifying':
    case 'queued':
      return 'bg-sky-500/15 text-sky-300 ring-sky-500/30'
    case 'not_found':
    case 'failed':
    case 'error':
      return 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
    case 'paused':
      return 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
    default:
      return 'bg-neutral-500/15 text-neutral-300 ring-neutral-500/30'
  }
}

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}
