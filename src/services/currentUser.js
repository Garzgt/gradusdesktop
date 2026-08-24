// Tracks the currently signed-in user's id so offline writes can be tagged with who queued
// them — a stale queue item from a different teacher account on a shared computer must never
// be silently replayed under someone else's authenticated session. Mirrors the same
// module-level singleton pattern as networkStatus.js.
let _userId = null

export function getCurrentUserId()      { return _userId }
export function setCurrentUserId(value) { _userId = value ?? null }
