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
    // Chromium paints its own background before the document has one of its own. Left at the
    // default white, that's a bright flash on a dark splash every single launch — matching it to
    // the splash's top colour means the very first frame is already the right blue.
    backgroundColor: '#1e3a8a',
    // Packaged builds get their icon baked into the .exe/.app directly by electron-builder
    // (see build.win/mac/linux.icon in package.json) — build/ isn't shipped in the package, so
    // this path only resolves in dev. Without it, `npm run dev` shows Electron's default icon.
    ...(!app.isPackaged ? { icon: join(__dirname, '../../build/icon.ico') } : {}),
    webPreferences: {
      preload:          join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      sandbox:          false,
    },
  })

  applyPermissionPolicy(mainWindow)
  applyExternalLinkGuard(mainWindow)

  // TEMP DEBUG: forward renderer console.log output into this process's stdout so it shows up
  // in the `npm run dev` terminal instead of only the in-app DevTools console. Remove once the
  // attendance-notify bug hunt is done.
  mainWindow.webContents.on('console-message', (_event, _level, message) => {
    console.log('[renderer]', message)
  })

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
