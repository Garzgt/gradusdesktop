// Calls onlineAction() when online; queues via IPC when offline.
// Returns { queued: true } when offline so callers can show feedback.
export async function writeOrQueue(opType, payload, onlineAction) {
  let isOnline = true
  if (window.gradusApi?.sync) {
    try {
      const s = await window.gradusApi.sync.getStatus()
      isOnline = s.isOnline !== false
    } catch { /* assume online if IPC fails */ }
  }

  if (isOnline) {
    return onlineAction()
  }

  if (window.gradusApi?.sync) {
    await window.gradusApi.sync.enqueue(opType, payload)
  }
  return { queued: true }
}
