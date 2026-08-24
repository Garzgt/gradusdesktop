import { getCurrentUserId } from '@/services/currentUser'
import { getIsOnline } from '@/services/networkStatus'

// A network interface being "up" (net.isOnline() / navigator.onLine) doesn't mean the actual
// endpoint is reachable — flaky wifi, captive portals, DNS blips, and VPN drops all report
// online while a real fetch still fails. Recognize those failures so they fall back to the
// queue instead of being thrown straight at the caller and lost.
function isNetworkError(err) {
  if (!err) return false
  if (err.name === 'AbortError') return true
  const msg = String(err.message || err).toLowerCase()
  return (
    (err.name === 'TypeError' && msg.includes('fetch')) ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_network') ||
    msg.includes('err_connection')
  )
}

// Calls onlineAction() when online; queues via IPC when offline, or when onlineAction()
// fails for a connectivity reason (the local online flag can be wrong — see isNetworkError
// above). Genuine server-side rejections (validation, RLS, conflicts) are NOT queued — they're
// surfaced to the caller as before, since retrying an invalid write would just fail again.
// Returns { queued: true } when queued so callers can show feedback.
//
// Uses the renderer's already-tracked networkStatus signal (synchronous, no IPC) rather than
// asking the main process via sync:get-status on every single write — that round trip added
// latency to every save for no real benefit, since a wrong answer here is still caught by the
// isNetworkError fallback below.
export async function writeOrQueue(opType, payload, onlineAction) {
  if (getIsOnline()) {
    try {
      return await onlineAction()
    } catch (err) {
      if (!isNetworkError(err)) throw err
      // fall through to queue below
    }
  }

  if (window.gradusApi?.sync) {
    await window.gradusApi.sync.enqueue(opType, payload, getCurrentUserId())
    // The pending-count badge otherwise only refreshes on its 8s poll — without this, a
    // teacher watching the header right after an action sees a stale, pre-action count.
    window.dispatchEvent(new Event('gradus:sync-queue-changed'))
  }
  return { queued: true }
}
