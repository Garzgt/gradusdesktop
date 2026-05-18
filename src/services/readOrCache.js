import { getIsOnline } from '@/services/networkStatus'

// Fetches data from Supabase and caches in localStorage.
// When offline, skips the fetch and returns cache directly to avoid console network errors.
// On network failure, returns the cached value if available, otherwise re-throws.
export async function readOrCache(cacheKey, fetcher) {
  const storageKey = `gradus_cache_${cacheKey}`

  if (!getIsOnline()) {
    const cached = localStorage.getItem(storageKey)
    if (cached !== null) {
      try { return JSON.parse(cached) } catch { /* corrupt cache — fall through */ }
    }
    throw new Error('Offline and no cached data available.')
  }

  try {
    const data = await fetcher()
    try {
      localStorage.setItem(storageKey, JSON.stringify(data))
    } catch { /* storage full — ignore */ }
    return data
  } catch (fetchErr) {
    const cached = localStorage.getItem(storageKey)
    if (cached !== null) {
      try { return JSON.parse(cached) } catch { /* corrupt cache — fall through */ }
    }
    throw fetchErr
  }
}
