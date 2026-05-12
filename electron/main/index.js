import { app } from 'electron'
import { createMainWindow } from './windowManager'
import { setupLifecycle } from './lifecycle'
import { registerAllIpcHandlers } from './ipc/channels'

app.whenReady().then(() => {
  registerAllIpcHandlers()
  createMainWindow()
  setupLifecycle()
})
