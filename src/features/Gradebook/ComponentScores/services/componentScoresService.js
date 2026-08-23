import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { readOrCache } from '@/services/readOrCache'
import { QUEUE_OP } from '@/constants/syncStatus'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '@/features/Attendance/services/attendanceService'

export { fetchActiveStudents }

export async function fetchComponentScores(classOfferingId, period) {
  return readOrCache(`components_${classOfferingId}_${period}`, async () => {
    const { data, error } = await supabase
      .from('grade_components')
      .select(`
        student_id,
        q1_score, q2_score, q3_score, q4_score, q5_score,
        a1_score, a2_score, a3_score, a4_score, a5_score,
        recitation_raw, laboratory_raw, major_exam_raw,
        attendance_raw, term_grade_numeric, status, incentive_points
      `)
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
    if (error) throw error
    return data ?? []
  })
}

// Excel formula: score = 100 − (absences×10 + lates×5)
// With stored values P=10,L=5,A=0: score = SUM(values) − meetings×10 + 100
// Final period uses CUMULATIVE score (mid + final deductions from 100)
export async function fetchAttendancePcts(classOfferingId, period) {
  if (period === 'midterm') {
    const [entries, totalMeetings] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
    ])
    const sums = {}
    for (const e of entries) {
      sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    }
    const pcts = {}
    for (const [id, sum] of Object.entries(sums)) {
      pcts[id] = Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
    }
    return { pcts, totalMeetings }
  } else {
    // Final: cumulative across both periods (AJ formula in Excel ATT sheet)
    const [midEntries, midCount, finEntries, finCount] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
      fetchAttendanceSummaryEntries(classOfferingId, 'final'),
      fetchDistinctMeetingCount(classOfferingId, 'final'),
    ])
    const sums = {}
    for (const e of [...midEntries, ...finEntries]) {
      sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    }
    const totalMeetings = midCount + finCount
    const pcts = {}
    for (const [id, sum] of Object.entries(sums)) {
      pcts[id] = Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
    }
    return { pcts, totalMeetings }
  }
}

export async function saveComponentScores(classOfferingId, period, rows) {
  // Optimistically update component scores cache so offline reads stay current
  try {
    const cacheKey = `gradus_cache_components_${classOfferingId}_${period}`
    localStorage.setItem(cacheKey, JSON.stringify(rows))
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_COMPONENTS,
    { classOfferingId, period, rows },
    async () => {
      const { error: delErr } = await supabase
        .from('grade_components')
        .delete()
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (delErr) throw delErr
      if (rows.length === 0) return
      const { error: insErr } = await supabase
        .from('grade_components')
        .insert(rows)
      if (insErr) throw insErr
    }
  )
}
