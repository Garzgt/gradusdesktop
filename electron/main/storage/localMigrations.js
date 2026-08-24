export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      op_type     TEXT NOT NULL,
      payload     TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      synced_at   TEXT
    );
  `)

  // user_id and dedup_key were added after the table first shipped — add them for installs
  // that already have the table. Existing rows keep user_id = NULL and stay visible to every
  // account (queued before per-user scoping existed, so there's no way to know who they
  // belonged to) — treated as a one-time backward-compat case, not the ongoing default.
  const columns = db.prepare(`PRAGMA table_info(sync_queue)`).all()
  if (!columns.some(c => c.name === 'user_id')) {
    db.exec(`ALTER TABLE sync_queue ADD COLUMN user_id TEXT`)
  }
  if (!columns.some(c => c.name === 'dedup_key')) {
    db.exec(`ALTER TABLE sync_queue ADD COLUMN dedup_key TEXT`)
  }
}
