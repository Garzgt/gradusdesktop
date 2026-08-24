import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { applyPermissionPolicy } from './security/permissionPolicy'
import { applyExternalLinkGuard } from './security/externalLinkGuard'

let mainWindow = null

export function createMainWindow() {
  mainWindow = new BrowserWindow({
    width:     1280,
    height:    800,
    minWidth:  970,
    minHeight: 550,
    // Without this, width/height/minWidth/minHeight measure the OUTER window (title bar +
    // native menu bar included) — so the actual web content area ends up smaller than
    // requested, by however tall the native chrome is. This makes them measure the content
    // area itself, matching what the app's own responsive breakpoints actually see.
    useContentSize: true,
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
