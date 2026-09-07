import { useState, useRef } from 'react'
import { createAndEnrollStudent, enrollStudent, lookupStudentByNumber } from './services/classRosterService'
import styles from './AddStudentModal.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconX = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)
const IconCheck = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)

// ── Modal ─────────────────────────────────────────────────────────────────────
export default function AddStudentModal({ selectedAssignment, activeOfferingId, onAdded, onClose }) {
  const firstRef = useRef(null)

  const [studentNumber, setStudentNumber] = useState('')
  const [lastName, setLastName]           = useState('')
  const [firstName, setFirstName]         = useState('')
  const [middleName, setMiddleName]       = useState('')
  const [sex, setSex]                     = useState('')

  const [adding, setAdding]   = useState(false)
  const [error, setError]     = useState(null)
  const [done, setDone]       = useState(false)
  const [doneMsg, setDoneMsg] = useState('')

  const canSubmit = studentNumber.trim() && lastName.trim() && firstName.trim() && sex

  async function handleAdd(e) {
    e?.preventDefault()
    if (!canSubmit || adding) return
    setAdding(true)
    setError(null)
    try {
      // Try to find the student first — if they exist, just enroll them
      const existing = await lookupStudentByNumber(studentNumber.trim())
      let res
      if (existing) {
        res = await enrollStudent({ classOfferingId: activeOfferingId, studentId: existing.id })
      } else {
        res = await createAndEnrollStudent({
          studentNumber: studentNumber.trim(),
          firstName:     firstName.trim(),
          middleName:    middleName.trim() || null,
          lastName:      lastName.trim(),
          sex,
          programId:       selectedAssignment.program_id,
          yearLevel:       selectedAssignment.subjects?.year_level ?? null,
          classOfferingId: activeOfferingId,
        })
      }
      setDoneMsg(
        `${lastName.trim().toUpperCase()}, ${firstName.trim()} — ` +
        (res.reactivated ? 'restored to active roster.' : 'added to roster.')
      )
      setDone(true)
      onAdded()
    } catch (err) {
      setError(err.message)
    } finally {
      setAdding(false)
    }
  }

  function handleAddAnother() {
    setStudentNumber(''); setLastName(''); setFirstName(''); setMiddleName(''); setSex('')
    setError(null); setDone(false); setDoneMsg('')
    setTimeout(() => firstRef.current?.focus(), 40)
  }

  const sub = selectedAssignment.subjects ?? {}

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget && !adding) onClose() }}>
      <div className={styles.dialog}>

        {/* Header */}
        <div className={styles.dialogHeader}>
          <span className={styles.dialogTitle}>Add Student</span>
          <button className={styles.closeBtn} onClick={onClose} disabled={adding}><IconX /></button>
        </div>

        {/* Subject label */}
        <div className={styles.subjectLabel}>
          <span className={styles.subjectCode}>{sub.subject_code}</span>
          <span className={styles.subjectTitle}>{sub.title}</span>
        </div>

        {/* Body */}
        <div className={styles.dialogBody}>
          {done ? (
            <div className={styles.doneBox}>
              <div className={styles.doneIconWrap}><IconCheck /></div>
              <span className={styles.doneMsg}>{doneMsg}</span>
            </div>
          ) : (
            <form className={styles.form} onSubmit={handleAdd}>
              <div className={styles.formRow}>
                <div className={`${styles.fieldGroup} ${styles.fieldFull}`}>
                  <label className={styles.fieldLabel}>Student Number <span className={styles.req}>*</span></label>
                  <input
                    ref={firstRef}
                    className={styles.input}
                    type="text"
                    value={studentNumber}
                    onChange={e => setStudentNumber(e.target.value)}
                    placeholder="e.g. 2023-00001"
                    disabled={adding}
                    autoFocus
                  />
                </div>
              </div>
              <div className={styles.formRow}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Last Name <span className={styles.req}>*</span></label>
                  <input className={styles.input} type="text" value={lastName} onChange={e => setLastName(e.target.value)} placeholder="Dela Cruz" disabled={adding} />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>First Name <span className={styles.req}>*</span></label>
                  <input className={styles.input} type="text" value={firstName} onChange={e => setFirstName(e.target.value)} placeholder="Juan" disabled={adding} />
                </div>
              </div>
              <div className={styles.formRow}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Middle Name</label>
                  <input className={styles.input} type="text" value={middleName} onChange={e => setMiddleName(e.target.value)} placeholder="Santos (optional)" disabled={adding} />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Gender <span className={styles.req}>*</span></label>
                  <select className={styles.select} value={sex} onChange={e => setSex(e.target.value)} disabled={adding}>
                    <option value="">— Select —</option>
                    <option value="M">Male</option>
                    <option value="F">Female</option>
                  </select>
                </div>
              </div>
              {error && <div className={styles.errBox}>{error}</div>}
            </form>
          )}
        </div>

        {/* Footer */}
        <div className={styles.dialogFooter}>
          {done ? (
            <>
              <button className={styles.btnSecondary} onClick={handleAddAnother}>Add Another</button>
              <button className={styles.btnPrimary} onClick={onClose}>Close</button>
            </>
          ) : (
            <>
              <button className={styles.btnCancel} onClick={onClose} disabled={adding}>Cancel</button>
              <button className={styles.btnPrimary} onClick={handleAdd} disabled={!canSubmit || adding}>
                {adding ? 'Adding…' : 'Add to Roster'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
