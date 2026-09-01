import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchActiveStudents,
  fetchAttendanceForMeeting,
  fetchSavedMeetingDates,
  saveAttendanceForMeeting,
  deleteAttendanceForMeeting,
  finalizeAttendanceMeeting,
} from '../services/attendanceService'
import { getAutoSaveDelay } from '@/services/autoSaveDelay'
import styles from './AttendanceEncoderGrid.module.css'

const TODAY = new Date().toISOString().slice(0, 10)

const ATT_VALUES = { P: 10, L: 5, A: 0 }
const ATT_LABELS = { 10: 'P', 5: 'L', 0: 'A' }

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function formatDateShort(iso) {
  const [, m, d] = iso.split('-')
  return `${MONTHS[parseInt(m, 10) - 1]} ${parseInt(d, 10)}`
}

function fullName(s) {
  if (!s) return '—'
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

const READ_ONLY_MESSAGES = {
  archived:     'Archived class — read-only.',
  'term-locked': 'This term has been locked by an admin — attendance can’t be edited until it’s unlocked.',
  'grade-locked': 'Grades are locked for this class — go to Grading Settings (or Unfinalize) before editing attendance.',
  'not-configured': 'Grading weights don’t total 100% yet — go to Gradebook → Settings and finish configuring them before taking attendance.',
}

export default function AttendanceEncoderGrid({ classOfferingId, userId, readOnly = false, readOnlyReason = null }) {
  const [students, setStudents]           = useState([])
  const [attendanceMap, setAttendanceMap] = useState({})
  const [meetingDate, setMeetingDate]     = useState(TODAY)
  const [period, setPeriod]               = useState('midterm')
  const [meetingNumber, setMeetingNumber] = useState(null)
  const [loadingStudents, setLoadingStudents] = useState(false)
  const [loadingEntries, setLoadingEntries]   = useState(false)
  const [autoSaving, setAutoSaving] = useState(false)
  const [saved, setSaved]           = useState(false)
  const [error, setError]           = useState(null)
  const [selectedIdx, setSelectedIdx]   = useState(null)
  const [savedDates, setSavedDates]     = useState([])
  const [datesRefreshKey, setDatesRefreshKey] = useState(0)
  const [searchQuery, setSearchQuery]   = useState('')
  const [filterValue, setFilterValue]   = useState(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [deleting, setDeleting]           = useState(false)
  const [newConfirm, setNewConfirm]       = useState(false)
  const [finalizeConfirm, setFinalizeConfirm] = useState(false)
  const [finalizing, setFinalizing]           = useState(false)
  const [finalizeNote, setFinalizeNote]       = useState('')

  const gridRef = useRef(null)
  const rowRefs = useRef([])
  const filteredStudentsRef  = useRef([])
  const autoSaveTimer        = useRef(null)
  const latestAttendanceMap  = useRef({})
  const latestStudents       = useRef([])
  const latestMeetingNumber  = useRef(null)
  const savedDatesRef        = useRef([])

  // Load students on offering change
  useEffect(() => {
    if (!classOfferingId) { setStudents([]); setAttendanceMap({}); setSelectedIdx(null); setSearchQuery(''); setFilterValue(null); return }
    let cancelled = false
    setLoadingStudents(true)
    setError(null)
    fetchActiveStudents(classOfferingId)
      .then(data => {
        if (cancelled) return
        setStudents(data)
        setSelectedIdx(null)
        const map = {}
        data.forEach(s => { map[s.studentId] = ATT_VALUES.P })
        setAttendanceMap(map)
      })
      .catch(() => { if (!cancelled) setError('Failed to load students.') })
      .finally(() => { if (!cancelled) setLoadingStudents(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  // Load all saved meeting dates for the current period
  useEffect(() => {
    if (!classOfferingId) { setSavedDates([]); return }
    fetchSavedMeetingDates(classOfferingId, period)
      .then(dates => {
        setSavedDates(dates)
        if (dates.length > 0) {
          setMeetingDate(prev => dates.some(d => d.date === prev) ? prev : dates[dates.length - 1].date)
        }
      })
      .catch(() => {})
  }, [classOfferingId, period, datesRefreshKey])

  // Load existing entries and auto-compute meeting number
  useEffect(() => {
    if (!classOfferingId || students.length === 0) return
    let cancelled = false
    setLoadingEntries(true)
    setError(null)

    async function load() {
      const entries = await fetchAttendanceForMeeting(classOfferingId, meetingDate, period)
      if (cancelled) return

      const map = {}
      students.forEach(s => { map[s.studentId] = ATT_VALUES.P })
      entries.forEach(e => { map[e.student_id] = Number(e.attendance_value) })
      setAttendanceMap(map)

      if (entries.length > 0 && entries[0].meeting_number >= 1) {
        // Date already saved — reuse its meeting number
        setMeetingNumber(entries[0].meeting_number)
      } else {
        // New date — derive meeting number from savedDates ref (avoids re-render loop)
        const dates = savedDatesRef.current
        const savedEntry = dates.find(d => d.date === meetingDate)
        if (!cancelled) setMeetingNumber(savedEntry ? savedEntry.meetingNumber : dates.length + 1)
      }
    }

    load()
      .catch(() => {
        if (cancelled) return
        // Offline: entries can't be loaded — reset map to all-P defaults
        const map = {}
        students.forEach(s => { map[s.studentId] = ATT_VALUES.P })
        setAttendanceMap(map)
        const dates = savedDatesRef.current
        const savedEntry = dates.find(d => d.date === meetingDate)
        setMeetingNumber(savedEntry ? savedEntry.meetingNumber : dates.length + 1)
      })
      .finally(() => { if (!cancelled) setLoadingEntries(false) })

    return () => { cancelled = true }
  }, [classOfferingId, meetingDate, period, students])

  // Keep refs in sync with latest state for use inside setTimeout
  useEffect(() => { latestAttendanceMap.current = attendanceMap }, [attendanceMap])
  useEffect(() => { latestStudents.current = students }, [students])
  useEffect(() => { latestMeetingNumber.current = meetingNumber }, [meetingNumber])
  useEffect(() => { savedDatesRef.current = savedDates }, [savedDates])

  // Clear pending auto-save and confirms when date or period changes
  useEffect(() => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    setDeleteConfirm(false)
    setNewConfirm(false)
    setFinalizeConfirm(false)
    setFinalizeNote('')
  }, [meetingDate, period])

  // Cleanup timer on unmount
  useEffect(() => () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current) }, [])

  // Scroll selected row into view when idx changes via keyboard
  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const doAutoSave = useCallback(async () => {
    const sts = latestStudents.current
    const map = latestAttendanceMap.current
    const mn  = latestMeetingNumber.current
    console.log('[DEBUG doAutoSave] meetingDate:', meetingDate, 'meetingNumber:', mn, 'students:', sts.length, 'attendanceMap:', map)
    if (sts.length === 0 || mn === null || !classOfferingId) {
      console.log('[DEBUG doAutoSave] EARLY RETURN — nothing saved')
      return
    }
    setAutoSaving(true)
    setError(null)
    try {
      const entries = sts.map(s => ({
        studentId: s.studentId,
        attendanceValue: map[s.studentId] ?? ATT_VALUES.P,
      }))
      await saveAttendanceForMeeting({ classOfferingId, meetingDate, period, meetingNumber: mn, entries, createdBy: userId })
      console.log('[DEBUG doAutoSave] saved entries for meetingDate:', meetingDate)
      setSaved(true)
      setDatesRefreshKey(k => k + 1)
      setTimeout(() => setSaved(false), 2500)
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setAutoSaving(false)
    }
  }, [classOfferingId, meetingDate, period, userId])

  function setStudentValue(studentId, value) {
    setAttendanceMap(prev => ({ ...prev, [studentId]: value }))
    setSaved(false)
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(doAutoSave, getAutoSaveDelay(700))
  }

  // Keyboard handler: arrows to navigate, P/A/L to mark attendance
  const handleKeyDown = useCallback((e) => {
    const filtered = filteredStudentsRef.current
    if (filtered.length === 0) return

    const tag = e.target.tagName
    // Don't intercept when typing in an input/select (controls bar)
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0))
    } else if (readOnly) {
      // no marking shortcuts in a read-only (archived) view
    } else if (selectedIdx !== null) {
      const studentId = filtered[selectedIdx]?.studentId
      if (!studentId) return
      if (e.key === 'p' || e.key === 'P') { e.preventDefault(); setStudentValue(studentId, 10) }
      else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); setStudentValue(studentId, 0) }
      else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); setStudentValue(studentId, 5) }
      else if (e.key === 'ArrowRight') {
        e.preventDefault()
        const cycle = [10, 0, 5]
        const cur = attendanceMap[studentId] ?? 10
        const idx = cycle.indexOf(cur)
        setStudentValue(studentId, cycle[(idx + 1) % 3])
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        const cycle = [10, 0, 5]
        const cur = attendanceMap[studentId] ?? 10
        const idx = cycle.indexOf(cur)
        setStudentValue(studentId, cycle[(idx + 2) % 3])
      }
    }
  }, [selectedIdx, attendanceMap, readOnly])

  async function handleDeleteMeeting() {
    if (!classOfferingId || deleting) return
    setDeleting(true)
    setError(null)
    try {
      await deleteAttendanceForMeeting(classOfferingId, meetingDate, period)
      setDeleteConfirm(false)
      setDatesRefreshKey(k => k + 1)
      setMeetingDate(TODAY)
    } catch (e) {
      setError(`Delete failed: ${e.message}`)
    } finally {
      setDeleting(false)
    }
  }

  async function handleFinalizeMeeting() {
    if (!classOfferingId || finalizing) return
    setFinalizing(true)
    setError(null)
    try {
      // Always save the current on-screen state before finalizing — not only when a debounced
      // save (setStudentValue/autoSaveTimer) happens to be pending. A brand-new meeting where
      // every student is left at the default "P" (nothing ever clicked) never schedules that
      // timer at all, so there'd be nothing yet in the DB for finalizeAttendanceMeeting to diff
      // against, and it would wrongly report "no changes" even though nothing was ever saved.
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = null
      }
      await doAutoSave()
      const result = await finalizeAttendanceMeeting({ classOfferingId, meetingDate, period, userId })
      setFinalizeConfirm(false)
      if (result?.queued) {
        setFinalizeNote('Queued — students will be notified once back online.')
      } else {
        const changed = result?.changedCount ?? 0
        const notified = result?.notifiedCount ?? 0
        if (changed === 0) {
          setFinalizeNote('No attendance changes to notify.')
        } else if (notified === 0) {
          setFinalizeNote('Attendance recorded, but 0 students have a linked Mobile account yet.')
        } else if (notified < changed) {
          setFinalizeNote(`Notified ${notified} of ${changed} students (others have no linked Mobile account yet).`)
        } else {
          setFinalizeNote(`Notified ${notified} student${notified === 1 ? '' : 's'}.`)
        }
      }
      setTimeout(() => setFinalizeNote(''), 6000)
    } catch (e) {
      setError(`Finalize failed: ${e.message}`)
    } finally {
      setFinalizing(false)
    }
  }

  async function handleNewConfirm() {
    if (!classOfferingId || latestStudents.current.length === 0) {
      setMeetingDate(TODAY)
      setNewConfirm(false)
      return
    }
    const alreadySaved = savedDates.some(d => d.date === TODAY)
    if (alreadySaved) {
      setMeetingDate(TODAY)
      setNewConfirm(false)
      return
    }
    try {
      const newMeetingNumber = savedDates.length + 1
      const entries = latestStudents.current.map(s => ({
        studentId:       s.studentId,
        attendanceValue: ATT_VALUES.P,
      }))
      await saveAttendanceForMeeting({
        classOfferingId,
        meetingDate: TODAY,
        period,
        meetingNumber: newMeetingNumber,
        entries,
        createdBy: userId,
      })
      setDatesRefreshKey(k => k + 1)
    } catch (e) {
      setError(`Failed to create meeting: ${e.message}`)
    } finally {
      setMeetingDate(TODAY)
      setNewConfirm(false)
    }
  }

  const isSavedMeeting = savedDates.some(d => d.date === meetingDate)

  const _q = searchQuery.trim().toLowerCase()
  const filteredStudents = students.filter(s => {
    if (_q) {
      const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
      if (!name.includes(_q) && !(s.studentNumber ?? '').toLowerCase().includes(_q)) return false
    }
    if (filterValue !== null && (attendanceMap[s.studentId] ?? ATT_VALUES.P) !== filterValue) return false
    return true
  })
  filteredStudentsRef.current = filteredStudents

  const loading = loadingStudents || loadingEntries
  const totalP = students.filter(s => (attendanceMap[s.studentId] ?? ATT_VALUES.P) === 10).length
  const totalL = students.filter(s => (attendanceMap[s.studentId] ?? ATT_VALUES.P) === 5).length
  const totalA = students.filter(s => (attendanceMap[s.studentId] ?? ATT_VALUES.P) === 0).length

  if (!classOfferingId) return null

  return (
    <div className={styles.encoder}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Date</label>
          <input
            type="date"
            className={styles.dateInput}
            value={meetingDate}
            onChange={e => { setMeetingDate(e.target.value); setSaved(false) }}
          />
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Period</label>
          <div className={styles.periodToggle}>
            {['midterm', 'final'].map(p => (
              <button
                key={p}
                className={`${styles.periodBtn} ${period === p ? styles.periodBtnActive : ''}`}
                onClick={() => { setPeriod(p); setSaved(false) }}
              >
                {p === 'midterm' ? 'Midterm' : 'Final'}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Meeting</label>
          <span className={styles.meetingBadge}>
            {meetingNumber === null ? '…' : `#${meetingNumber}`}
          </span>
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Filter</label>
          <div className={styles.attFilterGroup}>
            {[{ v: null, label: 'All' }, { v: 10, label: 'P' }, { v: 0, label: 'A' }, { v: 5, label: 'L' }].map(({ v, label }) => (
              <button
                key={label}
                className={`${styles.attFilterBtn} ${filterValue === v ? styles[`attFilterBtn${label}`] : ''}`}
                onClick={() => { setFilterValue(prev => prev === v ? null : v); setSelectedIdx(null) }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.searchWrap}>
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Search student…"
            value={searchQuery}
            onChange={e => { setSearchQuery(e.target.value); setSelectedIdx(null) }}
          />
          {searchQuery && (
            <button className={styles.searchClear} onClick={() => { setSearchQuery(''); setSelectedIdx(null) }}>×</button>
          )}
        </div>

        {readOnly && readOnlyReason && (
          <span className={styles.lockedBanner}>{READ_ONLY_MESSAGES[readOnlyReason] ?? 'Read-only.'}</span>
        )}

        {error && <span className={styles.errorChip}>{error}</span>}
      </div>

      {/* ── Saved meeting dates ── */}
      <div className={styles.savedDatesBar}>
        <span className={styles.savedDatesLabel}>
          {period === 'midterm' ? 'Midterm' : 'Final'} meetings
        </span>
        {savedDates.length === 0 ? (
          <div className={styles.emptyDatesRow}>
            <span className={styles.savedDatesEmpty}>No meetings saved yet</span>
            {readOnly ? null : !newConfirm ? (
              <button
                className={styles.dateChip}
                onClick={() => { setNewConfirm(true); setDeleteConfirm(false) }}
                title="New meeting (today)"
              >
                + New Meeting
              </button>
            ) : (
              <div className={styles.newConfirmGroup}>
                <span className={styles.newConfirmLabel}>New meeting?</span>
                <button className={styles.deleteCancelBtn} onClick={() => setNewConfirm(false)}>Cancel</button>
                <button className={styles.newConfirmBtn} onClick={handleNewConfirm}>Confirm</button>
              </div>
            )}
          </div>
        ) : (
          <div className={styles.savedDatesScroll}>
            {savedDates.map(({ date, meetingNumber }) => (
              <button
                key={date}
                className={`${styles.dateChip} ${date === meetingDate ? styles.dateChipActive : ''}`}
                onClick={() => { setMeetingDate(date); setNewConfirm(false); setDeleteConfirm(false) }}
                title={date}
              >
                <span className={styles.dateChipNum}>M{meetingNumber}</span>
                <span className={styles.dateChipDate}>{formatDateShort(date)}</span>
              </button>
            ))}
            {readOnly ? null : !newConfirm ? (
              <button
                className={`${styles.dateChip} ${!savedDates.some(d => d.date === meetingDate) ? styles.dateChipNew : styles.dateChipAddNew}`}
                onClick={() => { setNewConfirm(true); setDeleteConfirm(false) }}
                title="New meeting (today)"
              >
                + New
              </button>
            ) : (
              <div className={styles.newConfirmGroup}>
                <span className={styles.newConfirmLabel}>New meeting?</span>
                <button
                  className={styles.deleteCancelBtn}
                  onClick={() => setNewConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  className={styles.newConfirmBtn}
                  onClick={handleNewConfirm}
                >
                  Confirm
                </button>
              </div>
            )}
          </div>
        )}

        {!readOnly && isSavedMeeting && (
          <div className={styles.meetingActionsGroup}>
            {finalizeNote && <span className={styles.finalizedNote}>{finalizeNote}</span>}

            {!finalizeConfirm ? (
              <button
                className={styles.finalizeBtn}
                onClick={() => { setFinalizeConfirm(true); setDeleteConfirm(false) }}
                disabled={finalizing || autoSaving}
                title="Notify all students of their attendance for this date"
              >
                Finalize Attendance
              </button>
            ) : (
              <div className={styles.newConfirmGroup}>
                <span className={styles.newConfirmLabel}>Notify all students of today's attendance?</span>
                <button className={styles.deleteCancelBtn} onClick={() => setFinalizeConfirm(false)} disabled={finalizing}>
                  Cancel
                </button>
                <button className={styles.newConfirmBtn} onClick={handleFinalizeMeeting} disabled={finalizing}>
                  {finalizing ? 'Finalizing…' : 'Confirm'}
                </button>
              </div>
            )}

            {!deleteConfirm ? (
              <button
                className={styles.deleteBtn}
                onClick={() => { setDeleteConfirm(true); setFinalizeConfirm(false) }}
                disabled={deleting || autoSaving}
              >
                Delete Meeting
              </button>
            ) : (
              <div className={styles.deleteConfirmGroup}>
                <span className={styles.deleteConfirmLabel}>Delete this meeting?</span>
                <button
                  className={styles.deleteCancelBtn}
                  onClick={() => setDeleteConfirm(false)}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button
                  className={styles.deleteConfirmBtn}
                  onClick={handleDeleteMeeting}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting…' : 'Yes, Delete'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Grid ── */}
      <div
        ref={gridRef}
        className={styles.gridWrap}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => gridRef.current?.focus()}
      >
        {loading ? (
          <SkeletonRows count={6} />
        ) : students.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No students enrolled</span>
            <span className={styles.emptyMsg}>Import or add students in the Class Roster first.</span>
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No results</span>
            <span className={styles.emptyMsg}>No students match "{searchQuery}".</span>
          </div>
        ) : (
          <>
            <div className={styles.tableHead}>
              <span className={styles.colIdx}>#</span>
              <span className={styles.colNum}>Student No.</span>
              <span className={styles.colName}>Full Name</span>
              <span className={styles.colAtt}>Attendance</span>
              <span className={styles.colHint}>↑↓ ← → P · A · L</span>
            </div>

            {filteredStudents.map((s, i) => {
              const val        = attendanceMap[s.studentId] ?? ATT_VALUES.P
              const isSelected = selectedIdx === i
              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                  onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                >
                  <span className={styles.colIdx}>
                    <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>
                      {i + 1}
                    </span>
                  </span>
                  <span className={styles.colNum}>
                    <span className={styles.studentNo}>{s.studentNumber}</span>
                  </span>
                  <span className={styles.colName}>
                    <span className={styles.studentName}>{fullName(s)}</span>
                  </span>
                  <span className={styles.colAtt}>
                    <div className={styles.attBtnGroup}>
                      {[10, 0, 5].map(v => (
                        <button
                          key={v}
                          className={`${styles.attBtn} ${val === v ? styles[`attBtn${ATT_LABELS[v]}`] : ''}`}
                          onClick={e => { e.stopPropagation(); if (!readOnly) setStudentValue(s.studentId, v) }}
                          disabled={readOnly}
                          title={readOnly ? undefined : (v === 10 ? 'Present (P)' : v === 5 ? 'Late (L)' : 'Absent (A)')}
                        >
                          {ATT_LABELS[v]}
                        </button>
                      ))}
                    </div>
                  </span>
                  <span className={styles.colHint} />
                </div>
              )
            })}

            {/* ── Summary footer ── */}
            <div className={styles.summaryFooter}>
              <span className={styles.summaryItem}>
                <span className={styles.summaryDot} style={{ background: '#15803d' }} />
                <span className={styles.summaryLabel}>Present</span>
                <span className={styles.summaryCount}>{totalP}</span>
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryDot} style={{ background: '#d97706' }} />
                <span className={styles.summaryLabel}>Late</span>
                <span className={styles.summaryCount}>{totalL}</span>
              </span>
              <span className={styles.summaryItem}>
                <span className={styles.summaryDot} style={{ background: '#b91c1c' }} />
                <span className={styles.summaryLabel}>Absent</span>
                <span className={styles.summaryCount}>{totalA}</span>
              </span>
              <span className={styles.summaryTotal}>
                {searchQuery ? `${filteredStudents.length} of ${students.length} students` : `${students.length} students`}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
