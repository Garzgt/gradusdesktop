import { app, shell } from 'electron'

export function applyExternalLinkGuard(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (!app.isPackaged && url.startsWith('http://localhost')) return
    event.preventDefault()
  })
}
