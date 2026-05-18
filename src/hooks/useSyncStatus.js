import { useState, useEffect, useCallback, useRef } from 'react'
import { processQueueItem } from '@/services/syncRunner'
import { setIsOnline } from '@/services/networkStatus'

export function useSyncStatus() {
  const [isOnline,     setIsOnline_state]     = useState(navigator.onLine)
  const [pendingCount, setPendingCount] = useState(0)
  const [isSyncing,    setIsSyncing]    = useState(false)
  const [syncResult,   setSyncResult]   = useState(null)
  const syncingRef  = useRef(false)
  const resultTimer = useRef(null)

  const refreshStatus = useCallback(async () => {
    if (!window.gradusApi?.sync) return
    try {
      const s = await window.gradusApi.sync.getStatus()
      setIsOnline(s.isOnline)
      setIsOnline_state(s.isOnline)
      setPendingCount(s.pendingCount)
    } catch { /* ignore */ }
  }, [])

  const triggerSync = useCallback(async () => {
    if (!window.gradusApi?.sync || syncingRef.current) return
    syncingRef.current = true
    setIsSyncing(true)
    setSyncResult(null)
    if (resultTimer.current) clearTimeout(resultTimer.current)

    let synced = 0, failed = 0
    try {
      await window.gradusApi.sync.setSyncing(true)
      const queue = await window.gradusApi.sync.getQueue()
      for (const item of queue) {
        try {
          await processQueueItem(item)
          await window.gradusApi.sync.markSynced(item.id)
          synced++
        } catch (e) {
          await window.gradusApi.sync.markFailed(item.id)
          failed++
          console.error('[syncRunner] failed:', item.op_type, e.message)
        }
      }
      if (queue.length > 0) {
        setSyncResult({ synced, failed })
        resultTimer.current = setTimeout(() => setSyncResult(null), 4000)
      }
    } catch { /* ignore */ } finally {
      await window.gradusApi.sync.setSyncing(false)
      syncingRef.current = false
      setIsSyncing(false)
      await refreshStatus()
    }
  }, [refreshStatus])

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true)
      setIsOnline_state(true)
      triggerSync()
    }
    function handleOffline() {
      setIsOnline(false)
      setIsOnline_state(false)
      setSyncResult(null)
    }

    window.addEventListener('online',  handleOnline)
    window.addEventListener('offline', handleOffline)

    refreshStatus()
    const interval = setInterval(async () => {
      if (syncingRef.current) return
      try {
        const s = await window.gradusApi.sync.getStatus()
        setIsOnline(s.isOnline)
        setIsOnline_state(s.isOnline)
        setPendingCount(s.pendingCount)
        if (s.isOnline && s.pendingCount > 0) triggerSync()
      } catch { /* ignore */ }
    }, 8000)

    return () => {
      window.removeEventListener('online',  handleOnline)
      window.removeEventListener('offline', handleOffline)
      clearInterval(interval)
      if (resultTimer.current) clearTimeout(resultTimer.current)
    }
  }, [refreshStatus, triggerSync])

  return { isOnline, pendingCount, isSyncing, syncResult }
}
