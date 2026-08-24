import { useState, useEffect } from 'react'
import { fetchImportHistory, undoImportBatch, restoreImportBatch } from './services/classRosterService'
import styles from './ImportHistoryPanel.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconFile = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <polyline points="14 2 14 8 20 8"/>
  </svg>
)
const IconX = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)
const IconShield = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatDate(str) {
  return new Date(str).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

// ── Panel ─────────────────────────────────────────────────────────────────────
export default function ImportHistoryPanel({ classOfferingId, onUndone, onClose, readOnly = false }) {
  const [logs, setLogs]           = useState([])
  const [loading, setLoading]     = useState(true)
  const [fetchErr, setFetchErr]   = useState(null)

  // per-row state: 'idle' | 'confirmUndo' | 'confirmRestore' | 'undone' | 'restored'
  const [rowState, setRowState]   = useState({}) // { [logId]: state }
  const [busy, setBusy]           = useState(false)
  const [actionErr, setActionErr] = useState(null)

  useEffect(() => {
    setLoading(true)
    fetchImportHistory(classOfferingId)
      .then(setLogs)
      .catch(e => setFetchErr(e.message))
      .finally(() => setLoading(false))
  }, [classOfferingId])

  function getState(logId) { return rowState[logId] ?? 'idle' }
  function setState(logId, s) { setRowState(prev => ({ ...prev, [logId]: s })) }

  async function handleUndo(log) {
    if (!log.import_batch_id || busy) return
    setBusy(true)
    setActionErr(null)
    try {
      await undoImportBatch(log.import_batch_id)
      setState(log.id, 'undone')
      onUndone()
    } catch (e) {
      setActionErr(e.message)
      setState(log.id, 'idle')
    } finally {
      setBusy(false)
    }
  }

  async function handleRestore(log) {
    if (!log.import_batch_id || busy) return
    setBusy(true)
    setActionErr(null)
    try {
      await restoreImportBatch(log.import_batch_id)
      setState(log.id, 'restored')
      onUndone() // triggers roster refresh
    } catch (e) {
      setActionErr(e.message)
      setState(log.id, 'undone')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.panel}>

      {/* Panel header */}
      <div className={styles.panelHeader}>
        <span className={styles.panelTitle}>Import History</span>
        <button className={styles.closeBtn} onClick={onClose} title="Close"><IconX /></button>
      </div>

      {/* Panel body */}
      <div className={styles.panelBody}>
        {loading && <div className={styles.stateMsg}>Loading history…</div>}

        {!loading && fetchErr && (
          <div className={styles.errMsg}>{fetchErr}</div>
        )}

        {!loading && !fetchErr && logs.length === 0 && (
          <div className={styles.stateMsg}>No imports recorded for this section yet.</div>
        )}

        {!loading && !fetchErr && logs.map(log => {
          const s        = getState(log.id)
          const canUndo  = !readOnly && !!log.import_batch_id && s === 'idle'
          const isUndone = s === 'undone'
          const isRestored = s === 'restored'
          const confirmingUndo    = s === 'confirmUndo'
          const confirmingRestore = s === 'confirmRestore'

          return (
            <div
              key={log.id}
              className={[
                styles.logRow,
                (isUndone) ? styles.logRowUndone : '',
                (confirmingUndo) ? styles.logRowConfirmUndo : '',
                (confirmingRestore) ? styles.logRowConfirmRestore : '',
              ].join(' ')}
            >
              {/* ── Confirm Undo ─────────────────────────────────── */}
              {confirmingUndo && (
                <div className={styles.confirmBar}>
                  <div className={styles.confirmContent}>
                    <span className={styles.confirmText}>
                      Remove <strong>{log.new_count}</strong> students added by this import?
                    </span>
                    <span className={styles.safeNote}>
                      <IconShield />
                      Grades &amp; attendance are preserved — only roster enrollment is removed.
                    </span>
                  </div>
                  <div className={styles.confirmBtns}>
                    <button className={styles.cancelBtn} onClick={() => setState(log.id, 'idle')} disabled={busy}>Cancel</button>
                    <button className={styles.undoConfirmBtn} onClick={() => handleUndo(log)} disabled={busy}>
                      {busy ? 'Undoing…' : 'Confirm Undo'}
                    </button>
                  </div>
                </div>
              )}

              {/* ── Confirm Restore ───────────────────────────────── */}
              {confirmingRestore && (
                <div className={styles.confirmBar}>
                  <div className={styles.confirmContent}>
                    <span className={styles.confirmText}>
                      Restore <strong>{log.new_count}</strong> students from this import back to the roster?
                    </span>
                    <span className={styles.safeNote}>
                      <IconShield />
                      Only students removed by the undo will be restored. Manually removed students are unaffected.
                    </span>
                  </div>
                  <div className={styles.confirmBtns}>
                    <button className={styles.cancelBtn} onClick={() => setState(log.id, 'undone')} disabled={busy}>Cancel</button>
                    <button className={styles.restoreConfirmBtn} onClick={() => handleRestore(log)} disabled={busy}>
                      {busy ? 'Restoring…' : 'Confirm Restore'}
                    </button>
                  </div>
                </div>
              )}

              {/* ── Normal row ───────────────────────────────────── */}
              {!confirmingUndo && !confirmingRestore && (
                <>
                  <span className={styles.fileIcon}><IconFile /></span>
                  <div className={styles.logInfo}>
                    <span className={styles.logFileName}>{log.file_name}</span>
                    <div className={styles.logMeta}>
                      <span>{formatDate(log.created_at)}</span>
                      <span className={styles.dot}>·</span>
                      <span className={styles.addedCount}>{log.new_count} added</span>
                      {log.skipped_count > 0 && (
                        <>
                          <span className={styles.dot}>·</span>
                          <span className={styles.skippedCount}>{log.skipped_count} skipped</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className={styles.logAction}>
                    {isRestored && (
                      <span className={`${styles.statusBadge} ${styles.badgeRestored}`}>Restored</span>
                    )}
                    {isUndone && (
                      <>
                        <span className={`${styles.statusBadge} ${styles.badgeUndone}`}>Undone</span>
                        {!readOnly && (
                          <button
                            className={styles.restoreBtn}
                            onClick={() => setState(log.id, 'confirmRestore')}
                            disabled={busy}
                          >
                            Restore
                          </button>
                        )}
                      </>
                    )}
                    {canUndo && (
                      <button className={styles.undoBtn} onClick={() => setState(log.id, 'confirmUndo')}>
                        Undo Import
                      </button>
                    )}
                    {!log.import_batch_id && !isUndone && !isRestored && (
                      <span className={styles.noUndo} title="Import was created before history tracking">—</span>
                    )}
                  </div>
                </>
              )}
            </div>
          )
        })}

        {actionErr && <div className={styles.errMsg} style={{ margin: '8px 16px' }}>{actionErr}</div>}
      </div>
    </div>
  )
}
