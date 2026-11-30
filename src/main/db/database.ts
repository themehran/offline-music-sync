import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

interface Migration {
  version: number
  sql: string
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        source_id TEXT,
        url TEXT,
        title TEXT,
        owner TEXT,
        track_count INTEGER,
        created_at INTEGER,
        updated_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY,
        playlist_id TEXT REFERENCES playlists(id) ON DELETE CASCADE,
        position INTEGER,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT,
        duration_ms INTEGER,
        isrc TEXT,
        source_track_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS candidates (
        id TEXT PRIMARY KEY,
        track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        page_url TEXT,
        direct_url TEXT,
        title TEXT,
        artist TEXT,
        album TEXT,
        cover_url TEXT,
        quality TEXT,
        duration_ms INTEGER,
        match_score REAL,
        match_kind TEXT,
        status TEXT DEFAULT 'candidate',
        resolved_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        track_id TEXT,
        candidate_id TEXT,
        dest_path TEXT,
        url TEXT,
        bytes_total INTEGER,
        bytes_done INTEGER,
        status TEXT,
        error TEXT,
        attempts INTEGER DEFAULT 0,
        etag TEXT,
        last_modified TEXT,
        started_at INTEGER,
        finished_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS search_cache (
        cache_key TEXT PRIMARY KEY,
        source TEXT,
        query TEXT,
        payload_json TEXT,
        expires_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tracks_playlist ON tracks(playlist_id, position);
      CREATE INDEX IF NOT EXISTS idx_candidates_track ON candidates(track_id, match_score DESC);
      CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
      CREATE INDEX IF NOT EXISTS idx_search_cache_expires ON search_cache(expires_at);
    `
  },
  {
    version: 2,
    sql: `
      ALTER TABLE downloads ADD COLUMN strategy TEXT;
      ALTER TABLE downloads ADD COLUMN external_tool TEXT;
      ALTER TABLE downloads ADD COLUMN external_url TEXT;
    `
  }
]

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  applyMigrations(db)
  return db
}

function applyMigrations(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  let current = Number(row?.user_version ?? 0)
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue
    db.exec('BEGIN')
    try {
      db.exec(migration.sql)
      db.exec(`PRAGMA user_version = ${migration.version}`)
      db.exec('COMMIT')
      current = migration.version
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}
