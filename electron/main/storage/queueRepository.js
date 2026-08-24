import { getDb } from './localDb'

// Prepared once and reused — better-sqlite3 statements are cheap to prepare, but there's no
// reason to re-parse the same SQL on every single enqueue/read when the db handle is a
// long-lived singleton (see localDb.js). Lazily built on first use since getDb() throws until
// initDb() has run.
let _stmts = null
function stmts() {
  if (_stmts) return _stmts
  const db = getDb()
  _stmts = {
    findCoalesce: db.prepare(`
      SELECT id FROM sync_queue
      WHERE dedup_key = ? AND user_id IS ? AND status IN ('pending', 'failed')
      LIMIT 1
    `),
    coalesceUpdate: db.prepare(`
      UPDATE sync_queue
      SET payload = ?, status = 'pending', retry_count = 0, created_at = datetime('now')
      WHERE id = ?
    `),
    insert: db.prepare(`INSERT INTO sync_queue (op_type, payload, user_id, dedup_key) VALUES (?, ?, ?, ?)`),
    pendingQueue: db.prepare(`
      SELECT * FROM sync_queue
      WHERE (user_id = ? OR user_id IS NULL)
        AND (status = 'pending' OR (status = 'failed' AND retry_count < 3))
      ORDER BY id ASC
    `),
    pendingCount: db.prepare(`
      SELECT COUNT(*) as cnt FROM sync_queue
      WHERE (user_id = ? OR user_id IS NULL)
        AND (status = 'pending' OR (status = 'failed' AND retry_count < 3))
    `),
    failedItems: db.prepare(`
      SELECT * FROM sync_queue
      WHERE (user_id = ? OR user_id IS NULL)
        AND status = 'failed' AND retry_count >= 3
      ORDER BY id ASC
    `),
    failedCount: db.prepare(`
      SELECT COUNT(*) as cnt FROM sync_queue
      WHERE (user_id = ? OR user_id IS NULL)
        AND status = 'failed' AND retry_count >= 3
    `),
    markSynced:    db.prepare(`UPDATE sync_queue SET status='synced', synced_at=datetime('now') WHERE id=?`),
    markFailed:    db.prepare(`UPDATE sync_queue SET status='failed', retry_count=retry_count+1 WHERE id=?`),
    retryFailed:   db.prepare(`UPDATE sync_queue SET status='pending', retry_count=0 WHERE id=?`),
    dismissFailed: db.prepare(`UPDATE sync_queue SET status='abandoned' WHERE id=?`),
  }
  return _stmts
}

// Each op_type's payload carries an identifiable "target" — the same class/period/date/student
// a repeated save always writes to. Editing the same thing twice while offline (e.g. clicking
// P/A/L on the same student a few times, each settling past the encoder's debounce) shouldn't
// pile up N separate queue rows that all get synced redundantly — only the latest one matters,
// since each save already carries the full current snapshot for its target. Returns null for
// unrecognized op_types, which simply disables coalescing for them (always inserts).
function computeDedupKey(opType, payload) {
  switch (opType) {
    case 'save_attendance':
    case 'delete_attendance_meeting':
      return `${opType}:${payload.classOfferingId}:${payload.period}:${payload.meetingDate}`
    case 'save_components':
      return `${opType}:${payload.classOfferingId}:${payload.period}`
    case 'save_settings':
      return `${opType}:${payload.record?.class_offering_id}`
    case 'save_max_scores':
    case 'save_lock_state':
    case 'post_grades':
    case 'unpost_grades':
      return `${opType}:${payload.classOfferingId}`
    case 'save_period_settings':
      return `${opType}:${payload.record?.class_offering_id}:${payload.record?.period}`
    case 'save_incentive':
      return `${opType}:${payload.classOfferingId}:${payload.period}:${payload.studentId}`
    case 'save_grade_incentive':
      return `${opType}:${payload.classOfferingId}:${payload.studentId}`
    case 'remove_student':
    case 'restore_student':
      return `${opType}:${payload.classStudentId}`
    case 'update_student':
      return `${opType}:${payload.studentId}`
    default:
      return null
  }
}

export function enqueue(opType, payload, userId) {
  const s   = stmts()
  const key = computeDedupKey(opType, payload)

  if (key) {
    // Coalesce with an existing not-yet-synced item for the same target (pending, or failed but
    // still eligible for retry) — but never with one the teacher explicitly dismissed, since
    // that was a deliberate "give up on this" choice, not a stale duplicate.
    const existing = s.findCoalesce.get(key, userId ?? null)
    if (existing) {
      s.coalesceUpdate.run(JSON.stringify(payload), existing.id)
      return { id: existing.id, coalesced: true }
    }
  }

  return s.insert.run(opType, JSON.stringify(payload), userId ?? null, key)
}

// Scoped to the current user (plus legacy NULL-user_id rows queued before this scoping existed)
// so a different teacher's queued writes on a shared computer never get silently replayed
// under someone else's session. Includes failed items that haven't exceeded 3 retries yet.
export function getPendingQueue(userId) {
  return stmts().pendingQueue.all(userId ?? null).map(r => ({ ...r, payload: JSON.parse(r.payload) }))
}

export function getPendingCount(userId) {
  return stmts().pendingCount.get(userId ?? null).cnt
}

// Items that have exhausted their 3 retries — no longer auto-retried, but kept visible (not
// silently dropped) so the teacher can see what was lost and choose to retry or dismiss it.
export function getFailedItems(userId) {
  return stmts().failedItems.all(userId ?? null).map(r => ({ ...r, payload: JSON.parse(r.payload) }))
}

export function getFailedCount(userId) {
  return stmts().failedCount.get(userId ?? null).cnt
}

export function markSynced(id) {
  stmts().markSynced.run(id)
}

export function markFailed(id) {
  stmts().markFailed.run(id)
}

// Puts a permanently-failed item back in the normal retry cycle (used when the teacher
// explicitly asks to retry it, e.g. after fixing whatever was wrong).
export function retryFailed(id) {
  stmts().retryFailed.run(id)
}

// Explicit "give up on this" — excluded from every query above from this point on.
export function dismissFailed(id) {
  stmts().dismissFailed.run(id)
}
