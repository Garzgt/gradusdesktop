import Database from 'better-sqlite3'
import { app } from 'electron'
import path from 'path'
import { runMigrations } from './localMigrations'

let _db = null

export function getDb() {
  if (!_db) throw new Error('DB not initialized. Call initDb() first.')
  return _db
}

export function initDb() {
  const dbPath = path.join(app.getPath('userData'), 'gradus-offline.db')
  _db = new Database(dbPath)
  _db.pragma('journal_mode = WAL')
  _db.pragma('foreign_keys = ON')
  runMigrations(_db)
  return _db
}
