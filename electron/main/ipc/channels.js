import { ipcMain } from 'electron'
import { registerAuthIpc }         from './authIpc'
import { registerClassIpc }        from './classIpc'
import { registerAttendanceIpc }   from './attendanceIpc'
import { registerGradebookIpc }    from './gradebookIpc'
import { registerPostingIpc }      from './postingIpc'
import { registerImportIpc }       from './importIpc'
import { registerExportIpc }       from './exportIpc'
import { registerSyncIpc }         from './syncIpc'
import { registerStorageIpc }      from './storageIpc'
import { registerAuditIpc }        from './auditIpc'
import { registerNotificationIpc } from './notificationIpc'
import { registerAppStateIpc }     from './appStateIpc'

export function registerAllIpcHandlers() {
  registerAuthIpc(ipcMain)
  registerClassIpc(ipcMain)
  registerAttendanceIpc(ipcMain)
  registerGradebookIpc(ipcMain)
  registerPostingIpc(ipcMain)
  registerImportIpc(ipcMain)
  registerExportIpc(ipcMain)
  registerSyncIpc(ipcMain)
  registerStorageIpc(ipcMain)
  registerAuditIpc(ipcMain)
  registerNotificationIpc(ipcMain)
  registerAppStateIpc(ipcMain)
}
