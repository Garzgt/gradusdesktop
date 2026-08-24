import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { readOrCache } from '@/services/readOrCache'
import { getCurrentUserId } from '@/services/currentUser'
import { getIsOnline } from '@/services/networkStatus'
import { fetchGradingSettings } from '@/features/Gradebook/GradingSettings/services/gradingSettingsService'
import { computeAttendancePercent, recomputeRowWithAttendance } from '@/features/Gradebook/utils/gradeCompute'

export async function fetchActiveStudents(classOfferingId) {
  return readOrCache(`students_${classOfferingId}`, async () => {
    const { data, error } = await supabase
      .from('class_students')
      .select(`
        student_id,
        students (
          id,
          student_number,
          first_name,
          middle_name,
          last_name
        )
      `)
      .eq('class_offering_id', classOfferingId)
      .eq('is_active', true)
    if (error) throw error
    const rows = (data ?? []).sort((a, b) => {
      const la = a.students?.last_name ?? ''
      const lb = b.students?.last_name ?? ''
      if (la !== lb) return la.localeCompare(lb)
      return (a.students?.first_name ?? '').localeCompare(b.students?.first_name ?? '')
    })
    return rows.map(r => ({
      studentId:    r.student_id,
      studentNumber: r.students?.student_number ?? '',
      firstName:    r.students?.first_name ?? '',
      middleName:   r.students?.middle_name ?? null,
      lastName:     r.students?.last_name ?? '',
    }))
  })
}

export async function fetchAttendanceSettings(classOfferingId) {
  const { data, error } = await supabase
    .from('grade_sheet_settings')
    .select('total_meetings_midterm, total_meetings_final, weight_attendance')
    .eq('class_offering_id', classOfferingId)
    .maybeSingle()
  if (error) throw error
  return data ?? { total_meetings_midterm: 0, total_meetings_final: 0, weight_attendance: 0 }
}

export async function fetchAttendanceForMeeting(classOfferingId, meetingDate, period) {
  return readOrCache(`attendance_${classOfferingId}_${meetingDate}_${period}`, async () => {
    const { data, error } = await supabase
      .from('grade_attendance_entries')
      .select('student_id, attendance_value, meeting_number')
      .eq('class_offering_id', classOfferingId)
      .eq('meeting_date', meetingDate)
      .eq('period', period)
    if (error) throw error
    return data ?? []
  })
}

// The Summary tab (att_summary_*) caches ALL of a period's entries as one blob, separate from
// the encoder's per-meeting cache (gradus_cache_attendance_*_*_*). Nothing else keeps them in
// sync, so without this, attendance marked or deleted offline via the encoder is invisible on
// the Summary tab until back online — only patch if a cache already exists; don't fabricate a
// partial one from a single meeting.
function patchAttendanceSummaryCache(classOfferingId, period, meetingDate, freshRows) {
  try {
    const summaryCacheKey = `gradus_cache_att_summary_${classOfferingId}_${period}`
    const raw = localStorage.getItem(summaryCacheKey)
    if (!raw) return
    const existing = JSON.parse(raw)
    const kept = existing.filter(e => e.meeting_date !== meetingDate)
    const merged = [
      ...kept,
      ...freshRows.map(r => ({ student_id: r.student_id, attendance_value: r.attendance_value, meeting_date: r.meeting_date })),
    ]
    localStorage.setItem(summaryCacheKey, JSON.stringify(merged))
  } catch { /* ignore */ }
}

// Attendance and grade_components live on completely separate pages/writes — without this,
// the Midterm/Final Term Computation breakdown (and everything reading grade_components) only
// picks up new attendance the next time a teacher happens to also re-save a score, which is
// confusing and easy to miss. Build the current attendance-% map for a period the same way
// Component Scores' live grade column does.
async function buildAttendancePctMap(classOfferingId, period) {
  const sums = {}
  let totalMeetings = 0
  if (period === 'midterm') {
    const [entries, count] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
    ])
    for (const e of entries) sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    totalMeetings = count
  } else {
    const [midE, midN, finE, finN] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
      fetchAttendanceSummaryEntries(classOfferingId, 'final'),
      fetchDistinctMeetingCount(classOfferingId, 'final'),
    ])
    for (const e of [...midE, ...finE]) sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    totalMeetings = midN + finN
  }
  const pcts = {}
  for (const [id, sum] of Object.entries(sums)) pcts[id] = computeAttendancePercent(sum, totalMeetings)
  return pcts
}

// Patches every grade_components-derived cache's rows for this period with a fresh attendance
// slice — same recompute the server-side version below does, just applied to what's already
// cached so the breakdown pages reflect it immediately, offline included.
function patchAttendanceInGradeCaches(classOfferingId, period, pcts, weightAttendance, isLab) {
  const keys = [
    `gradus_cache_components_${classOfferingId}_${period}`,
    `gradus_cache_${period === 'midterm' ? 'midterm_breakdown' : 'final_breakdown'}_${classOfferingId}`,
    `gradus_cache_term_grades_${classOfferingId}_${period}`,
  ]
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const rows = JSON.parse(raw)
      if (!Array.isArray(rows)) continue
      const patched = rows.map(row => {
        const pct = pcts[row.student_id]
        return pct === undefined ? row : recomputeRowWithAttendance(row, pct, weightAttendance, isLab, period)
      })
      localStorage.setItem(key, JSON.stringify(patched))
    } catch { /* ignore */ }
  }

  // final_grade_data / grade_posting_data are multi-period blobs — patch just this period's
  // nested array, only if a cache already exists (don't fabricate an incomplete blob).
  for (const key of [`gradus_cache_final_grade_data_${classOfferingId}`, `gradus_cache_grade_posting_data_${classOfferingId}`]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const cached = JSON.parse(raw)
      if (!Array.isArray(cached[period])) continue
      cached[period] = cached[period].map(row => {
        const pct = pcts[row.student_id]
        return pct === undefined ? row : recomputeRowWithAttendance(row, pct, weightAttendance, isLab, period)
      })
      localStorage.setItem(key, JSON.stringify(cached))
    } catch { /* ignore */ }
  }
}

// The actual server-side recompute — reads each student's currently-saved grade_components row
// for this period (only students who already have one; a student with no scores entered yet
// has nothing to recompute against) and writes back the refreshed attendance-derived fields.
// Only ever called while genuinely online (direct save, or during sync replay once reconnected)
// — never blocks or gets queued itself, since it's a best-effort refresh, not the source of
// truth for the attendance entries themselves (those are queued correctly on their own).
export async function syncGradeComponentsAttendance(classOfferingId, period) {
  try {
    const [pcts, settings, { data: rows, error }] = await Promise.all([
      buildAttendancePctMap(classOfferingId, period),
      fetchGradingSettings(classOfferingId),
      supabase
        .from('grade_components')
        .select('id, student_id, quizzes_weighted, activities_weighted, recitation_weighted, laboratory_weighted, major_exam_weighted')
        .eq('class_offering_id', classOfferingId)
        .eq('period', period),
    ])
    if (error || !rows || rows.length === 0 || !settings) return

    const weightAttendance = Number(settings.weight_attendance) || 0
    const isLab = settings.class_type === 'lab'

    for (const row of rows) {
      const pct = pcts[row.student_id]
      if (pct === undefined) continue
      const patched = recomputeRowWithAttendance(row, pct, weightAttendance, isLab, period)
      await supabase
        .from('grade_components')
        .update({
          attendance_raw:      patched.attendance_raw,
          attendance_computed: patched.attendance_computed,
          attendance_weighted: patched.attendance_weighted,
          term_grade_numeric:  patched.term_grade_numeric,
          term_grade_label:    patched.term_grade_label,
        })
        .eq('id', row.id)
    }
  } catch { /* best-effort — a subsequent score save will still fully recompute everything */ }
}

// Runs the cache patch unconditionally (works offline) and, only when actually online, the
// server-side recompute too — offline, that part is deferred to sync replay (see syncRunner).
async function refreshGradeComponentsForAttendance(classOfferingId, period) {
  try {
    const [pcts, settings] = await Promise.all([
      buildAttendancePctMap(classOfferingId, period),
      fetchGradingSettings(classOfferingId).catch(() => null),
    ])
    if (settings) {
      const weightAttendance = Number(settings.weight_attendance) || 0
      const isLab = settings.class_type === 'lab'
      patchAttendanceInGradeCaches(classOfferingId, period, pcts, weightAttendance, isLab)
    }
  } catch { /* ignore */ }

  if (getIsOnline()) {
    syncGradeComponentsAttendance(classOfferingId, period)
  }
}

// Replace all entries for a given class + date + period in one atomic delete+insert.
export async function saveAttendanceForMeeting({ classOfferingId, meetingDate, period, meetingNumber, entries, createdBy }) {
  const rows = entries.map(e => ({
    class_offering_id: classOfferingId,
    student_id:        e.studentId,
    meeting_date:      meetingDate,
    period,
    attendance_value:  e.attendanceValue,
    meeting_number:    meetingNumber,
    created_by:        createdBy,
  }))

  // Optimistically write entries cache so coming back to this meeting offline shows saved values
  try {
    const entryCacheKey = `gradus_cache_attendance_${classOfferingId}_${meetingDate}_${period}`
    const cachedEntries = rows.map(r => ({
      student_id:       r.student_id,
      attendance_value: r.attendance_value,
      meeting_number:   r.meeting_number,
    }))
    localStorage.setItem(entryCacheKey, JSON.stringify(cachedEntries))
  } catch { /* ignore */ }
  patchAttendanceSummaryCache(classOfferingId, period, meetingDate, rows)

  const result = await writeOrQueue(
    QUEUE_OP.SAVE_ATTENDANCE,
    { classOfferingId, period, meetingDate, rows },
    async () => {
      const { error: delErr } = await supabase
        .from('grade_attendance_entries')
        .delete()
        .eq('class_offering_id', classOfferingId)
        .eq('meeting_date', meetingDate)
        .eq('period', period)
      if (delErr) throw delErr
      if (rows.length === 0) return
      const { error: insErr } = await supabase
        .from('grade_attendance_entries')
        .insert(rows)
      if (insErr) throw insErr
    }
  )

  // Fire-and-forget: keeps the save itself fast. Runs after writeOrQueue so, online, it sees
  // the just-written DB rows; offline, its live-fetch attempt fails and falls back to the
  // att_summary cache — already fresh from patchAttendanceSummaryCache above.
  refreshGradeComponentsForAttendance(classOfferingId, period)

  // Optimistically update the meeting-dates cache so offline reads stay fresh
  const cacheKey = `gradus_cache_meeting_dates_${classOfferingId}_${period}`
  try {
    const raw = localStorage.getItem(cacheKey)
    const existing = raw ? JSON.parse(raw) : []
    if (!existing.some(d => d.date === meetingDate)) {
      existing.push({ date: meetingDate, meetingNumber })
      existing.sort((a, b) => a.date.localeCompare(b.date))
      localStorage.setItem(cacheKey, JSON.stringify(existing))
    }
  } catch { /* ignore */ }

  return result
}

export async function fetchSavedMeetingDates(classOfferingId, period) {
  try {
    return await readOrCache(`meeting_dates_${classOfferingId}_${period}`, async () => {
      const { data, error } = await supabase
        .from('grade_attendance_entries')
        .select('meeting_date, meeting_number')
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (error) throw error
      const map = {}
      for (const e of (data ?? [])) {
        if (!map[e.meeting_date]) map[e.meeting_date] = e.meeting_number
      }
      return Object.entries(map)
        .map(([date, meetingNumber]) => ({ date, meetingNumber }))
        .sort((a, b) => a.date.localeCompare(b.date))
    })
  } catch {
    // No cache and offline — derive dates from the SQLite sync queue
    return getMeetingDatesFromQueue(classOfferingId, period)
  }
}

async function getMeetingDatesFromQueue(classOfferingId, period) {
  if (!window.gradusApi?.sync) return []
  try {
    const queue = await window.gradusApi.sync.getQueue(getCurrentUserId())
    const seen  = {}
    queue
      .filter(item =>
        item.op_type === QUEUE_OP.SAVE_ATTENDANCE &&
        item.payload.classOfferingId === classOfferingId &&
        item.payload.period === period
      )
      .forEach(item => {
        const { meetingDate, rows } = item.payload
        if (!seen[meetingDate] && rows.length > 0) {
          seen[meetingDate] = rows[0].meeting_number ?? Object.keys(seen).length + 1
        }
      })
    return Object.entries(seen)
      .map(([date, meetingNumber]) => ({ date, meetingNumber }))
      .sort((a, b) => a.date.localeCompare(b.date))
  } catch {
    return []
  }
}

export async function fetchDistinctMeetingCount(classOfferingId, period) {
  const dates = await fetchSavedMeetingDates(classOfferingId, period)
  return dates.length
}

export async function deleteAttendanceForMeeting(classOfferingId, meetingDate, period) {
  // Optimistically clear the entries + meeting-dates caches so offline reads stay current
  try {
    localStorage.removeItem(`gradus_cache_attendance_${classOfferingId}_${meetingDate}_${period}`)
    const cacheKey = `gradus_cache_meeting_dates_${classOfferingId}_${period}`
    const raw = localStorage.getItem(cacheKey)
    if (raw) {
      const existing = JSON.parse(raw).filter(d => d.date !== meetingDate)
      localStorage.setItem(cacheKey, JSON.stringify(existing))
    }
  } catch { /* ignore */ }
  patchAttendanceSummaryCache(classOfferingId, period, meetingDate, [])

  const result = await writeOrQueue(
    QUEUE_OP.DELETE_ATTENDANCE_MEETING,
    { classOfferingId, meetingDate, period },
    async () => {
      const { error } = await supabase
        .from('grade_attendance_entries')
        .delete()
        .eq('class_offering_id', classOfferingId)
        .eq('meeting_date', meetingDate)
        .eq('period', period)
      if (error) throw error
    }
  )

  refreshGradeComponentsForAttendance(classOfferingId, period)
  return result
}

// Feeds the Summary tab AND every attendance-derived grade computation (Component Scores'
// live grade column, SOG, Final Grade) — a class whose Summary/Component Scores/SOG tab was
// never opened online before going offline has no att_summary_* cache to fall back on, which
// would otherwise silently compute attendance as 0% for everyone rather than reflecting what
// was actually marked offline. Reconstruct from the local sync queue in that case, same trick
// as fetchSavedMeetingDates below.
export async function fetchAttendanceSummaryEntries(classOfferingId, period) {
  try {
    return await readOrCache(`att_summary_${classOfferingId}_${period}`, async () => {
      const { data, error } = await supabase
        .from('grade_attendance_entries')
        .select('student_id, attendance_value, meeting_date')
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (error) throw error
      return data ?? []
    })
  } catch {
    return getAttendanceEntriesFromQueue(classOfferingId, period)
  }
}

async function getAttendanceEntriesFromQueue(classOfferingId, period) {
  if (!window.gradusApi?.sync) return []
  try {
    const queue = await window.gradusApi.sync.getQueue(getCurrentUserId())
    // Single pass in FIFO order so a queued delete correctly wins over an earlier queued save
    // for the same date, and a later re-save correctly wins over an earlier delete.
    const byDate = {}
    for (const item of queue) {
      if (item.payload?.classOfferingId !== classOfferingId || item.payload?.period !== period) continue
      if (item.op_type === QUEUE_OP.SAVE_ATTENDANCE) {
        byDate[item.payload.meetingDate] = item.payload.rows
      } else if (item.op_type === QUEUE_OP.DELETE_ATTENDANCE_MEETING) {
        delete byDate[item.payload.meetingDate]
      }
    }
    return Object.values(byDate).flat().map(r => ({
      student_id: r.student_id,
      attendance_value: r.attendance_value,
      meeting_date: r.meeting_date,
    }))
  } catch {
    return []
  }
}
