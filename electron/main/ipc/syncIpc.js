import { net } from 'electron'
import {
  enqueue,
  getPendingQueue,
  getPendingCount,
  markSynced,
  markFailed,
} from '../storage/queueRepository'

let _isSyncing = false

export function registerSyncIpc(ipcMain) {
  ipcMain.handle('sync:enqueue', (_event, { opType, payload }) => {
    enqueue(opType, payload)
    return { ok: true }
  })

  ipcMain.handle('sync:get-queue',  () => getPendingQueue())

  ipcMain.handle('sync:mark-synced', (_event, { id }) => {
    markSynced(id)
    return { ok: true }
  })

  ipcMain.handle('sync:mark-failed', (_event, { id }) => {
    markFailed(id)
    return { ok: true }
  })

  ipcMain.handle('sync:set-syncing', (_event, { value }) => {
    _isSyncing = Boolean(value)
    return { ok: true }
  })

  ipcMain.handle('sync:get-status', () => ({
    pendingCount: getPendingCount(),
    isSyncing:   _isSyncing,
    isOnline:    net.isOnline(),
  }))
}
