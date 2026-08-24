import { contextBridge, ipcRenderer } from 'electron'
import { validateChannel } from './validators/channelGuard'
import { validatePayload }  from './validators/payloadValidator'

// Resolved synchronously so networkStatus.js has the accurate value before any component mounts
const _initialOnlineStatus = ipcRenderer.sendSync('app-state:get-online-sync')

function invoke(channel, payload) {
  validateChannel(channel)
  validatePayload(payload)
  return ipcRenderer.invoke(channel, payload)
}

contextBridge.exposeInMainWorld('gradusApi', {
  initialOnlineStatus: _initialOnlineStatus,
  // Auth
  auth: {
    getSession:     ()                          => invoke('auth:get-session'),
    getProfile:     ()                          => invoke('auth:get-profile'),
    logout:         ()                          => invoke('auth:logout'),
    sendOtp:        (email)                     => invoke('auth:send-otp',       { email }),
    verifyOtp:      (email, otp)                => invoke('auth:verify-otp',     { email, otp }),
    resetPassword:  (email, newPassword)        => invoke('auth:reset-password', { email, newPassword }),
  },

  // Classes
  classes: {
    getMyClasses: ()      => invoke('class:get-my-classes'),
    getById:      (id)    => invoke('class:get-by-id', { id }),
  },

  // Roster
  roster: {
    get:          (classId) => invoke('roster:get', { classId }),
    addStudent:   (data)    => invoke('roster:add-student', data),
    removeStudent:(data)    => invoke('roster:remove-student', data),
  },

  // Import
  import: {
    parseFile:    (filePath) => invoke('import:parse-file', { filePath }),
    confirm:      (data)     => invoke('import:confirm', data),
    getHistory:   (classId)  => invoke('import:get-history', { classId }),
  },

  // Attendance
  attendance: {
    getEntries:  (data) => invoke('attendance:get-entries', data),
    saveEntries: (data) => invoke('attendance:save-entries', data),
    getSummary:  (data) => invoke('attendance:get-summary', data),
  },

  // Gradebook
  gradebook: {
    getSettings:    (classId) => invoke('gradebook:get-settings', { classId }),
    saveSettings:   (data)    => invoke('gradebook:save-settings', data),
    getComponents:  (data)    => invoke('gradebook:get-components', data),
    saveComponents: (data)    => invoke('gradebook:save-components', data),
    getGrades:      (classId) => invoke('gradebook:get-grades', { classId }),
  },

  // Posting
  posting: {
    postGrades:       (data)    => invoke('posting:post-grades', data),
    getDraftRecords:  (classId) => invoke('posting:get-draft-records', { classId }),
    getPostedRecords: (classId) => invoke('posting:get-posted-records', { classId }),
  },

  // Export
  export: {
    gradeSheet:  (data) => invoke('export:grade-sheet', data),
    attendance:  (data) => invoke('export:attendance', data),
    submission:  (data) => invoke('export:submission', data),
  },

  // Sync
  sync: {
    enqueue:      (opType, payload, userId) => invoke('sync:enqueue',       { opType, payload, userId }),
    getQueue:     (userId)                  => invoke('sync:get-queue',     { userId }),
    getStatus:    (userId)                  => invoke('sync:get-status',    { userId }),
    markSynced:   (id)                      => invoke('sync:mark-synced',   { id }),
    markFailed:   (id)                      => invoke('sync:mark-failed',   { id }),
    setSyncing:   (value)                   => invoke('sync:set-syncing',   { value }),
    getFailed:    (userId)                  => invoke('sync:get-failed',    { userId }),
    retryFailed:  (id)                      => invoke('sync:retry-failed',  { id }),
    dismissFailed:(id)                      => invoke('sync:dismiss-failed', { id }),
  },

  // Storage
  storage: {
    get:      (key)        => invoke('storage:get', { key }),
    set:      (key, value) => invoke('storage:set', { key, value }),
    delete:   (key)        => invoke('storage:delete', { key }),
    clearAuth: ()          => invoke('storage:clear-auth'),
  },

  // Notifications
  notifications: {
    getAll:   ()   => invoke('notification:get-all'),
    markRead: (id) => invoke('notification:mark-read', { id }),
  },

  // App state
  app: {
    getOnlineStatus: () => invoke('app-state:get-online-status'),
    getVersion:      () => invoke('app-state:get-version'),
  },
})
