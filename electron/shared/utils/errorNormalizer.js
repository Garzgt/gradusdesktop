export function normalizeError(err) {
  if (!err) return { message: 'Unknown error', code: 'UNKNOWN' }
  return {
    message: err.message || String(err),
    code:    err.code    || 'UNKNOWN',
    stack:   err.stack   || null,
  }
}
