import { useState } from 'react'
import { hardDeleteRoster } from './services/classRosterService'
import styles from './ClearRosterModal.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconX = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)
const IconAlertTriangle = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
    <line x1="12" y1="9" x2="12" y2="13"/>
    <line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>
)

// ── Modal ─────────────────────────────────────────────────────────────────────
export default function ClearRosterModal({ classOfferingId, sectionCode, studentCount, onCleared, onClose }) {
  const [confirmInput, setConfirmInput] = useState('')
  const [deleting, setDeleting]         = useState(false)
  const [error, setError]               = useState(null)
  const [warnings, setWarnings]         = useState(null)

  const confirmed = confirmInput.trim().toUpperCase() === (sectionCode ?? '').toUpperCase()

  async function handleDelete() {
    if (!confirmed || deleting) return
    setDeleting(true)
    setError(null)
    try {
      const { warnings: w } = await hardDeleteRoster(classOfferingId)
      onCleared()
      if (w.length > 0) {
        // Roster itself is gone, but some related tables didn't accept the delete (likely a
        // missing RLS policy) — keep the dialog open so the teacher sees this wasn't fully clean,
        // instead of silently closing on a "success" that left stale data behind.
        setWarnings(w)
        setDeleting(false)
      } else {
        onClose()
      }
    } catch (err) {
      setError(err.message)
      setDeleting(false)
    }
  }

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget && !deleting) onClose() }}>
      <div className={styles.dialog}>

        {/* Header */}
        <div className={styles.dialogHeader}>
          <div className={styles.headerLeft}>
            <span className={styles.dangerIcon}><IconAlertTriangle /></span>
            <span className={styles.dialogTitle}>Danger Zone</span>
          </div>
          <button className={styles.closeBtn} onClick={onClose} disabled={deleting}><IconX /></button>
        </div>

        {/* Body */}
        <div className={styles.dialogBody}>

          {warnings ? (
            <div className={styles.warningBlock}>
              <p className={styles.warningTitle}>
                Roster cleared, but not everything could be removed
              </p>
              <p>
                The {studentCount} students in <strong>{sectionCode}</strong> were removed from the roster.
                However, {warnings.length} related table{warnings.length !== 1 ? 's' : ''} rejected the delete
                (likely a missing database permission) and still hold old data for this class:
              </p>
              <ul className={styles.warningList}>
                {warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
              <p>Ask your system administrator to grant DELETE permission on these tables, then re-run Clear Roster.</p>
            </div>
          ) : (
            <>
              {/* Warning block */}
              <div className={styles.warningBlock}>
                <p className={styles.warningTitle}>
                  Permanently delete all {studentCount} students from <strong>{sectionCode}</strong>?
                </p>
                <ul className={styles.warningList}>
                  <li>All class enrollment records for this section will be <strong>permanently deleted</strong>, along with scores, attendance, grades, grading settings, and import history.</li>
                  <li>The audit trail (grade audit logs) is kept permanently and is not affected by this action.</li>
                  <li>This is a <strong>hard delete</strong> — it cannot be undone and cannot be restored.</li>
                  <li>Only use this on a freshly imported classlist with no grades or attendance recorded yet.</li>
                </ul>
              </div>

              {/* Type-to-confirm */}
              <div className={styles.confirmField}>
                <label className={styles.confirmLabel}>
                  Type <strong>{sectionCode}</strong> to confirm deletion
                </label>
                <input
                  className={`${styles.confirmInput} ${confirmInput && !confirmed ? styles.confirmInputWrong : ''} ${confirmed ? styles.confirmInputOk : ''}`}
                  type="text"
                  value={confirmInput}
                  onChange={e => setConfirmInput(e.target.value)}
                  placeholder={sectionCode}
                  disabled={deleting}
                  autoFocus
                />
              </div>
            </>
          )}

        </div>

        {error && (
          <div className={styles.errBanner}>
            <strong>Failed:</strong> {error}
          </div>
        )}

        {/* Footer */}
        <div className={styles.dialogFooter}>
          {warnings ? (
            <button className={styles.btnCancel} onClick={onClose}>Close</button>
          ) : (
            <>
              <button className={styles.btnCancel} onClick={onClose} disabled={deleting}>Cancel</button>
              <button
                className={styles.btnDelete}
                onClick={handleDelete}
                disabled={!confirmed || deleting}
              >
                {deleting ? 'Deleting…' : `Delete All ${studentCount} Students`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
