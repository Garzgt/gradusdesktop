const EXPO_PUSH_API = 'https://exp.host/--/api/v2/push/send'

// Runs in the main process (plain Node, no CORS) since Expo's push API isn't built
// to be called from a browser context and doesn't support CORS from the renderer.
export function registerNotificationIpc(ipcMain) {
  ipcMain.handle('notifications:send-push', async (_event, messages) => {
    try {
      const res = await fetch(EXPO_PUSH_API, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(messages),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) console.error('[notificationIpc] Expo push API error:', res.status, body)
      return { success: res.ok, status: res.status, body }
    } catch (err) {
      console.error('[notificationIpc] send-push failed:', err.message)
      return { success: false, error: err.message }
    }
  })
}
