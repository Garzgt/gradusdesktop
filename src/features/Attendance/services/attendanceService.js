import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { readOrCache } from '@/services/readOrCache'
import { getCurrentUserId } from '@/services/currentUser'
import { getIsOnline } from '@/services/networkStatus'
import { fetchGradingSettings } from '@/features/Gradebook/GradingSettings/services/gradingSettingsService'
import { computeAttendancePercent, recomputeRowWithAttendance } from '@/features/Gradebook/utils/gradeCompute'
import { notifyStudents } from '@/services/notificationService'

export async function fetchActiveStudents(classOfferingId) {
  return readOrCache(`students_${classOfferingId}`, async () => {
    const { data, error } = await supabase
      .from('class_students')
      .select(`
        student_id,
        notify_enabled,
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
      // One flag per student per class (not per period) — whether auto-notify (quizzes,
      // activities, recitation, exam; both Midterm and Final Term) should include them at all.
      notifyEnabled: r.notify_enabled ?? true,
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
        item.op_type === QUEUE_OP.MARK_ATTENDANCE &&
        item.payload.classOfferingId === classOfferingId &&
        item.payload.period === period
      )
      .forEach(item => {
        const { meetingDate, meetingNumber } = item.payload
        if (!seen[meetingDate]) seen[meetingDate] = meetingNumber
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

      // Also clear this meeting's notification log — otherwise recreating a meeting on the same
      // date still diffs against the stale pre-delete values and wrongly reports "no changes,"
      // even though the underlying attendance was wiped and re-entered from scratch.
      const { error: logErr } = await supabase
        .from('attendance_meeting_notifications')
        .delete()
        .eq('class_offering_id', classOfferingId)
        .eq('meeting_date', meetingDate)
        .eq('period', period)
      if (logErr) console.warn('[deleteAttendanceForMeeting] failed to clear notification log (non-fatal):', logErr.message)
    }
  )

  refreshGradeComponentsForAttendance(classOfferingId, period)
  return result
}

// Re-dating a meeting is an UPDATE of meeting_date in place, never a delete-and-reinsert. The
// rows keep their meeting_number, and grade_attendance_entries_unique covers that together with
// (class_offering_id, student_id, period) — so writing fresh rows for the new date while the old
// ones still hold the same meeting number is exactly the collision that constraint exists to
// catch. Updating in place also means there is no window where the day's attendance is deleted
// but not yet rewritten, and created_by/created_at stay as originally recorded.
export async function moveAttendanceMeetingDateOnline({ classOfferingId, oldDate, newDate, period }) {
  // .select() is not for the data — it's the only way to find out how many rows the UPDATE
  // actually touched. Postgres RLS FILTERS rows on UPDATE rather than raising, so a missing
  // UPDATE policy on this table comes back as a perfectly successful call that changed nothing,
  // and the move would look saved until the next reload threw it away.
  const { data: updated, error } = await supabase
    .from('grade_attendance_entries')
    .update({ meeting_date: newDate, updated_at: new Date().toISOString() })
    .eq('class_offering_id', classOfferingId)
    .eq('meeting_date', oldDate)
    .eq('period', period)
    .select('id')
  if (error) throw error
  if (!updated || updated.length === 0) {
    throw new Error('the database rejected the change (no rows were updated — check the UPDATE policy on grade_attendance_entries)')
  }

  // The notification log is keyed by meeting_date too. Left on the old date it would both strand
  // a row for a day that no longer exists AND make the moved meeting look never-notified, so the
  // next edit to any student would re-message the whole class about attendance nobody changed.
  const { error: logErr } = await supabase
    .from('attendance_meeting_notifications')
    .update({ meeting_date: newDate })
    .eq('class_offering_id', classOfferingId)
    .eq('meeting_date', oldDate)
    .eq('period', period)
  if (logErr) console.warn('[moveAttendanceMeetingDate] failed to move notification log (non-fatal):', logErr.message)
}

export async function moveAttendanceMeetingDate(classOfferingId, oldDate, newDate, period) {
  // Same optimistic cache moves the write itself makes, so offline reads stay current
  try {
    const oldKey = `gradus_cache_attendance_${classOfferingId}_${oldDate}_${period}`
    const raw = localStorage.getItem(oldKey)
    if (raw !== null) {
      localStorage.setItem(`gradus_cache_attendance_${classOfferingId}_${newDate}_${period}`, raw)
      localStorage.removeItem(oldKey)
    }
    const datesKey = `gradus_cache_meeting_dates_${classOfferingId}_${period}`
    const datesRaw = localStorage.getItem(datesKey)
    if (datesRaw) {
      const moved = JSON.parse(datesRaw)
        .map(d => (d.date === oldDate ? { ...d, date: newDate } : d))
        .sort((a, b) => a.date.localeCompare(b.date))
      localStorage.setItem(datesKey, JSON.stringify(moved))
    }
    const summaryKey = `gradus_cache_att_summary_${classOfferingId}_${period}`
    const summaryRaw = localStorage.getItem(summaryKey)
    if (summaryRaw) {
      const moved = JSON.parse(summaryRaw).map(e => (e.meeting_date === oldDate ? { ...e, meeting_date: newDate } : e))
      localStorage.setItem(summaryKey, JSON.stringify(moved))
    }
  } catch { /* ignore */ }

  const result = await writeOrQueue(
    QUEUE_OP.MOVE_ATTENDANCE_MEETING,
    { classOfferingId, oldDate, newDate, period },
    () => moveAttendanceMeetingDateOnline({ classOfferingId, oldDate, newDate, period })
  )

  refreshGradeComponentsForAttendance(classOfferingId, period)
  return result
}

const ATT_STATUS_LABELS = { 0: 'Absent', 5: 'Late', 10: 'Present' }

// Best-effort, mirrors notifyGradePosted's class-label lookup exactly. One student, one message —
// replaces the old batched Absent/Late/Present arrays now that marking is per-student and
// immediate instead of a whole-roster "Finalize Attendance" click at the end.
async function notifyOneStudentAttendance(classOfferingId, studentId, meetingDate, value) {
  try {
    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const label = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'
    const formattedDate = new Date(`${meetingDate}T00:00:00`).toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric',
    })
    return await notifyStudents([studentId], {
      notificationType: 'general',
      title: 'Attendance Recorded',
      message: `You were marked ${ATT_STATUS_LABELS[value] ?? 'Present'} for ${label} on ${formattedDate}.`,
      metadata: { class_offering_id: classOfferingId, meeting_date: meetingDate },
    })
  } catch {
    return 0 /* non-fatal, matches notifyGradePosted's own try/catch */
  }
}

// Marks ONE student's attendance and, only if it actually changed since the last time this exact
// student was notified for this exact meeting, sends them a notification immediately — this is
// what replaced the old "mark everyone Present on New Meeting, then click Finalize Attendance to
// notify everyone at once" flow. Scoped to a single student (delete-then-insert just their row)
// rather than the whole-roster replace saveAttendanceForMeeting does, since only one student
// changes per action here. Needs a genuine network read (the notification log) to diff against,
// so — same reasoning as splitGradeRowsForPosting/runScoreNotification — it must run inside the
// online-only writeOrQueue callback, never before writeOrQueue decides online-vs-queue.
// Exported so syncRunner can re-run the exact same sequence once a queued mark goes online.
export async function markStudentAttendanceOnline({ classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy }) {
  const { error: delErr } = await supabase
    .from('grade_attendance_entries')
    .delete()
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
    .eq('meeting_date', meetingDate)
    .eq('period', period)
  if (delErr) throw delErr
  const { error: insErr } = await supabase
    .from('grade_attendance_entries')
    .insert({
      class_offering_id: classOfferingId,
      student_id:        studentId,
      meeting_date:      meetingDate,
      period,
      attendance_value:  value,
      meeting_number:    meetingNumber,
      created_by:        createdBy,
    })
  if (insErr) throw insErr

  const { data: existingLog } = await supabase
    .from('attendance_meeting_notifications')
    .select('notified_value')
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
    .eq('meeting_date', meetingDate)
    .eq('period', period)
    .maybeSingle()
  const prev = existingLog ? Number(existingLog.notified_value) : undefined
  const changed = prev === undefined || prev !== Number(value)

  const { error: logErr } = await supabase
    .from('attendance_meeting_notifications')
    .upsert(
      { class_offering_id: classOfferingId, student_id: studentId, meeting_date: meetingDate, period, notified_value: value, notified_by: createdBy },
      { onConflict: 'class_offering_id,student_id,meeting_date,period' }
    )
  if (logErr) throw logErr

  const notified = changed ? await notifyOneStudentAttendance(classOfferingId, studentId, meetingDate, value) : 0
  return { changed, notified }
}

export async function markStudentAttendance({ classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy }) {
  // Optimistically patch the entries + meeting-dates caches so offline reads stay current
  try {
    const entryCacheKey = `gradus_cache_attendance_${classOfferingId}_${meetingDate}_${period}`
    const raw = localStorage.getItem(entryCacheKey)
    const existing = raw ? JSON.parse(raw) : []
    const idx = existing.findIndex(e => e.student_id === studentId)
    const cachedEntry = { student_id: studentId, attendance_value: value, meeting_number: meetingNumber }
    if (idx >= 0) existing[idx] = cachedEntry
    else existing.push(cachedEntry)
    localStorage.setItem(entryCacheKey, JSON.stringify(existing))
  } catch { /* ignore */ }
  patchAttendanceSummaryCache(classOfferingId, period, meetingDate, [
    { student_id: studentId, attendance_value: value, meeting_date: meetingDate },
  ])
  try {
    const cacheKey = `gradus_cache_meeting_dates_${classOfferingId}_${period}`
    const raw = localStorage.getItem(cacheKey)
    const existing = raw ? JSON.parse(raw) : []
    if (!existing.some(d => d.date === meetingDate)) {
      existing.push({ date: meetingDate, meetingNumber })
      existing.sort((a, b) => a.date.localeCompare(b.date))
      localStorage.setItem(cacheKey, JSON.stringify(existing))
    }
  } catch { /* ignore */ }

  const result = await writeOrQueue(
    QUEUE_OP.MARK_ATTENDANCE,
    { classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy },
    () => markStudentAttendanceOnline({ classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy })
  )

  // Fire-and-forget: keeps the mark itself fast. Runs after writeOrQueue so, online, it sees the
  // just-written DB row; offline, its live-fetch attempt fails and falls back to the att_summary
  // cache — already fresh from patchAttendanceSummaryCache above.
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
    // Single pass in FIFO order: a queued mark for (date, student) overrides an earlier one for
    // that same pair, and a queued delete for a date clears every mark queued for it so far.
    const byDate = {} // meetingDate -> { studentId -> entry }
    for (const item of queue) {
      if (item.payload?.classOfferingId !== classOfferingId || item.payload?.period !== period) continue
      if (item.op_type === QUEUE_OP.MARK_ATTENDANCE) {
        const { meetingDate, studentId, value } = item.payload
        if (!byDate[meetingDate]) byDate[meetingDate] = {}
        byDate[meetingDate][studentId] = { student_id: studentId, attendance_value: value, meeting_date: meetingDate }
      } else if (item.op_type === QUEUE_OP.DELETE_ATTENDANCE_MEETING) {
        delete byDate[item.payload.meetingDate]
      }
    }
    return Object.values(byDate).flatMap(studentsMap => Object.values(studentsMap))
  } catch {
    return []
  }
}
