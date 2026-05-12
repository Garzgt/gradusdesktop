import { app } from 'electron'
import { createMainWindow, getMainWindow } from './windowManager'

export function setupLifecycle() {
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (!getMainWindow()) createMainWindow()
  })

  app.on('before-quit', () => {
    // future: flush offline queue before exit
  })
}
