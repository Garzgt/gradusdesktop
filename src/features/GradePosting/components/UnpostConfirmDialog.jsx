import styles from './PostConfirmDialog.module.css'

export default function UnpostConfirmDialog({ totalCount, unposting, onConfirm, onCancel }) {
  return (
    <div className={styles.overlay}>
      <div className={styles.dialog}>
        <div className={styles.header}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#92400e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>
            <polyline points="7 9 12 4 17 9"/>
            <line x1="12" y1="4" x2="12" y2="16"/>
          </svg>
          <span className={styles.title}>Unfinalize Grades</span>
        </div>

        <div className={styles.body}>
          <p className={styles.msg}>
            You are about to unfinalize grades for{' '}
            <strong>{totalCount}</strong> student{totalCount !== 1 ? 's' : ''}.
            Their grades will be hidden from students again, and the grade sheet unlocks so you can make changes.
          </p>
          <p className={styles.note}>
            You'll need to finalize again once you're done fixing whatever needs correcting.
          </p>
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={onCancel} disabled={unposting}>
            Cancel
          </button>
          <button className={styles.confirmBtn} onClick={onConfirm} disabled={unposting}>
            {unposting ? 'Unfinalizing…' : 'Confirm & Unfinalize'}
          </button>
        </div>
      </div>
    </div>
  )
}
