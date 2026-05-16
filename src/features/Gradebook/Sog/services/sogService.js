import { supabase } from '@/config/supabase'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '@/features/Attendance/services/attendanceService'

export { fetchActiveStudents }

async function fetchTermGrades(classOfferingId, period) {
  const { data, error } = await supabase
    .from('grade_components')
    .select('student_id, term_grade_numeric, term_grade_label')
    .eq('class_offering_id', classOfferingId)
    .eq('period', period)
  if (error) throw error
  return data ?? []
}

export async function fetchSogData(classOfferingId, period) {
  const [students, totalMeetings, entries, gradeRows] = await Promise.all([
    fetchActiveStudents(classOfferingId),
    fetchDistinctMeetingCount(classOfferingId, period),
    fetchAttendanceSummaryEntries(classOfferingId, period),
    fetchTermGrades(classOfferingId, period),
  ])

  const attMap = {}
  for (const e of entries) {
    const sid = e.student_id
    if (!attMap[sid]) attMap[sid] = { p: 0, a: 0, l: 0 }
    const v = Number(e.attendance_value)
    if (v === 10) attMap[sid].p++
    else if (v === 5) attMap[sid].l++
    else attMap[sid].a++
  }

  const gradeMap = {}
  for (const r of gradeRows) {
    gradeMap[r.student_id] = r
  }

  return { students, totalMeetings, attMap, gradeMap }
}
