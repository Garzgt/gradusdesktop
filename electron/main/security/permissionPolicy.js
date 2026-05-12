const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-write'])

export function applyPermissionPolicy(win) {
  win.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission))
  })
}
