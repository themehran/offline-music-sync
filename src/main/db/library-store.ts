import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Candidate,
  CandidateStatus,
  DownloadJob,
  MatchKind,
  Playlist,
  PlaylistSource,
  Quality,
  Track,
  TrackStatus
} from '@shared/types'

type Row = Record<string, unknown>

export interface CacheEntry<T> {
  payload: T
  expiresAt: number
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function optStr(v: unknown): string | undefined {
  return v == null ? undefined : str(v)
}

function num(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return 0
}

function optNum(v: unknown): number | undefined {
  if (v == null) return undefined
  return num(v)
}

function nullish<T>(v: T | undefined | null): T | null {
  return v == null ? null : v
}

export class LibraryStore {
  constructor(private db: DatabaseSync) {}

  close(): void {
    this.db.close()
  }

  // ---- playlists ----
  upsertPlaylist(p: Playlist): Playlist {
    this.db
      .prepare(
        `INSERT INTO playlists (id, source, source_id, url, title, owner, track_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           source=excluded.source, source_id=excluded.source_id, url=excluded.url,
           title=excluded.title, owner=excluded.owner, track_count=excluded.track_count,
           updated_at=excluded.updated_at`
      )
      .run(
        p.id,
        p.source,
        nullish(p.sourceId),
        nullish(p.url),
        p.title,
        nullish(p.owner),
        p.trackCount,
        p.createdAt,
        p.updatedAt
      )
    return p
  }

  getPlaylist(id: string): Playlist | null {
    const row = this.db.prepare('SELECT * FROM playlists WHERE id = ?').get(id) as Row | undefined
    return row ? mapPlaylist(row) : null
  }

  findPlaylistBySourceId(source: string, sourceId: string): Playlist | null {
    const row = this.db
      .prepare('SELECT * FROM playlists WHERE source = ? AND source_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(source, sourceId) as Row | undefined
    return row ? mapPlaylist(row) : null
  }

  listPlaylists(): Playlist[] {
    const rows = this.db.prepare('SELECT * FROM playlists ORDER BY updated_at DESC').all() as Row[]
    return rows.map(mapPlaylist)
  }

  deletePlaylist(id: string): boolean {
    const result = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id)
    return Number(result.changes) > 0
  }

  // ---- tracks ----
  insertTracks(tracks: Track[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO tracks (id, playlist_id, position, title, artist, album, duration_ms, isrc, source_track_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    this.db.exec('BEGIN')
    try {
      for (const t of tracks) {
        stmt.run(
          t.id,
          t.playlistId,
          t.position,
          t.title,
          t.artist,
          nullish(t.album),
          nullish(t.durationMs),
          nullish(t.isrc),
          nullish(t.sourceTrackId),
          t.status,
          t.createdAt
        )
      }
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  replacePlaylistTracks(playlistId: string, tracks: Track[]): void {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM tracks WHERE playlist_id = ?').run(playlistId)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    this.insertTracks(tracks)
  }

  listTracks(playlistId: string): Track[] {
    const rows = this.db
      .prepare('SELECT * FROM tracks WHERE playlist_id = ? ORDER BY position ASC')
      .all(playlistId) as Row[]
    return rows.map(mapTrack)
  }

  getTrack(id: string): Track | null {
    const row = this.db.prepare('SELECT * FROM tracks WHERE id = ?').get(id) as Row | undefined
    return row ? mapTrack(row) : null
  }

  updateTrackStatus(id: string, status: TrackStatus): void {
    this.db.prepare('UPDATE tracks SET status = ? WHERE id = ?').run(status, id)
  }

  // ---- candidates ----
  insertCandidate(c: Omit<Candidate, 'id'> & { id?: string }): Candidate {
    const candidate: Candidate = { ...c, id: c.id ?? randomUUID() }
    this.db
      .prepare(
        `INSERT INTO candidates (id, track_id, source, page_url, direct_url, title, artist, album, cover_url, quality, duration_ms, match_score, match_kind, status, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        candidate.id,
        candidate.trackId,
        candidate.source,
        nullish(candidate.pageUrl),
        nullish(candidate.directUrl),
        candidate.title,
        candidate.artist,
        nullish(candidate.album),
        nullish(candidate.coverUrl),
        candidate.quality,
        nullish(candidate.durationMs),
        nullish(candidate.matchScore),
        nullish(candidate.matchKind),
        candidate.status,
        nullish(candidate.resolvedAt)
      )
    return candidate
  }

  replaceCandidates(trackId: string, candidates: Array<Omit<Candidate, 'id'> & { id?: string }>): Candidate[] {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM candidates WHERE track_id = ?').run(trackId)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    return candidates.map((c) => this.insertCandidate(c))
  }

  listCandidates(trackId: string): Candidate[] {
    const rows = this.db
      .prepare('SELECT * FROM candidates WHERE track_id = ? ORDER BY match_score DESC, quality ASC')
      .all(trackId) as Row[]
    return rows.map(mapCandidate)
  }

  listCandidatesForPlaylist(playlistId: string): Candidate[] {
    const rows = this.db
      .prepare(
        `SELECT c.* FROM candidates c JOIN tracks t ON t.id = c.track_id
         WHERE t.playlist_id = ? ORDER BY c.match_score DESC`
      )
      .all(playlistId) as Row[]
    return rows.map(mapCandidate)
  }

  getCandidate(id: string): Candidate | null {
    const row = this.db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as Row | undefined
    return row ? mapCandidate(row) : null
  }

  updateCandidate(
    id: string,
    patch: Partial<Pick<Candidate, 'matchScore' | 'matchKind' | 'status' | 'directUrl' | 'resolvedAt'>>
  ): Candidate | null {
    const current = this.getCandidate(id)
    if (!current) return null
    const next = { ...current, ...patch }
    this.db
      .prepare(
        `UPDATE candidates SET match_score = ?, match_kind = ?, status = ?, direct_url = ?, resolved_at = ? WHERE id = ?`
      )
      .run(
        nullish(next.matchScore),
        nullish(next.matchKind),
        next.status,
        nullish(next.directUrl),
        nullish(next.resolvedAt),
        id
      )
    return next
  }

  setChosenCandidate(trackId: string, candidateId: string): void {
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare("UPDATE candidates SET status = 'candidate' WHERE track_id = ? AND status = 'chosen'")
        .run(trackId)
      this.db.prepare("UPDATE candidates SET status = 'chosen' WHERE id = ? AND track_id = ?").run(candidateId, trackId)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  // ---- downloads ----
  upsertDownloadJob(job: DownloadJob & { url?: string; etag?: string; lastModified?: string }): DownloadJob {
    this.db
      .prepare(
        `INSERT INTO downloads (id, track_id, candidate_id, dest_path, url, bytes_total, bytes_done, status, error, attempts, etag, last_modified, started_at, finished_at, strategy, external_tool, external_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           dest_path=excluded.dest_path, url=excluded.url, bytes_total=excluded.bytes_total,
           bytes_done=excluded.bytes_done, status=excluded.status, error=excluded.error,
           attempts=excluded.attempts, etag=excluded.etag, last_modified=excluded.last_modified,
           started_at=excluded.started_at, finished_at=excluded.finished_at,
           strategy=excluded.strategy, external_tool=excluded.external_tool, external_url=excluded.external_url`
      )
      .run(
        job.id,
        job.trackId,
        job.candidateId,
        nullish(job.destPath),
        nullish(job.url),
        nullish(job.bytesTotal),
        job.bytesDone,
        job.status,
        nullish(job.error),
        job.attempts,
        nullish(job.etag),
        nullish(job.lastModified),
        nullish(job.startedAt),
        nullish(job.finishedAt),
        nullish(job.strategy),
        nullish(job.externalTool),
        nullish(job.externalUrl)
      )
    return job
  }

  getDownload(id: string): (DownloadJob & { url?: string; etag?: string; lastModified?: string }) | null {
    const row = this.db.prepare('SELECT * FROM downloads WHERE id = ?').get(id) as Row | undefined
    return row ? mapDownload(row) : null
  }

  listDownloads(): DownloadJob[] {
    const rows = this.db.prepare('SELECT * FROM downloads ORDER BY started_at DESC').all() as Row[]
    return rows.map((r) => mapDownload(r))
  }

  findDownloadByTrack(trackId: string): DownloadJob | null {
    const row = this.db.prepare('SELECT * FROM downloads WHERE track_id = ? ORDER BY started_at DESC LIMIT 1').get(trackId) as Row | undefined
    return row ? mapDownload(row) : null
  }

  updateDownloadStatus(id: string, status: string, error?: string, finishedAt?: number): void {
    this.db
      .prepare('UPDATE downloads SET status = ?, error = ?, finished_at = ? WHERE id = ?')
      .run(status, nullish(error), nullish(finishedAt), id)
  }

  // ---- search cache ----
  getCache<T>(cacheKey: string): CacheEntry<T> | null {
    const row = this.db.prepare('SELECT payload_json, expires_at FROM search_cache WHERE cache_key = ?').get(cacheKey) as
      | Row
      | undefined
    if (!row) return null
    const expiresAt = num(row.expires_at)
    if (expiresAt <= Date.now()) {
      this.db.prepare('DELETE FROM search_cache WHERE cache_key = ?').run(cacheKey)
      return null
    }
    try {
      return { payload: JSON.parse(str(row.payload_json)) as T, expiresAt }
    } catch {
      return null
    }
  }

  putCache(cacheKey: string, source: string, query: string, payload: unknown, ttlMs: number): void {
    this.db
      .prepare(
        `INSERT INTO search_cache (cache_key, source, query, payload_json, expires_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, expires_at=excluded.expires_at`
      )
      .run(cacheKey, source, query, JSON.stringify(payload), Date.now() + ttlMs)
  }

  pruneCache(): void {
    this.db.prepare('DELETE FROM search_cache WHERE expires_at <= ?').run(Date.now())
  }

  // ---- settings ----
  getAllSettings(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, value_json FROM settings').all() as Row[]
    const out: Record<string, unknown> = {}
    for (const row of rows) {
      try {
        out[str(row.key)] = JSON.parse(str(row.value_json))
      } catch {
        // ignore malformed setting rows
      }
    }
    return out
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`
      )
      .run(key, JSON.stringify(value))
  }
}

function mapPlaylist(row: Row): Playlist {
  return {
    id: str(row.id),
    source: str(row.source) as PlaylistSource,
    sourceId: optStr(row.source_id),
    url: optStr(row.url),
    title: str(row.title),
    owner: optStr(row.owner),
    trackCount: num(row.track_count),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at)
  }
}

function mapTrack(row: Row): Track {
  return {
    id: str(row.id),
    playlistId: str(row.playlist_id),
    position: num(row.position),
    title: str(row.title),
    artist: str(row.artist),
    album: optStr(row.album),
    durationMs: optNum(row.duration_ms),
    isrc: optStr(row.isrc),
    sourceTrackId: optStr(row.source_track_id),
    status: str(row.status) as TrackStatus,
    createdAt: num(row.created_at)
  }
}

function mapCandidate(row: Row): Candidate {
  return {
    id: str(row.id),
    trackId: str(row.track_id),
    source: str(row.source),
    pageUrl: optStr(row.page_url),
    directUrl: optStr(row.direct_url),
    title: str(row.title),
    artist: str(row.artist),
    album: optStr(row.album),
    coverUrl: optStr(row.cover_url),
    quality: str(row.quality) as Quality,
    durationMs: optNum(row.duration_ms),
    matchScore: optNum(row.match_score),
    matchKind: optStr(row.match_kind) as MatchKind | undefined,
    status: str(row.status) as CandidateStatus,
    resolvedAt: optNum(row.resolved_at)
  }
}

function mapDownload(row: Row): DownloadJob & { url?: string; etag?: string; lastModified?: string } {
  return {
    id: str(row.id),
    trackId: str(row.track_id),
    candidateId: str(row.candidate_id),
    destPath: optStr(row.dest_path),
    bytesTotal: optNum(row.bytes_total),
    bytesDone: num(row.bytes_done),
    status: str(row.status) as DownloadJob['status'],
    error: optStr(row.error),
    attempts: num(row.attempts),
    startedAt: optNum(row.started_at),
    finishedAt: optNum(row.finished_at),
    url: optStr(row.url),
    etag: optStr(row.etag),
    lastModified: optStr(row.last_modified),
    strategy: optStr(row.strategy) as DownloadJob['strategy'],
    externalTool: optStr(row.external_tool),
    externalUrl: optStr(row.external_url)
  }
}
