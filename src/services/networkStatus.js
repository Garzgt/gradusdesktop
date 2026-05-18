// Tracks real internet connectivity using Electron's net.isOnline() result.
// Initialized synchronously from the preload so it's accurate before any component mounts.
let _online = window.gradusApi?.initialOnlineStatus ?? navigator.onLine

window.addEventListener('online',  () => { _online = true  })
window.addEventListener('offline', () => { _online = false })

export function getIsOnline()      { return _online }
export function setIsOnline(value) { _online = Boolean(value) }
