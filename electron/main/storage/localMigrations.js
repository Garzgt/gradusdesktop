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

    CREATE TABLE IF NOT EXISTS cache_grade_components (
      class_offering_id TEXT NOT NULL,
      student_id        TEXT NOT NULL,
      period            TEXT NOT NULL,
      data              TEXT NOT NULL,
      updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (class_offering_id, student_id, period)
    );

    CREATE TABLE IF NOT EXISTS cache_attendance (
      class_offering_id TEXT NOT NULL,
      student_id        TEXT NOT NULL,
      meeting_date      TEXT NOT NULL,
      period            TEXT NOT NULL,
      data              TEXT NOT NULL,
      updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (class_offering_id, student_id, meeting_date, period)
    );

    CREATE TABLE IF NOT EXISTS cache_grade_settings (
      class_offering_id TEXT PRIMARY KEY,
      data              TEXT NOT NULL,
      updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sync_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}
