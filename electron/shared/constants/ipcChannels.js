export const AUTH = {
  GET_SESSION:     'auth:get-session',
  LOGOUT:          'auth:logout',
  GET_PROFILE:     'auth:get-profile',
  SEND_OTP:        'auth:send-otp',
  VERIFY_OTP:      'auth:verify-otp',
  RESET_PASSWORD:  'auth:reset-password',
}

export const CLASS = {
  GET_MY_CLASSES:     'class:get-my-classes',
  GET_CLASS_BY_ID:    'class:get-by-id',
}

export const ROSTER = {
  GET_ROSTER:         'roster:get',
  ADD_STUDENT:        'roster:add-student',
  REMOVE_STUDENT:     'roster:remove-student',
}

export const IMPORT = {
  PARSE_FILE:         'import:parse-file',
  CONFIRM_IMPORT:     'import:confirm',
  GET_HISTORY:        'import:get-history',
}

export const ATTENDANCE = {
  GET_ENTRIES:        'attendance:get-entries',
  SAVE_ENTRIES:       'attendance:save-entries',
  GET_SUMMARY:        'attendance:get-summary',
}

export const GRADEBOOK = {
  GET_SETTINGS:       'gradebook:get-settings',
  SAVE_SETTINGS:      'gradebook:save-settings',
  GET_COMPONENTS:     'gradebook:get-components',
  SAVE_COMPONENTS:    'gradebook:save-components',
  GET_GRADES:         'gradebook:get-grades',
}

export const POSTING = {
  POST_GRADES:        'posting:post-grades',
  GET_DRAFT_RECORDS:  'posting:get-draft-records',
  GET_POSTED_RECORDS: 'posting:get-posted-records',
}

export const EXPORT = {
  EXPORT_GRADE_SHEET: 'export:grade-sheet',
  EXPORT_ATTENDANCE:  'export:attendance',
  EXPORT_SUBMISSION:  'export:submission',
}

export const SYNC = {
  TRIGGER_SYNC:       'sync:trigger',
  GET_QUEUE:          'sync:get-queue',
  GET_STATUS:         'sync:get-status',
}

export const STORAGE = {
  GET:                'storage:get',
  SET:                'storage:set',
  DELETE:             'storage:delete',
  CLEAR_AUTH:         'storage:clear-auth',
}

export const AUDIT = {
  LOG_ACTION:         'audit:log-action',
}

export const NOTIFICATION = {
  GET_ALL:            'notification:get-all',
  MARK_READ:          'notification:mark-read',
}

export const APP_STATE = {
  GET_ONLINE_STATUS:  'app-state:get-online-status',
  GET_APP_VERSION:    'app-state:get-version',
}
