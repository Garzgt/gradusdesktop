import { useState } from 'react'
import { updateStudent } from './services/classRosterService'
import styles from './EditStudentModal.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconX = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)

// ── Modal ─────────────────────────────────────────────────────────────────────
export default function EditStudentModal({ student, onSaved, onClose }) {
  const [lastName, setLastName]     = useState(student.last_name ?? '')
  const [firstName, setFirstName]   = useState(student.first_name ?? '')
  const [middleName, setMiddleName] = useState(student.middle_name ?? '')
  const [sex, setSex]               = useState(student.sex ?? '')

  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState(null)

  const canSave = lastName.trim() && firstName.trim() && sex

  // Student No. is intentionally not editable here — it's the global identity key a real student
  // is matched on everywhere (classlist import, other classes' rosters, cross-app records), so
  // "correcting" it here almost always either collides with that same student's own existing
  // record elsewhere (if the new number is right) or silently detaches this record from them (if
  // it isn't). The actual fix for a wrong number is: remove this student, then re-add them with
  // the correct number via Add Student, which looks up and reuses the existing real record.
  async function handleSave() {
    if (!canSave || saving) return
    setSaving(true)
    setError(null)
    try {
      await updateStudent(student.id, {
        firstName:  firstName.trim(),
        middleName: middleName.trim() || null,
        lastName:   lastName.trim(),
        sex,
      })
      onSaved({
        ...student,
        first_name:  firstName.trim(),
        middle_name: middleName.trim() || null,
        last_name:   lastName.trim(),
        sex,
      })
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div className={styles.dialog}>

        {/* Header */}
        <div className={styles.dialogHeader}>
          <span className={styles.dialogTitle}>Edit Student</span>
          <button className={styles.closeBtn} onClick={onClose} disabled={saving}><IconX /></button>
        </div>

        {/* Body */}
        <div className={styles.dialogBody}>

          {/* Student number — read-only; see the comment above handleSave for why */}
          <div className={styles.studentNoRow}>
            <span className={styles.studentNoLabel}>Student No.</span>
            <span className={styles.studentNoValue}>{student.student_number}</span>
          </div>

          <div className={styles.form}>
            <div className={styles.formRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Last Name <span className={styles.req}>*</span></label>
                <input
                  className={styles.input}
                  type="text"
                  value={lastName}
                  onChange={e => setLastName(e.target.value)}
                  disabled={saving}
                  autoFocus
                />
              </div>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>First Name <span className={styles.req}>*</span></label>
                <input
                  className={styles.input}
                  type="text"
                  value={firstName}
                  onChange={e => setFirstName(e.target.value)}
                  disabled={saving}
                />
              </div>
            </div>
            <div className={styles.formRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Middle Name</label>
                <input
                  className={styles.input}
                  type="text"
                  value={middleName}
                  onChange={e => setMiddleName(e.target.value)}
                  placeholder="Optional"
                  disabled={saving}
                />
              </div>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Gender <span className={styles.req}>*</span></label>
                <select
                  className={styles.select}
                  value={sex}
                  onChange={e => setSex(e.target.value)}
                  disabled={saving}
                >
                  <option value="">— Select —</option>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </div>
            </div>

            {error && <div className={styles.errBox}>{error}</div>}
          </div>
        </div>

        {/* Footer */}
        <div className={styles.dialogFooter}>
          <button className={styles.btnCancel} onClick={onClose} disabled={saving}>Cancel</button>
          <button className={styles.btnPrimary} onClick={handleSave} disabled={!canSave || saving}>
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  )
}
