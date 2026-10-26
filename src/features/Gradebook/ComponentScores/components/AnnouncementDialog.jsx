import { useState } from 'react'
import styles from './AnnouncementDialog.module.css'

function UsersIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

// students: the real roster. selectedIds: Set<studentId> captured by ComponentScoresPage's
// announcement-select mode before this dialog ever opens — this component only composes the
// text, it doesn't let the teacher change who's selected (they'd reopen the checkbox mode for
// that). Deliberately shows just a count, not every name — the picker screen is where the
// teacher already confirmed who's included; repeating the full roster here is noise, not a
// second confirmation, and stops scaling the moment a class is larger than a handful of names.
export default function AnnouncementDialog({ students, selectedIds, sending, error, onSend, onCancel }) {
  const [text, setText] = useState('')
  const count = students.filter(s => selectedIds.has(s.studentId)).length

  return (
    <div className={styles.overlay}>
      <div className={styles.dialog}>
        <div className={styles.header}>
          <span className={styles.headerIcon}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
          </span>
          <div className={styles.headerText}>
            <span className={styles.title}>New Announcement</span>
            <span className={styles.subtitle}>A one-off message, separate from grade notifications</span>
          </div>
        </div>

        <div className={styles.body}>
          {count === 0 ? (
            <p className={styles.empty}>No students were selected — cancel and check some students first.</p>
          ) : (
            <span className={styles.recipientPill}>
              <UsersIcon />
              Sending to {count} student{count === 1 ? '' : 's'}
            </span>
          )}

          <label className={styles.fieldLabel} htmlFor="announcement-text">Message</label>
          <textarea
            id="announcement-text"
            className={styles.textarea}
            placeholder="Type your announcement…"
            value={text}
            onChange={e => setText(e.target.value)}
            disabled={sending}
            autoFocus
          />
          {error && <p className={styles.error}>{error}</p>}
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={onCancel} disabled={sending}>
            Cancel
          </button>
          <button
            className={styles.sendBtn}
            onClick={() => onSend(text)}
            disabled={sending || !text.trim() || count === 0}
          >
            {sending ? 'Sending…' : `Send to ${count}`}
          </button>
        </div>
      </div>
    </div>
  )
}
