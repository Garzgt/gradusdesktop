import styles from './PostConfirmDialog.module.css'

export default function PostConfirmDialog({ totalCount, incCount, posting, onConfirm, onCancel }) {
  return (
    <div className={styles.overlay}>
      <div className={styles.dialog}>
        <div className={styles.header}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1e3a8a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span className={styles.title}>Finalize Grades</span>
        </div>

        <div className={styles.body}>
          <p className={styles.msg}>
            You are about to finalize grades for{' '}
            <strong>{totalCount}</strong> student{totalCount !== 1 ? 's' : ''}.
            Finalized grades become immediately visible to students.
          </p>
          {incCount > 0 && (
            <div className={styles.warning}>
              <strong>{incCount}</strong> student{incCount !== 1 ? 's have' : ' has'} incomplete (INC) grades and will be finalized as-is.
            </div>
          )}
          <p className={styles.note}>
            Grades cannot be edited after finalizing.
          </p>
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={onCancel} disabled={posting}>
            Cancel
          </button>
          <button className={styles.confirmBtn} onClick={onConfirm} disabled={posting}>
            {posting ? 'Finalizing…' : 'Confirm & Finalize'}
          </button>
        </div>
      </div>
    </div>
  )
}
