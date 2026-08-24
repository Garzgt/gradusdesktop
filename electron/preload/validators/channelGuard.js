const ALLOWED_CHANNELS = new Set([
  'auth:get-session', 'auth:get-profile', 'auth:logout',
  'auth:send-otp', 'auth:verify-otp', 'auth:reset-password',
  'class:get-my-classes', 'class:get-by-id',
  'roster:get', 'roster:add-student', 'roster:remove-student',
  'import:parse-file', 'import:confirm', 'import:get-history',
  'attendance:get-entries', 'attendance:save-entries', 'attendance:get-summary',
  'gradebook:get-settings', 'gradebook:save-settings',
  'gradebook:get-components', 'gradebook:save-components', 'gradebook:get-grades',
  'posting:post-grades', 'posting:get-draft-records', 'posting:get-posted-records',
  'export:grade-sheet', 'export:attendance', 'export:submission',
  'sync:enqueue', 'sync:get-queue', 'sync:get-status',
  'sync:mark-synced', 'sync:mark-failed', 'sync:set-syncing',
  'sync:get-failed', 'sync:retry-failed', 'sync:dismiss-failed',
  'storage:get', 'storage:set', 'storage:delete', 'storage:clear-auth',
  'audit:log-action',
  'notification:get-all', 'notification:mark-read',
  'app-state:get-online-status', 'app-state:get-version',
])

export function validateChannel(channel) {
  if (!ALLOWED_CHANNELS.has(channel)) {
    throw new Error(`IPC channel not allowed: ${channel}`)
  }
}
