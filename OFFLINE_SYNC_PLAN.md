# Gradus — Offline Sync Implementation Plan

> Hand this to a new Claude session. Read the entire document before touching any code.

---

## Current State (confirmed by reading source files)

| What | Status |
|---|---|
| `better-sqlite3` installed | ❌ NOT in package.json — must install |
| `electron-store` | ✅ installed (key-value only, not SQLite) |
| IPC channel constants | ✅ defined in `electron/shared/constants/ipcChannels.js` |
| `SYNC_STATUS` + `QUEUE_OP` constants | ✅ defined in `electron/shared/constants/syncStatus.js` |
| `localDb.js` | ✅ exists — **empty** (1 line) |
| `localMigrations.js` | ✅ exists — **empty** (1 line) |
| `queueRepository.js` | ✅ exists — **empty** (1 line) |
| `keyStore.js` | ✅ exists — **empty** (1 line) |
| `syncIpc.js` | ✅ exists — stub only (`// TODO`) |
| `appStateIpc.js` | ✅ exists — stub only (`// TODO`) |
| `syncBridge.js` | ✅ exists — **empty** |
| `appStateBridge.js` | ✅ exists — **empty** |
| Renderer → Supabase (direct) | ✅ all service files call Supabase directly, bypassing IPC |

The scaffold is there. **Nothing is wired up yet.**

---

## What Offline Sync Must Do (Panelist Requirement)

1. Teacher encodes grades/attendance with **no internet** → saves locally
2. App detects when internet returns → automatically syncs queued data to Supabase
3. UI shows online/offline status + "X pending changes" indicator
4. After sync → data is live in Supabase (visible to super admin)

---

## Architecture Overview

```
┌─────────────────────────────────────────────┐
│  RENDERER (React)                           │
│  · Calls syncBridge / gradebookBridge       │
│  · Shows online indicator + sync status     │
│  · useSyncStatus() hook                     │
└──────────────┬──────────────────────────────┘
               │ IPC (contextBridge)
┌──────────────▼──────────────────────────────┐
│  MAIN PROCESS (Electron)                    │
│  · Checks net.isOnline()                    │
│  · If ONLINE  → write to Supabase + cache   │
│  · If OFFLINE → write to SQLite queue       │
│  · SyncEngine → processes queue on reconnect│
└──────────────┬──────────────────────────────┘
               │
       ┌───────┴────────┐
       │                │
  ┌────▼────┐    ┌──────▼──────┐
  │ SQLite  │    │  Supabase   │
  │ (local) │    │  (cloud)    │
  └─────────┘    └─────────────┘
```

---

## Step 1 — Install better-sqlite3

```bash
npm install better-sqlite3
npm install --save-dev @types/better-sqlite3
```

Then in `package.json` → `build` section, add:
```json
"extraResources": [],
"npmRebuild": true,
"buildDependenciesFromSource": false
```

And in electron-builder config, ensure native modules are rebuilt:
```json
"build": {
  "extraMetadata": { "main": "out/main/index.js" },
  "asarUnpack": ["node_modules/better-sqlite3/**/*"]
}
```

---

## Step 2 — Implement `localDb.js`

File: `electron/main/storage/localDb.js`

```js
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
  _db.pragma('journal_mode = WAL')  // better concurrent performance
  _db.pragma('foreign_keys = ON')
  runMigrations(_db)
  return _db
}
```

Call `initDb()` in `electron/main/index.js`:
```js
import { initDb } from './storage/localDb'

app.whenReady().then(() => {
  initDb()                      // ← add this
  registerAllIpcHandlers()
  createMainWindow()
  setupLifecycle()
})
```

---

## Step 3 — Implement `localMigrations.js`

File: `electron/main/storage/localMigrations.js`

```js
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
```

---

## Step 4 — Implement `queueRepository.js`

File: `electron/main/storage/queueRepository.js`

```js
import { getDb } from './localDb'

export function enqueue(opType, payload) {
  const db = getDb()
  const stmt = db.prepare(
    `INSERT INTO sync_queue (op_type, payload) VALUES (?, ?)`
  )
  return stmt.run(opType, JSON.stringify(payload))
}

export function getPendingQueue() {
  return getDb()
    .prepare(`SELECT * FROM sync_queue WHERE status = 'pending' ORDER BY id ASC`)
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

export function getPendingCount() {
  return getDb()
    .prepare(`SELECT COUNT(*) as cnt FROM sync_queue WHERE status='pending'`)
    .get().cnt
}
```

---

## Step 5 — Implement `appStateIpc.js`

File: `electron/main/ipc/appStateIpc.js`

```js
import { net } from 'electron'
import { APP_STATE } from '../../shared/constants/ipcChannels'
import { app } from 'electron'

export function registerAppStateIpc(ipcMain) {
  ipcMain.handle(APP_STATE.GET_ONLINE_STATUS, () => {
    return net.isOnline()
  })

  ipcMain.handle(APP_STATE.GET_APP_VERSION, () => {
    return app.getVersion()
  })
}
```

---

## Step 6 — Implement `syncIpc.js`

File: `electron/main/ipc/syncIpc.js`

```js
import { net } from 'electron'
import { SYNC, GRADEBOOK, ATTENDANCE } from '../../shared/constants/ipcChannels'
import { QUEUE_OP } from '../../shared/constants/syncStatus'
import { getPendingQueue, markSynced, markFailed, getPendingCount } from '../storage/queueRepository'
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../shared/constants/supabaseConfig'  // add this file

let _isSyncing = false

async function processSyncQueue(supabase) {
  if (_isSyncing || !net.isOnline()) return { synced: 0, failed: 0 }
  _isSyncing = true
  const queue = getPendingQueue()
  let synced = 0, failed = 0

  for (const item of queue) {
    try {
      await processOneOp(supabase, item.op_type, item.payload)
      markSynced(item.id)
      synced++
    } catch (e) {
      markFailed(item.id)
      failed++
      console.error(`Sync failed for op ${item.op_type}:`, e.message)
    }
  }
  _isSyncing = false
  return { synced, failed }
}

async function processOneOp(supabase, opType, payload) {
  if (opType === QUEUE_OP.SAVE_COMPONENTS) {
    const { error } = await supabase
      .from('grade_components')
      .upsert(payload.rows, { onConflict: 'class_offering_id,student_id,period' })
    if (error) throw error
  }
  else if (opType === QUEUE_OP.SAVE_ATTENDANCE) {
    // delete-then-insert pattern (matches existing attendanceService)
    const { classOfferingId, period, date, rows } = payload
    await supabase.from('grade_attendance_entries')
      .delete()
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
      .eq('meeting_date', date)
    if (rows.length > 0) {
      const { error } = await supabase.from('grade_attendance_entries').insert(rows)
      if (error) throw error
    }
  }
  else if (opType === QUEUE_OP.SAVE_SETTINGS) {
    const { error } = await supabase
      .from('grade_sheet_settings')
      .upsert(payload, { onConflict: 'class_offering_id' })
    if (error) throw error
  }
  else if (opType === QUEUE_OP.POST_GRADES) {
    // Re-call the full postGrades logic with saved payload
    const { classOfferingId, userId, gradeRows, now } = payload
    await supabase.from('grade_components')
      .update({ status: 'posted', posted_at: now, posted_by: userId })
      .eq('class_offering_id', classOfferingId)
      .eq('period', 'midterm')
    await supabase.from('grade_components')
      .update({ status: 'posted', posted_at: now, posted_by: userId })
      .eq('class_offering_id', classOfferingId)
      .eq('period', 'final')
    const { data: existing } = await supabase.from('grades')
      .select('id, student_id').eq('class_offering_id', classOfferingId)
    const existingMap = {}
    for (const r of (existing ?? [])) existingMap[r.student_id] = r.id
    const toInsert = gradeRows.filter(r => !existingMap[r.studentId])
    const toUpdate = gradeRows.filter(r => existingMap[r.studentId])
      .map(r => ({ id: existingMap[r.studentId], ...r }))
    if (toInsert.length > 0) {
      const { error } = await supabase.from('grades').insert(toInsert)
      if (error) throw error
    }
    if (toUpdate.length > 0) {
      const { error } = await supabase.from('grades').upsert(toUpdate, { onConflict: 'id' })
      if (error) throw error
    }
  }
}

export function registerSyncIpc(ipcMain) {
  // Renderer manually triggers sync
  ipcMain.handle(SYNC.TRIGGER_SYNC, async (_, { supabaseSession }) => {
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    await supabase.auth.setSession(supabaseSession)
    return processSyncQueue(supabase)
  })

  ipcMain.handle(SYNC.GET_QUEUE, () => getPendingQueue())
  ipcMain.handle(SYNC.GET_STATUS, () => ({
    pendingCount: getPendingCount(),
    isSyncing: _isSyncing,
    isOnline: net.isOnline(),
  }))
}
```

---

## Step 7 — Implement `syncBridge.js` and `appStateBridge.js`

File: `electron/preload/bridge/syncBridge.js`
```js
import { ipcRenderer } from 'electron'
import { SYNC } from '../../shared/constants/ipcChannels'

export const syncBridge = {
  triggerSync:   (supabaseSession) => ipcRenderer.invoke(SYNC.TRIGGER_SYNC, { supabaseSession }),
  getQueue:      () => ipcRenderer.invoke(SYNC.GET_QUEUE),
  getStatus:     () => ipcRenderer.invoke(SYNC.GET_STATUS),
}
```

File: `electron/preload/bridge/appStateBridge.js`
```js
import { ipcRenderer } from 'electron'
import { APP_STATE } from '../../shared/constants/ipcChannels'

export const appStateBridge = {
  getOnlineStatus: () => ipcRenderer.invoke(APP_STATE.GET_ONLINE_STATUS),
  getAppVersion:   () => ipcRenderer.invoke(APP_STATE.GET_APP_VERSION),
}
```

Then expose them in `electron/preload/index.js`:
```js
import { contextBridge } from 'electron'
import { syncBridge }     from './bridge/syncBridge'
import { appStateBridge } from './bridge/appStateBridge'
// ... other bridges

contextBridge.exposeInMainWorld('syncBridge',     syncBridge)
contextBridge.exposeInMainWorld('appStateBridge', appStateBridge)
```

---

## Step 8 — Renderer: useSyncStatus Hook

File: `src/hooks/useSyncStatus.js`

```js
import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from './useAuthSession'

export function useSyncStatus() {
  const { session } = useAuthSession()
  const [isOnline, setIsOnline]       = useState(true)
  const [pendingCount, setPendingCount] = useState(0)
  const [isSyncing, setIsSyncing]     = useState(false)
  const [lastSynced, setLastSynced]   = useState(null)

  const refreshStatus = useCallback(async () => {
    if (!window.syncBridge) return
    const s = await window.syncBridge.getStatus()
    setIsOnline(s.isOnline)
    setPendingCount(s.pendingCount)
    setIsSyncing(s.isSyncing)
  }, [])

  const triggerSync = useCallback(async () => {
    if (!window.syncBridge || !session) return
    setIsSyncing(true)
    try {
      await window.syncBridge.triggerSync(session)
      setLastSynced(new Date())
      await refreshStatus()
    } finally {
      setIsSyncing(false)
    }
  }, [session, refreshStatus])

  // Poll every 5 seconds
  useEffect(() => {
    refreshStatus()
    const t = setInterval(async () => {
      await refreshStatus()
      // Auto-sync when back online with pending items
      const s = await window.syncBridge?.getStatus()
      if (s?.isOnline && s?.pendingCount > 0 && !s?.isSyncing) {
        triggerSync()
      }
    }, 5000)
    return () => clearInterval(t)
  }, [refreshStatus, triggerSync])

  return { isOnline, pendingCount, isSyncing, lastSynced, triggerSync }
}
```

---

## Step 9 — Renderer: Offline-Aware Service Wrappers

The key insight: **only wrap WRITE operations** that need offline support. Reads will fail gracefully when offline (show cached or empty state).

Create `src/services/offlineQueue.js`:
```js
// Queues a write operation when offline, executes immediately when online
export async function writeOrQueue(opType, payload, onlineAction) {
  const status = await window.syncBridge?.getStatus()
  if (status?.isOnline !== false) {
    // Online path — execute directly
    return onlineAction()
  }
  // Offline path — queue it
  // Note: queueRepository runs in main process via IPC
  // We signal the main process to enqueue
  await window.syncBridge?.enqueue(opType, payload)
  // Return a "queued" result so UI can show feedback
  return { queued: true }
}
```

Add `enqueue` to `syncBridge` (main process `syncIpc.js`):
```js
// In registerSyncIpc:
ipcMain.handle('sync:enqueue', (_, { opType, payload }) => {
  enqueue(opType, payload)
  return { ok: true }
})
```

---

## Step 10 — Wrap the 4 Critical Write Operations

These are the writes that must work offline (matching `QUEUE_OP` constants):

### 1. Grade Components (Scores)
In `src/features/Gradebook/ComponentScores/services/componentScoresService.js`, wrap the save call:
```js
import { QUEUE_OP } from '@/constants/syncStatus'
import { writeOrQueue } from '@/services/offlineQueue'

export async function saveComponents(classOfferingId, rows) {
  const payload = { classOfferingId, rows }
  return writeOrQueue(
    QUEUE_OP.SAVE_COMPONENTS,
    payload,
    () => supabase.from('grade_components').upsert(rows, { onConflict: 'class_offering_id,student_id,period' })
  )
}
```

### 2. Attendance
In `src/features/Attendance/services/attendanceService.js`, wrap the save:
```js
export async function saveAttendanceEntries(classOfferingId, period, date, rows) {
  return writeOrQueue(
    QUEUE_OP.SAVE_ATTENDANCE,
    { classOfferingId, period, date, rows },
    () => { /* existing delete-then-insert Supabase logic */ }
  )
}
```

### 3. Grade Settings
In `src/features/Gradebook/GradingSettings/services/gradingSettingsService.js`:
```js
export async function saveGradingSettings(classOfferingId, settings) {
  return writeOrQueue(
    QUEUE_OP.SAVE_SETTINGS,
    { class_offering_id: classOfferingId, ...settings },
    () => supabase.from('grade_sheet_settings').upsert({ class_offering_id: classOfferingId, ...settings })
  )
}
```

### 4. Post Grades
In `src/features/GradePosting/services/gradePostingService.js`:
```js
export async function postGrades(classOfferingId, userId, gradeRows) {
  const now = new Date().toISOString()
  return writeOrQueue(
    QUEUE_OP.POST_GRADES,
    { classOfferingId, userId, gradeRows, now },
    () => { /* existing postGrades Supabase logic */ }
  )
}
```

---

## Step 11 — UI: Sync Status Indicator

Add to `TeacherDesktopNavigator.jsx` header:

```jsx
import { useSyncStatus } from '@/hooks/useSyncStatus'

// Inside component:
const { isOnline, pendingCount, isSyncing, triggerSync } = useSyncStatus()

// In the header JSX:
<div className={styles.syncStatus}>
  <span className={`${styles.onlineDot} ${isOnline ? styles.dotOnline : styles.dotOffline}`} />
  {isOnline ? (
    pendingCount > 0
      ? <span className={styles.syncPending} onClick={triggerSync}>
          {isSyncing ? 'Syncing…' : `${pendingCount} pending — click to sync`}
        </span>
      : <span className={styles.syncIdle}>Synced</span>
  ) : (
    <span className={styles.syncOffline}>
      Offline {pendingCount > 0 ? `· ${pendingCount} queued` : ''}
    </span>
  )}
</div>
```

CSS (in `TeacherDesktopNavigator.module.css`):
```css
.syncStatus {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.7rem;
  font-weight: 600;
}
.onlineDot {
  width: 7px; height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}
.dotOnline  { background: #22c55e; }
.dotOffline { background: #ef4444; }
.syncIdle    { color: #9ca3af; }
.syncOffline { color: #ef4444; }
.syncPending { color: #d97706; cursor: pointer; }
.syncPending:hover { text-decoration: underline; }
```

---

## Implementation Order

Do these in sequence — each step depends on the previous:

1. `npm install better-sqlite3` + update `package.json` build config
2. `localDb.js` → `initDb()`
3. `localMigrations.js` → `runMigrations()`
4. `queueRepository.js` → enqueue / getPending / markSynced
5. `appStateIpc.js` → online status
6. `syncIpc.js` → trigger sync, process queue
7. `syncBridge.js` + `appStateBridge.js` → expose to renderer
8. `preload/index.js` → add exposeInMainWorld calls
9. `useSyncStatus.js` hook in renderer
10. Wrap the 4 write services (components, attendance, settings, post)
11. Add sync indicator to header UI
12. Test: disable network → encode grades → re-enable → verify sync

---

## Files to Create / Edit Summary

| File | Action |
|---|---|
| `package.json` | install better-sqlite3, update build config |
| `electron/main/storage/localDb.js` | implement |
| `electron/main/storage/localMigrations.js` | implement |
| `electron/main/storage/queueRepository.js` | implement |
| `electron/main/ipc/appStateIpc.js` | implement |
| `electron/main/ipc/syncIpc.js` | implement |
| `electron/preload/bridge/syncBridge.js` | implement |
| `electron/preload/bridge/appStateBridge.js` | implement |
| `electron/preload/index.js` | add exposeInMainWorld |
| `electron/main/index.js` | add initDb() call |
| `src/hooks/useSyncStatus.js` | create |
| `src/services/offlineQueue.js` | create |
| `src/features/Gradebook/ComponentScores/services/componentScoresService.js` | wrap save |
| `src/features/Attendance/services/attendanceService.js` | wrap save |
| `src/features/Gradebook/GradingSettings/services/gradingSettingsService.js` | wrap save |
| `src/features/GradePosting/services/gradePostingService.js` | wrap postGrades |
| `src/navigation/TeacherDesktopNavigator.jsx` | add sync indicator |
| `src/navigation/TeacherDesktopNavigator.module.css` | add sync styles |

**Total: ~18 files. No existing logic is deleted — only wrapped or extended.**
