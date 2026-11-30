export type Quality = 'flac' | 'mp3_320' | 'm4a_256' | 'mp3_256' | 'mp3_128' | 'hls' | 'unknown'

export const QUALITY_RANK: Record<Quality, number> = {
  flac: 100,
  mp3_320: 90,
  m4a_256: 80,
  mp3_256: 70,
  mp3_128: 60,
  hls: 40,
  unknown: 10
}

export const QUALITY_LABEL: Record<Quality, string> = {
  flac: 'FLAC',
  mp3_320: 'MP3 320',
  m4a_256: 'AAC 256',
  mp3_256: 'MP3 256',
  mp3_128: 'MP3 128',
  hls: 'HLS',
  unknown: 'Unknown'
}

export function qualityRank(q: Quality): number {
  return QUALITY_RANK[q] ?? 0
}

export function bestQuality(list: Quality[]): Quality {
  return list.reduce<Quality>((best, q) => (qualityRank(q) > qualityRank(best) ? q : best), 'unknown')
}

export type PlaylistSource = 'spotify' | 'apple_music' | 'radiojavan' | 'podcast'

export type TrackStatus =
  | 'pending'
  | 'searching'
  | 'matched'
  | 'ambiguous'
  | 'not_found'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface Playlist {
  id: string
  source: PlaylistSource
  sourceId?: string
  url?: string
  title: string
  owner?: string
  trackCount: number
  createdAt: number
  updatedAt: number
}

export interface Track {
  id: string
  playlistId: string
  position: number
  title: string
  artist: string
  album?: string
  durationMs?: number
  isrc?: string
  sourceTrackId?: string
  status: TrackStatus
  createdAt: number
}

export type MatchKind = 'isrc' | 'exact' | 'fuzzy' | 'manual'

export type CandidateStatus = 'candidate' | 'chosen' | 'rejected'

export interface Candidate {
  id: string
  trackId: string
  source: string
  pageUrl?: string
  directUrl?: string
  title: string
  artist: string
  album?: string
  coverUrl?: string
  quality: Quality
  durationMs?: number
  matchScore?: number
  matchKind?: MatchKind
  status: CandidateStatus
  resolvedAt?: number
}

export interface MatchResult {
  trackId: string
  candidateId?: string
  score: number
  kind: MatchKind
  decision: 'accepted' | 'ambiguous' | 'rejected'
  reason?: string
}

export type SourceCapability =
  | 'iranian'
  | 'foreign'
  | 'flac'
  | 'requires_auth'
  | 'geo_ir'
  | 'rss'
  | 'wordpress'
  | 'api'
  | 'podcast'

export type HealthStatus = 'ok' | 'degraded' | 'down'

export type HealthReason =
  | 'dns'
  | 'timeout'
  | 'http_401'
  | 'http_403'
  | 'cloudflare'
  | 'empty_results'
  | 'schema'
  | 'tool_missing'
  | 'disabled'

export interface Health {
  ok: boolean
  status: HealthStatus
  latencyMs?: number
  message?: string
  reason?: HealthReason
  checkedAt: number
}

export interface SourceInfo {
  id: string
  name: string
  baseUrl: string
  capabilities: SourceCapability[]
  enabledByDefault: boolean
  priority: number
  version: string
  tier: 'A' | 'B'
  enabled: boolean
  health?: Health
  disabledReason?: string
}

export interface SourceQuery {
  title: string
  artist: string
  album?: string
  isrc?: string
  durationMs?: number
}

export interface SourceCandidate {
  source: string
  pageUrl?: string
  directUrl?: string
  title: string
  artist: string
  album?: string
  coverUrl?: string
  quality: Quality
  durationMs?: number
  isrc?: string
}

export interface SearchTrackInput extends SourceQuery {
  trackId: string
}

export interface SearchProgress {
  jobId: string
  trackId: string
  source: string
  state: 'pending' | 'searching' | 'done' | 'error' | 'skipped'
  message?: string
}

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'completed'
  | 'paused'
  | 'failed'
  | 'cancelled'

export interface DownloadJob {
  id: string
  trackId: string
  candidateId: string
  destPath?: string
  bytesTotal?: number
  bytesDone: number
  status: DownloadStatus
  error?: string
  attempts: number
  startedAt?: number
  finishedAt?: number
  strategy?: 'candidate' | 'external'
  externalTool?: string
  externalUrl?: string
}

export interface DownloadProgress {
  downloadId: string
  bytesDone: number
  bytesTotal: number
  speed: number
  eta: number
  status: DownloadStatus
}

export type QualityPreference = 'flac' | 'mp3_320' | 'm4a_256' | 'mp3_128' | 'best'

export interface ToolStatus {
  path: string | null
  version: string | null
  ok: boolean
  source?: 'bundled' | 'path' | 'userData'
  installHint?: string
}

export interface ToolReport {
  ytDlp: ToolStatus
  deno: ToolStatus
  uv: ToolStatus
  ffmpeg: ToolStatus
  spotdl?: ToolStatus
  gamdl?: ToolStatus
  pythonToolsInstalled: boolean
}

export type DirectTool = 'auto' | 'yt-dlp' | 'spotdl' | 'gamdl'

export interface DirectDownloadSettings {
  enabled: boolean
  acceptedAt?: number
  acceptedVersion: string
  tool: DirectTool
  cookiesFile?: string
  audioFormat: 'best' | 'm4a' | 'mp3'
  perSource: { spotify: boolean; apple: boolean; youtube: boolean; soundcloud: boolean }
}

export interface ToolSettings {
  ytDlpEnabled: boolean
  youtubeSearchEnabled: boolean
  spotdlPath?: string
  gamdlPath?: string
  pythonToolsInstalled: boolean
}

export type AppLanguage = 'fa' | 'en'

export interface AppSettings {
  language: AppLanguage
  downloadDir: string
  qualityPreference: QualityPreference
  allowDownconvert: boolean
  namingTemplate: string
  createAlbumFolders: boolean
  concurrency: { global: number; perHost: number }
  sourceOrder: string[]
  enabledSources: string[]
  proxyUrl?: string
  spotify: { clientId?: string; connected: boolean }
  appleMusic: { developerTokenSet: boolean }
  requestDelayMs: number
  writeLyrics: boolean
  exportMissingCsv: boolean
  tools: ToolSettings
  directDownloads: DirectDownloadSettings
}

export type ErrorCode =
  | 'network_error'
  | 'rate_limited'
  | 'auth_required'
  | 'geo_blocked'
  | 'not_found'
  | 'ambiguous'
  | 'invalid_audio'
  | 'disk_error'
  | 'adapter_error'
  | 'cancelled'
  | 'tool_missing'
  | 'tool_auth_required'
  | 'tool_unsupported'
  | 'tool_drm_unsupported'
  | 'tool_failed'

export class AppError extends Error {
  code: ErrorCode
  detail?: string
  constructor(code: ErrorCode, message: string, detail?: string) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.detail = detail
  }
}

export class AdapterSchemaError extends Error {
  constructor(source: string, detail: string) {
    super(`Adapter ${source} returned unexpected data: ${detail}`)
    this.name = 'AdapterSchemaError'
  }
}

export interface ResolvedPlaylist {
  playlist: Playlist
  tracks: Track[]
}
