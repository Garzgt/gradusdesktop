import { net, app } from 'electron'

export function registerAppStateIpc(ipcMain) {
  ipcMain.handle('app-state:get-online-status', () => net.isOnline())
  ipcMain.handle('app-state:get-version',       () => app.getVersion())
}
