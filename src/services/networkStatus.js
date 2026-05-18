// Tracks real internet connectivity using Electron's net.isOnline() result.
// Falls back to navigator.onLine before the first IPC status poll.
let _online = navigator.onLine

window.addEventListener('online',  () => { _online = true  })
window.addEventListener('offline', () => { _online = false })

export function getIsOnline()      { return _online }
export function setIsOnline(value) { _online = Boolean(value) }
