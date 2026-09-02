import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchActiveStudents,
  fetchAttendanceForMeeting,
  fetchSavedMeetingDates,
  markStudentAttendance,
  deleteAttendanceForMeeting,
} from '../services/attendanceService'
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
  const [error, setError]           = useState(null)
  const [selectedIdx, setSelectedIdx]   = useState(null)
  const [savedDates, setSavedDates]     = useState([])
  const [datesRefreshKey, setDatesRefreshKey] = useState(0)
  const [entriesRefreshKey, setEntriesRefreshKey] = useState(0)
  const [searchQuery, setSearchQuery]   = useState('')
  const [filterValue, setFilterValue]   = useState(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [deleting, setDeleting]           = useState(false)
  const [newConfirm, setNewConfirm]       = useState(false)
  const [selectMode, setSelectMode]       = useState(false)
  const [checkedIds, setCheckedIds]       = useState(() => new Set())
  const [bulkAction, setBulkAction]       = useState(null)

  const gridRef = useRef(null)
  const rowRefs = useRef([])
  const filteredStudentsRef  = useRef([])
  const latestStudents       = useRef([])
  const latestMeetingNumber  = useRef(null)
  const savedDatesRef        = useRef([])

  // Load students on offering change — students start UNMARKED (no entry in attendanceMap) until
  // each one is individually confirmed; nothing defaults to Present anymore.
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
        setAttendanceMap({})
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

  // Load existing entries and auto-compute meeting number. A date with no saved entries yet
  // (brand-new meeting) starts with an entirely empty attendanceMap — nobody is Present until
  // the teacher actually confirms them.
  useEffect(() => {
    if (!classOfferingId || students.length === 0) return
    let cancelled = false
    setLoadingEntries(true)
    setError(null)

    async function load() {
      const entries = await fetchAttendanceForMeeting(classOfferingId, meetingDate, period)
      if (cancelled) return

      const map = {}
      entries.forEach(e => { map[e.student_id] = Number(e.attendance_value) })
      setAttendanceMap(map)

      if (entries.length > 0 && entries[0].meeting_number >= 1) {
        // Date already has at least one confirmed student — reuse its meeting number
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
        // Offline with no cache — nothing to show, same empty starting point as a new meeting
        setAttendanceMap({})
        const dates = savedDatesRef.current
        const savedEntry = dates.find(d => d.date === meetingDate)
        setMeetingNumber(savedEntry ? savedEntry.meetingNumber : dates.length + 1)
      })
      .finally(() => { if (!cancelled) setLoadingEntries(false) })

    return () => { cancelled = true }
  }, [classOfferingId, meetingDate, period, students, entriesRefreshKey])

  // Keep refs in sync with latest state for use inside async callbacks
  useEffect(() => { latestStudents.current = students }, [students])
  useEffect(() => { latestMeetingNumber.current = meetingNumber }, [meetingNumber])
  useEffect(() => { savedDatesRef.current = savedDates }, [savedDates])

  // Clear pending confirms and any bulk selection when date or period changes — a selection made
  // on one meeting shouldn't silently carry over and get applied to a different one.
  useEffect(() => {
    setDeleteConfirm(false)
    setNewConfirm(false)
    setSelectMode(false)
    setCheckedIds(new Set())
    setBulkAction(null)
  }, [meetingDate, period])

  // Scroll selected row into view when idx changes via keyboard
  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  // Marks one student, saves it, and notifies them immediately (only if it actually changed —
  // see markStudentAttendance's own comment) — this is the single action that replaced the old
  // "everyone defaults to Present, then click Finalize Attendance to notify" flow. Fires the
  // network call in the background (not awaited by the caller) so rapid P/A/L/Enter presses
  // through a whole roster feel instant instead of waiting on a round trip per student.
  const confirmStudent = useCallback((studentId, value) => {
    setAttendanceMap(prev => ({ ...prev, [studentId]: value }))
    setError(null)
    const mn = latestMeetingNumber.current ?? 1
    markStudentAttendance({ classOfferingId, studentId, meetingDate, period, meetingNumber: mn, value, createdBy: userId })
      .then(result => {
        if (!result?.queued) setDatesRefreshKey(k => k + 1)
      })
      .catch(e => setError(`Save failed: ${e.message}`))
  }, [classOfferingId, meetingDate, period, userId])

  function advanceSelection(fromIdx) {
    const filtered = filteredStudentsRef.current
    if (filtered.length === 0) return
    setSelectedIdx(Math.min(fromIdx + 1, filtered.length - 1))
  }

  // Keyboard handler: arrows to navigate, P/A/L/Enter to confirm attendance and advance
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
      if (e.key === 'Enter') { e.preventDefault(); confirmStudent(studentId, ATT_VALUES.P); advanceSelection(selectedIdx) }
      else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); confirmStudent(studentId, ATT_VALUES.P); advanceSelection(selectedIdx) }
      else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); confirmStudent(studentId, ATT_VALUES.A); advanceSelection(selectedIdx) }
      else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); confirmStudent(studentId, ATT_VALUES.L); advanceSelection(selectedIdx) }
    }
  }, [selectedIdx, readOnly, confirmStudent])

  async function handleDeleteMeeting() {
    if (!classOfferingId || deleting) return
    setDeleting(true)
    setError(null)
    try {
      await deleteAttendanceForMeeting(classOfferingId, meetingDate, period)
      setDeleteConfirm(false)
      setDatesRefreshKey(k => k + 1)
      // setMeetingDate(TODAY) below is a no-op (and skips the reload effect) when meetingDate is
      // already TODAY — the common case, since deleting almost always happens on today's own
      // meeting — which is exactly why the marked rows/colors used to stay stuck after deleting.
      // Clear the local state directly instead of relying on a date change to trigger it.
      setAttendanceMap({})
      setSelectedIdx(null)
      setMeetingDate(TODAY)
    } catch (e) {
      setError(`Delete failed: ${e.message}`)
    } finally {
      setDeleting(false)
    }
  }

  // "+ New" just points the encoder at today's date — it no longer writes anything to the
  // database itself. The entry-loading effect above naturally shows an empty (all-unmarked)
  // meeting for a date with no saved rows yet, and a provisional meeting number derived purely
  // from savedDates, same as manually typing a new date into the Date field would.
  function handleNewConfirm() {
    // setMeetingDate(TODAY) alone is a no-op (skips the reload effect) whenever meetingDate is
    // already TODAY — the common case, since this button is specifically "new meeting (today)."
    // Bumping entriesRefreshKey forces that effect to re-run regardless, so it always re-syncs
    // with whatever's actually in the database for today (empty, or already marked) instead of
    // either silently doing nothing or wrongly assuming today must be empty. A dedicated key
    // (not datesRefreshKey, which also bumps after every single mark) so this doesn't flash the
    // loading skeleton on every P/A/L/Enter confirm — only on this deliberate, occasional click.
    setMeetingDate(TODAY)
    setEntriesRefreshKey(k => k + 1)
    setNewConfirm(false)
  }

  const isSavedMeeting = savedDates.some(d => d.date === meetingDate)

  const _q = searchQuery.trim().toLowerCase()
  const filteredStudents = students.filter(s => {
    if (_q) {
      const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
      if (!name.includes(_q) && !(s.studentNumber ?? '').toLowerCase().includes(_q)) return false
    }
    if (filterValue === 'unmarked') {
      if (attendanceMap[s.studentId] !== undefined) return false
    } else if (filterValue !== null && attendanceMap[s.studentId] !== filterValue) {
      return false
    }
    return true
  })
  filteredStudentsRef.current = filteredStudents

  function toggleChecked(studentId) {
    setCheckedIds(prev => {
      const next = new Set(prev)
      if (next.has(studentId)) next.delete(studentId)
      else next.add(studentId)
      return next
    })
  }

  const allFilteredChecked = filteredStudents.length > 0 && filteredStudents.every(s => checkedIds.has(s.studentId))

  function toggleSelectAll() {
    if (allFilteredChecked) {
      setCheckedIds(new Set())
    } else {
      setCheckedIds(new Set(filteredStudents.map(s => s.studentId)))
    }
  }

  // Applies one status to every currently-checked student — goes through the exact same
  // per-student confirmStudent path each individual P/A/L press uses, so a student who's already
  // at that status correctly gets no duplicate notification (see markStudentAttendanceOnline's
  // changed check); only students whose status actually changes get notified.
  function handleBulkConfirm() {
    if (!bulkAction || readOnly) return
    const value = ATT_VALUES[bulkAction]
    for (const id of checkedIds) confirmStudent(id, value)
    setCheckedIds(new Set())
    setBulkAction(null)
    setSelectMode(false)
  }

  const loading = loadingStudents || loadingEntries
  const totalP = students.filter(s => attendanceMap[s.studentId] === 10).length
  const totalL = students.filter(s => attendanceMap[s.studentId] === 5).length
  const totalA = students.filter(s => attendanceMap[s.studentId] === 0).length
  const totalUnmarked = students.filter(s => attendanceMap[s.studentId] === undefined).length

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
            onChange={e => setMeetingDate(e.target.value)}
          />
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Period</label>
          <div className={styles.periodToggle}>
            {['midterm', 'final'].map(p => (
              <button
                key={p}
                className={`${styles.periodBtn} ${period === p ? styles.periodBtnActive : ''}`}
                onClick={() => setPeriod(p)}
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
            {[{ v: null, label: 'All' }, { v: 10, label: 'P' }, { v: 0, label: 'A' }, { v: 5, label: 'L' }, { v: 'unmarked', label: '—' }].map(({ v, label }) => (
              <button
                key={label}
                className={`${styles.attFilterBtn} ${filterValue === v ? styles[`attFilterBtn${label === '—' ? 'Unmarked' : label}`] : ''}`}
                title={label === '—' ? 'Unmarked' : undefined}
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
            {meetingNumber === null ? (
              <span className={styles.savedDatesEmpty}>No meetings saved yet</span>
            ) : (
              // Nothing's actually saved to this date yet (no student confirmed) — show it as a
              // draft chip so the teacher can see they're working on M{n} {date} instead of it
              // looking like nothing happened, matching what a real chip becomes once saved.
              <span className={`${styles.dateChip} ${styles.dateChipDraft}`} title="Not yet saved — mark a student to save this meeting">
                <span className={styles.dateChipNum}>M{meetingNumber}</span>
                <span className={styles.dateChipDate}>{formatDateShort(meetingDate)}</span>
              </span>
            )}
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
            {savedDates.map(({ date, meetingNumber: savedMeetingNumber }) => (
              <button
                key={date}
                className={`${styles.dateChip} ${date === meetingDate ? styles.dateChipActive : ''}`}
                onClick={() => { setMeetingDate(date); setNewConfirm(false); setDeleteConfirm(false) }}
                title={date}
              >
                <span className={styles.dateChipNum}>M{savedMeetingNumber}</span>
                <span className={styles.dateChipDate}>{formatDateShort(date)}</span>
              </button>
            ))}
            {!savedDates.some(d => d.date === meetingDate) && meetingNumber !== null && (
              // Same draft-chip treatment as the empty-list branch above — the meeting currently
              // being viewed hasn't had anyone confirmed yet, so it's not in savedDates at all.
              <span className={`${styles.dateChip} ${styles.dateChipDraft}`} title="Not yet saved — mark a student to save this meeting">
                <span className={styles.dateChipNum}>M{meetingNumber}</span>
                <span className={styles.dateChipDate}>{formatDateShort(meetingDate)}</span>
              </span>
            )}
            {readOnly ? null : !newConfirm ? (
              <button
                className={`${styles.dateChip} ${styles.dateChipAddNew}`}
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

        {!readOnly && students.length > 0 && (
          <div className={styles.meetingActionsGroup}>
            {!selectMode ? (
              <button
                className={styles.selectStudentsBtn}
                onClick={() => { setSelectMode(true); setDeleteConfirm(false) }}
              >
                Select Students
              </button>
            ) : (
              <>
                <span className={styles.selectedCount}>{checkedIds.size} selected</span>
                <button className={styles.selectAllChip} onClick={toggleSelectAll}>
                  {allFilteredChecked ? 'Deselect All' : 'Select All'}
                </button>

                {!bulkAction ? (
                  <div className={styles.bulkBtnGroup}>
                    <button className={styles.bulkBtnP} disabled={checkedIds.size === 0} onClick={() => setBulkAction('P')}>Present</button>
                    <button className={styles.bulkBtnA} disabled={checkedIds.size === 0} onClick={() => setBulkAction('A')}>Absent</button>
                    <button className={styles.bulkBtnL} disabled={checkedIds.size === 0} onClick={() => setBulkAction('L')}>Late</button>
                  </div>
                ) : (
                  <div className={styles.newConfirmGroup}>
                    <span className={styles.newConfirmLabel}>
                      Mark {checkedIds.size} selected student{checkedIds.size === 1 ? '' : 's'} as {bulkAction === 'P' ? 'Present' : bulkAction === 'A' ? 'Absent' : 'Late'}?
                    </span>
                    <button className={styles.deleteCancelBtn} onClick={() => setBulkAction(null)}>Cancel</button>
                    <button className={styles.newConfirmBtn} onClick={handleBulkConfirm}>Confirm</button>
                  </div>
                )}

                <button
                  className={styles.deleteCancelBtn}
                  onClick={() => { setSelectMode(false); setCheckedIds(new Set()); setBulkAction(null) }}
                >
                  Cancel
                </button>
              </>
            )}

            {!selectMode && isSavedMeeting && (
              !deleteConfirm ? (
                <button
                  className={styles.deleteBtn}
                  onClick={() => { setDeleteConfirm(true) }}
                  disabled={deleting}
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
              )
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
              <span className={styles.colIdx}>
                {selectMode ? (
                  <input
                    type="checkbox"
                    className={styles.rowCheckbox}
                    checked={allFilteredChecked}
                    onChange={toggleSelectAll}
                    title="Select all"
                  />
                ) : '#'}
              </span>
              <span className={styles.colNum}>Student No.</span>
              <span className={styles.colName}>Full Name</span>
              <span className={styles.colAtt}>Attendance</span>
              <span className={styles.colHint} title="Arrow keys to navigate — Enter, P, A, or L to confirm and notify">↑↓ · Enter/P/A/L</span>
            </div>

            {filteredStudents.map((s, i) => {
              const val        = attendanceMap[s.studentId]
              const isSelected = selectedIdx === i
              const isChecked  = checkedIds.has(s.studentId)
              const rowStatusClass = val === 10 ? styles.rowPresent : val === 0 ? styles.rowAbsent : val === 5 ? styles.rowLate : ''
              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''} ${rowStatusClass}`}
                  onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                >
                  <span className={styles.colIdx}>
                    {selectMode ? (
                      <input
                        type="checkbox"
                        className={styles.rowCheckbox}
                        checked={isChecked}
                        onClick={e => e.stopPropagation()}
                        onChange={() => toggleChecked(s.studentId)}
                      />
                    ) : (
                      <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>
                        {i + 1}
                      </span>
                    )}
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
                          onClick={e => {
                            e.stopPropagation()
                            if (readOnly) return
                            setSelectedIdx(i)
                            confirmStudent(s.studentId, v)
                            advanceSelection(i)
                          }}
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
              <span className={styles.summaryItem}>
                <span className={styles.summaryDot} style={{ background: '#9ca3af' }} />
                <span className={styles.summaryLabel}>Unmarked</span>
                <span className={styles.summaryCount}>{totalUnmarked}</span>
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
