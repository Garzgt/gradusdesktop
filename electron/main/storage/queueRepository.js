import { getDb } from './localDb'

export function enqueue(opType, payload) {
  const db   = getDb()
  const stmt = db.prepare(`INSERT INTO sync_queue (op_type, payload) VALUES (?, ?)`)
  return stmt.run(opType, JSON.stringify(payload))
}

// Include failed items that haven't exceeded 3 retries so they get another chance
export function getPendingQueue() {
  return getDb()
    .prepare(`
      SELECT * FROM sync_queue
      WHERE status = 'pending'
         OR (status = 'failed' AND retry_count < 3)
      ORDER BY id ASC
    `)
    .all()
    .map(r => ({ ...r, payload: JSON.parse(r.payload) }))
}

export function markSynced(id) {
  getDb()
    .prepare(`UPDATE sync_queue SET status='synced', synced_at=datetime('now') WHERE id=?`)
    .run(id)
}

export function markFailed(id) {
  getDb()
    .prepare(`UPDATE sync_queue SET status='failed', retry_count=retry_count+1 WHERE id=?`)
    .run(id)
}

export function markPending(id) {
  getDb()
    .prepare(`UPDATE sync_queue SET status='pending' WHERE id=?`)
    .run(id)
}

export function getPendingCount() {
  return getDb()
    .prepare(`
      SELECT COUNT(*) as cnt FROM sync_queue
      WHERE status = 'pending'
         OR (status = 'failed' AND retry_count < 3)
    `)
    .get().cnt
}
