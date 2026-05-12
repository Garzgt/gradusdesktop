import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { applyPermissionPolicy } from './security/permissionPolicy'
import { applyExternalLinkGuard } from './security/externalLinkGuard'

let mainWindow = null

export function createMainWindow() {
  mainWindow = new BrowserWindow({
    width:     1280,
    height:    800,
    minWidth:  900,
    minHeight: 600,
    title:     'GRADUS Teacher',
    show:      false,
    webPreferences: {
      preload:          join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      sandbox:          false,
    },
  })

  applyPermissionPolicy(mainWindow)
  applyExternalLinkGuard(mainWindow)

  mainWindow.once('ready-to-show', () => mainWindow.show())

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

export function getMainWindow() {
  return mainWindow
}
