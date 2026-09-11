import { useState, useEffect, useMemo, useCallback } from 'react'
import { fetchSavedMeetingDates, fetchAttendanceSummaryEntries, markStudentAttendance, deleteAttendanceForMeeting, moveAttendanceMeetingDate } from '@/features/Attendance/services/attendanceService'
import { getCurrentUserId } from '@/services/currentUser'

// How many meeting columns Excel's ATT sheet rules in per term (D:R for Midterm, U:AI for Final
// Term) — the same pre-ruled-paper idea TARGET_ROW_COUNT applies to the student rows on the
// scores sheet. It's the starting count and the point the remove-column control hides at, not a
// ceiling: a class that meets more than 15 times can add past it.
export const ATT_SLOTS = 15

// Excel's meeting cells hold DEDUCTIONS counted down from 100 (blank = present, 5 = late,
// 10 = absent), while grade_attendance_entries stores the mirror image as points (P=10, L=5,
// A=0). This is the single place that flip happens, so nothing downstream has to think about it.
export function deductionFor(value) {
  if (value === null || value === undefined) return null
  return 10 - Number(value)
}

// The only three deductions the sheet has a meaning for. A teacher typing anything else (a typo,
// a half-remembered "7") snaps to the nearest of them rather than being silently rejected or
// stored as a value no other screen knows how to read.
const VALID_DEDUCTIONS = [0, 5, 10]
export function snapDeduction(raw) {
  const n = Number(raw)
  if (raw === '' || raw === null || raw === undefined || Number.isNaN(n)) return 0
  return VALID_DEDUCTIONS.reduce((best, d) => (Math.abs(d - n) < Math.abs(best - n) ? d : best), 0)
}

// ATT!S = 100 − SUM(D:R) and ATT!AJ = S − SUM(U:AI). Note the Final Term total continues from the
// Midterm total rather than restarting at 100, so deductions accumulate across the whole year —
// that carry-over is why this returns both totals together instead of one per period.
function termTotals(midDeductions, finDeductions) {
  const midterm = 100 - midDeductions
  return { midterm, final: midterm - finDeductions }
}

const draftStorageKey = id => `gradus_att_draft_${id}`
const slotsStorageKey = id => `gradus_att_slots_${id}`
const periodOf = key => (key.startsWith('midterm:') ? 'midterm' : 'final')

/**
 * The ATT sheet behind the Component Scores page's Attendance mode.
 *
 * A new meeting starts life as a DRAFT held here (and mirrored to localStorage, so an unsaved
 * column is still there after a reload): nothing reaches grade_attendance_entries, and no student
 * is notified, until the teacher presses that column's save button. The ordering is the whole
 * point — writing a Present row for the entire roster the moment a date was picked both recorded
 * attendance the teacher hadn't taken yet and messaged every student about it.
 *
 * Meetings already in the database are not drafts: editing one of their cells writes straight
 * through, the way the Attendance tab's encoder has always behaved. A draft is a column being
 * built; a saved meeting is live data being corrected.
 */
export function useAttendanceSheet({ classOfferingId, students, enabled, readOnly }) {
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState(null)
  const [saving, setSaving]   = useState(false)
  const [meetings, setMeetings] = useState({ midterm: [], final: [] })
  // studentId -> { [`${period}:${date}`]: attendance_value } — what's actually in the database.
  const [values, setValues]     = useState({})
  // `${period}:${date}` -> { meetingNumber, values: { studentId: deduction } }. Only students the
  // teacher has actually confirmed appear in `values`; the rest are still unreviewed, which is
  // what lets the sheet tint who's left to go through.
  const [drafts, setDrafts]     = useState({})
  // How many columns each term shows. Purely how the sheet is ruled — no column here means
  // anything until a date is set on it — but it's remembered per class so a teacher who added
  // room for an 18th meeting still has it next time.
  const [slots, setSlots]       = useState({ midterm: ATT_SLOTS, final: ATT_SLOTS })

  useEffect(() => {
    if (!enabled || !classOfferingId) return
    let cancelled = false
    setLoading(true)
    setError(null)

    let restored = {}
    try { restored = JSON.parse(localStorage.getItem(draftStorageKey(classOfferingId)) ?? '{}') } catch { restored = {} }
    try {
      const saved = JSON.parse(localStorage.getItem(slotsStorageKey(classOfferingId)) ?? 'null')
      if (saved) setSlots({ midterm: saved.midterm ?? ATT_SLOTS, final: saved.final ?? ATT_SLOTS })
      else setSlots({ midterm: ATT_SLOTS, final: ATT_SLOTS })
    } catch { setSlots({ midterm: ATT_SLOTS, final: ATT_SLOTS }) }

    Promise.all([
      fetchSavedMeetingDates(classOfferingId, 'midterm'),
      fetchSavedMeetingDates(classOfferingId, 'final'),
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchAttendanceSummaryEntries(classOfferingId, 'final'),
    ])
      .then(([midMeetings, finMeetings, midEntries, finEntries]) => {
        if (cancelled) return
        const map = {}
        for (const [period, entries] of [['midterm', midEntries], ['final', finEntries]]) {
          for (const e of entries) {
            if (!map[e.student_id]) map[e.student_id] = {}
            map[e.student_id][`${period}:${e.meeting_date}`] = Number(e.attendance_value)
          }
        }

        // A restored draft whose date now exists in the database was saved by some other route
        // (the Attendance tab, or another device syncing) — drop it rather than rendering the
        // same day twice, once pending and once real.
        const live = {}
        const merged = { midterm: [...midMeetings], final: [...finMeetings] }
        for (const [key, draft] of Object.entries(restored)) {
          const period = periodOf(key)
          const date = key.slice(key.indexOf(':') + 1)
          if (merged[period].some(m => m.date === date)) continue
          live[key] = draft
          merged[period].push({ date, meetingNumber: draft.meetingNumber, pending: true })
        }
        merged.midterm.sort((a, b) => a.date.localeCompare(b.date))
        merged.final.sort((a, b) => a.date.localeCompare(b.date))

        setMeetings(merged)
        setValues(map)
        setDrafts(live)
      })
      .catch(() => { if (!cancelled) setError('Could not load attendance.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId, enabled])

  // Mirrored on every change — "pending" has to mean the work is still there tomorrow, not just
  // until the window closes.
  useEffect(() => {
    if (!enabled || !classOfferingId) return
    try {
      if (Object.keys(drafts).length === 0) localStorage.removeItem(draftStorageKey(classOfferingId))
      else localStorage.setItem(draftStorageKey(classOfferingId), JSON.stringify(drafts))
    } catch { /* ignore */ }
  }, [drafts, classOfferingId, enabled])

  useEffect(() => {
    if (!enabled || !classOfferingId) return
    try { localStorage.setItem(slotsStorageKey(classOfferingId), JSON.stringify(slots)) } catch { /* ignore */ }
  }, [slots, classOfferingId, enabled])

  const isPending = useCallback((period, date) => Boolean(drafts[`${period}:${date}`]), [drafts])

  const addSlot = useCallback(period => {
    setSlots(prev => ({ ...prev, [period]: (prev[period] ?? ATT_SLOTS) + 1 }))
  }, [])

  // Only ever takes the trailing column, and only while it's empty — a column holding a meeting
  // has real attendance behind it, and dropping that belongs to the right-click menu's delete
  // (which names the date and asks first), not to a control whose job is just ruling the sheet.
  const removeSlot = useCallback(period => {
    setSlots(prev => {
      const count = prev[period] ?? ATT_SLOTS
      const floor = Math.max(1, (meetings[period] ?? []).length)
      if (count <= floor) return prev
      return { ...prev, [period]: count - 1 }
    })
  }, [meetings])

  // The trailing column is free when no meeting has reached it yet.
  const canRemoveSlot = useCallback(
    period => (slots[period] ?? ATT_SLOTS) > Math.max(1, (meetings[period] ?? []).length),
    [slots, meetings]
  )

  // Picking a date only opens a column. Nothing is written and nobody is messaged until save.
  const createMeeting = useCallback((period, dateISO) => {
    if (readOnly || !classOfferingId || !dateISO) return
    const existing = meetings[period] ?? []
    if (existing.some(m => m.date === dateISO)) { setError('That date already has a meeting.'); return }
    const meetingNumber = existing.reduce((max, m) => Math.max(max, Number(m.meetingNumber) || 0), 0) + 1

    setError(null)
    setDrafts(prev => ({ ...prev, [`${period}:${dateISO}`]: { meetingNumber, values: {} } }))
    setMeetings(prev => ({
      ...prev,
      [period]: [...(prev[period] ?? []), { date: dateISO, meetingNumber, pending: true }]
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))
  }, [classOfferingId, meetings, readOnly])

  // One cell. On a draft column this only records the teacher's choice locally; on a saved
  // meeting it writes through immediately, as the Attendance tab always has.
  const setDeduction = useCallback(async (studentId, period, meetingDate, deduction) => {
    if (readOnly || !classOfferingId || !meetingDate) return
    const key = `${period}:${meetingDate}`

    if (drafts[key]) {
      setDrafts(prev => ({
        ...prev,
        [key]: { ...prev[key], values: { ...prev[key].values, [studentId]: deduction } },
      }))
      return
    }

    const meeting = (meetings[period] ?? []).find(m => m.date === meetingDate)
    if (!meeting) return
    const value = 10 - deduction
    setValues(prev => ({ ...prev, [studentId]: { ...(prev[studentId] ?? {}), [key]: value } }))
    setSaving(true)
    setError(null)
    try {
      await markStudentAttendance({
        classOfferingId, studentId, meetingDate, period,
        meetingNumber: meeting.meetingNumber, value, createdBy: getCurrentUserId(),
      })
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }, [classOfferingId, meetings, drafts, readOnly])

  // Commits a draft column: one row per student in the roster, and every notification that goes
  // with them, at this single moment. Students the teacher never touched are written as Present —
  // a blank cell means present on this sheet, and pressing save is the teacher signing off on the
  // whole column. Writing the full roster rather than only the marked students is also what keeps
  // computeAttendancePercent right, since it reads a missing row as an absence.
  const saveMeeting = useCallback(async (period, meetingDate) => {
    if (readOnly || !classOfferingId) return
    const key = `${period}:${meetingDate}`
    const draft = drafts[key]
    if (!draft) return
    const roster = students.filter(s => !s.isPlaceholder)
    if (roster.length === 0) { setError('No students to record attendance for.'); return }

    setSaving(true)
    setError(null)
    try {
      const createdBy = getCurrentUserId()
      await Promise.all(roster.map(s => markStudentAttendance({
        classOfferingId, studentId: s.studentId, meetingDate, period,
        meetingNumber: draft.meetingNumber,
        value: 10 - (draft.values[s.studentId] ?? 0),
        createdBy,
      })))
      setValues(prev => {
        const next = { ...prev }
        for (const s of roster) {
          next[s.studentId] = { ...(next[s.studentId] ?? {}), [key]: 10 - (draft.values[s.studentId] ?? 0) }
        }
        return next
      })
      setMeetings(prev => ({
        ...prev,
        [period]: (prev[period] ?? []).map(m => (
          m.date === meetingDate ? { date: m.date, meetingNumber: m.meetingNumber } : m
        )),
      }))
      setDrafts(prev => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    } catch (e) {
      setError(`Could not save that meeting: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }, [classOfferingId, students, drafts, readOnly])

  // Wipes a whole meeting: every student's row for that date, plus its notification log (so
  // re-adding the same date later notifies from scratch instead of diffing against values that no
  // longer exist). A draft never reached the database, so discarding one is purely local.
  const deleteMeeting = useCallback(async (period, meetingDate) => {
    if (readOnly || !classOfferingId || !meetingDate) return
    const key = `${period}:${meetingDate}`
    const wasPending = Boolean(drafts[key])

    setError(null)
    setMeetings(prev => ({ ...prev, [period]: (prev[period] ?? []).filter(m => m.date !== meetingDate) }))
    setDrafts(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (wasPending) return

    setValues(prev => {
      const next = {}
      for (const [studentId, byKey] of Object.entries(prev)) {
        const copy = { ...byKey }
        delete copy[key]
        next[studentId] = copy
      }
      return next
    })
    setSaving(true)
    try {
      await deleteAttendanceForMeeting(classOfferingId, meetingDate, period)
    } catch (e) {
      setError(`Could not delete that meeting: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }, [classOfferingId, drafts, readOnly])

  // Re-dating a meeting moves every student's existing mark with it — the date is part of each
  // row's identity in grade_attendance_entries, so this is not just relabelling the column. The
  // write is a single in-place UPDATE of meeting_date (see moveAttendanceMeetingDate): rewriting
  // the rows at the new date instead would collide with grade_attendance_entries_unique, since
  // the old rows still hold the same meeting_number until they're deleted. A draft has no rows to
  // move, so re-dating one really is just a relabel.
  const moveMeeting = useCallback(async (period, oldDate, newDate) => {
    if (readOnly || !classOfferingId || !oldDate || !newDate || oldDate === newDate) return
    const existing = meetings[period] ?? []
    if (existing.some(m => m.date === newDate)) { setError('That date already has a meeting.'); return }
    if (!existing.some(m => m.date === oldDate)) return

    const oldKey = `${period}:${oldDate}`
    const newKey = `${period}:${newDate}`
    const wasPending = Boolean(drafts[oldKey])

    setError(null)
    setMeetings(prev => ({
      ...prev,
      [period]: (prev[period] ?? [])
        .map(m => (m.date === oldDate ? { ...m, date: newDate } : m))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))

    if (wasPending) {
      setDrafts(prev => {
        const next = { ...prev }
        next[newKey] = next[oldKey]
        delete next[oldKey]
        return next
      })
      return
    }

    // Snapshotted so a rejected write can put the column back where it was. Without this the
    // sheet would keep showing the move next to its own error message, and only a reload would
    // reveal that nothing had actually changed.
    const prevMeetings = meetings
    const prevValues = values
    setSaving(true)
    setValues(prev => {
      const next = {}
      for (const [studentId, byKey] of Object.entries(prev)) {
        const copy = { ...byKey }
        const v = copy[oldKey]
        delete copy[oldKey]
        if (v !== undefined) copy[newKey] = v
        next[studentId] = copy
      }
      return next
    })
    try {
      await moveAttendanceMeetingDate(classOfferingId, oldDate, newDate, period)
    } catch (e) {
      setMeetings(prevMeetings)
      setValues(prevValues)
      setError(`Could not move that meeting: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }, [classOfferingId, meetings, values, drafts, readOnly])

  /**
   * What one cell holds: its deduction, or null when nobody has recorded anything for that student
   * yet. Null and 0 both render blank (Excel shows a present student as an empty cell) but they
   * are not the same thing — null is "not reviewed", 0 is "confirmed present" — so the sheet
   * tints them apart and only null is left to do.
   */
  const deductionAt = useCallback((studentId, period, meetingDate) => {
    const key = `${period}:${meetingDate}`
    const draft = drafts[key]
    if (draft) return draft.values[studentId] ?? null
    return deductionFor(values[studentId]?.[key])
  }, [drafts, values])

  // Draft columns count toward the totals too, so the teacher sees the effect of what they're
  // entering before committing it.
  const totals = useMemo(() => {
    const acc = {}
    const add = (studentId, period, deduction) => {
      if (!acc[studentId]) acc[studentId] = { midDed: 0, finDed: 0 }
      if (period === 'midterm') acc[studentId].midDed += deduction
      else acc[studentId].finDed += deduction
    }
    for (const [studentId, byKey] of Object.entries(values)) {
      for (const [key, value] of Object.entries(byKey)) {
        if (drafts[key]) continue /* the draft is the newer truth for that column */
        add(studentId, periodOf(key), deductionFor(value) ?? 0)
      }
    }
    for (const [key, draft] of Object.entries(drafts)) {
      for (const [studentId, deduction] of Object.entries(draft.values)) {
        add(studentId, periodOf(key), deduction)
      }
    }
    const out = {}
    for (const [studentId, { midDed, finDed }] of Object.entries(acc)) {
      out[studentId] = termTotals(midDed, finDed)
    }
    return out
  }, [values, drafts])

  return {
    loading, error, saving, meetings, totals, slots,
    isPending, deductionAt, canRemoveSlot,
    createMeeting, setDeduction, saveMeeting, deleteMeeting, moveMeeting, addSlot, removeSlot,
  }
}
