export function validatePayload(payload) {
  if (payload === undefined) return
  if (typeof payload !== 'object' && typeof payload !== 'string' && typeof payload !== 'number') {
    throw new Error('IPC payload must be a plain object, string, number, or undefined')
  }
}
