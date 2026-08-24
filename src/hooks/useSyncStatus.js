import { useState, useEffect, useCallback, useRef } from 'react'
import { processQueueItem } from '@/services/syncRunner'
import { setIsOnline } from '@/services/networkStatus'
import { getCurrentUserId } from '@/services/currentUser'

export function useSyncStatus() {
  const [isOnline,     setIsOnline_state]     = useState(navigator.onLine)
  const [pendingCount, setPendingCount] = useState(0)
  const [failedCount,  setFailedCount]  = useState(0)
  const [isSyncing,    setIsSyncing]    = useState(false)
  const [syncResult,   setSyncResult]   = useState(null)
  const syncingRef  = useRef(false)
  const resultTimer = useRef(null)

  const refreshStatus = useCallback(async () => {
    if (!window.gradusApi?.sync) return
    try {
      const s = await window.gradusApi.sync.getStatus(getCurrentUserId())
      setIsOnline(s.isOnline)
      setIsOnline_state(s.isOnline)
      setPendingCount(s.pendingCount)
      setFailedCount(s.failedCount ?? 0)
    } catch { /* ignore */ }
  }, [])

  const fetchFailedItems = useCallback(async () => {
    if (!window.gradusApi?.sync) return []
    try {
      return await window.gradusApi.sync.getFailed(getCurrentUserId())
    } catch {
      return []
    }
  }, [])

  const retryFailedItem = useCallback(async (id) => {
    if (!window.gradusApi?.sync) return
    await window.gradusApi.sync.retryFailed(id)
    await refreshStatus()
  }, [refreshStatus])

  const dismissFailedItem = useCallback(async (id) => {
    if (!window.gradusApi?.sync) return
    await window.gradusApi.sync.dismissFailed(id)
    await refreshStatus()
  }, [refreshStatus])

  const triggerSync = useCallback(async () => {
    if (!window.gradusApi?.sync || syncingRef.current) return
    syncingRef.current = true
    setIsSyncing(true)
    setSyncResult(null)
    if (resultTimer.current) clearTimeout(resultTimer.current)

    let synced = 0, failed = 0
    try {
      await window.gradusApi.sync.setSyncing(true)
      const queue = await window.gradusApi.sync.getQueue(getCurrentUserId())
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

    function handleQueueChanged() {
      if (!syncingRef.current) refreshStatus()
    }

    window.addEventListener('online',  handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('gradus:sync-queue-changed', handleQueueChanged)

    refreshStatus()
    const interval = setInterval(async () => {
      if (syncingRef.current) return
      try {
        const s = await window.gradusApi.sync.getStatus(getCurrentUserId())
        setIsOnline(s.isOnline)
        setIsOnline_state(s.isOnline)
        setPendingCount(s.pendingCount)
        setFailedCount(s.failedCount ?? 0)
        if (s.isOnline && s.pendingCount > 0) triggerSync()
      } catch { /* ignore */ }
    }, 8000)

    return () => {
      window.removeEventListener('online',  handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('gradus:sync-queue-changed', handleQueueChanged)
      clearInterval(interval)
      if (resultTimer.current) clearTimeout(resultTimer.current)
    }
  }, [refreshStatus, triggerSync])

  return {
    isOnline,
    pendingCount,
    failedCount,
    isSyncing,
    syncResult,
    fetchFailedItems,
    retryFailedItem,
    dismissFailedItem,
  }
}
