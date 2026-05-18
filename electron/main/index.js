import { app } from 'electron'
import { createMainWindow } from './windowManager'
import { setupLifecycle } from './lifecycle'
import { registerAllIpcHandlers } from './ipc/channels'
import { initDb } from './storage/localDb'

app.whenReady().then(() => {
  initDb()
  registerAllIpcHandlers()
  createMainWindow()
  setupLifecycle()
})
