import { net } from 'electron'
import {
  enqueue,
  getPendingQueue,
  getPendingCount,
  getFailedItems,
  getFailedCount,
  markSynced,
  markFailed,
  retryFailed,
  dismissFailed,
} from '../storage/queueRepository'

let _isSyncing = false

export function registerSyncIpc(ipcMain) {
  ipcMain.handle('sync:enqueue', (_event, { opType, payload, userId }) => {
    enqueue(opType, payload, userId)
    return { ok: true }
  })

  ipcMain.handle('sync:get-queue', (_event, { userId } = {}) => getPendingQueue(userId))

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

  ipcMain.handle('sync:get-status', (_event, { userId } = {}) => ({
    pendingCount: getPendingCount(userId),
    failedCount:  getFailedCount(userId),
    isSyncing:    _isSyncing,
    isOnline:     net.isOnline(),
  }))

  ipcMain.handle('sync:get-failed', (_event, { userId } = {}) => getFailedItems(userId))

  ipcMain.handle('sync:retry-failed', (_event, { id }) => {
    retryFailed(id)
    return { ok: true }
  })

  ipcMain.handle('sync:dismiss-failed', (_event, { id }) => {
    dismissFailed(id)
    return { ok: true }
  })
}
