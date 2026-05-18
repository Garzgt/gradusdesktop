import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { readOrCache } from '@/services/readOrCache'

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
    const queue = await window.gradusApi.sync.getQueue()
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
  const { error } = await supabase
    .from('grade_attendance_entries')
    .delete()
    .eq('class_offering_id', classOfferingId)
    .eq('meeting_date', meetingDate)
    .eq('period', period)
  if (error) throw error
}

export async function fetchAttendanceSummaryEntries(classOfferingId, period) {
  return readOrCache(`att_summary_${classOfferingId}_${period}`, async () => {
    const { data, error } = await supabase
      .from('grade_attendance_entries')
      .select('student_id, attendance_value, meeting_date')
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
    if (error) throw error
    return data ?? []
  })
}
