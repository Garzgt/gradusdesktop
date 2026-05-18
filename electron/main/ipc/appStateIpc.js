import { net, app } from 'electron'

export function registerAppStateIpc(ipcMain) {
  ipcMain.handle('app-state:get-online-status', () => net.isOnline())
  ipcMain.handle('app-state:get-version',       () => app.getVersion())
  // Synchronous channel — preload calls this once before any component mounts
  ipcMain.on('app-state:get-online-sync', (event) => { event.returnValue = net.isOnline() })
}
