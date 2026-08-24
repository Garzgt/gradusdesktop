import { getIsOnline } from '@/services/networkStatus'

// Debouncing exists to avoid firing a network request per keystroke while online. Offline,
// a save just goes to the local SQLite queue — there's no network to protect, so waiting
// the full online delay before it even starts is pure, avoidable lag. Use a short delay
// instead, just enough to batch truly-simultaneous clicks/keystrokes into one save.
const OFFLINE_DELAY_MS = 150

export function getAutoSaveDelay(onlineDelayMs) {
  return getIsOnline() ? onlineDelayMs : OFFLINE_DELAY_MS
}
