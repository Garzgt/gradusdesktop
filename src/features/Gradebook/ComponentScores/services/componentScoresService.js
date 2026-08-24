import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { readOrCache } from '@/services/readOrCache'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getCurrentUserId } from '@/services/currentUser'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '@/features/Attendance/services/attendanceService'

export { fetchActiveStudents }

// grade_components is read through several *different* cache keys across the app (this page's
// own grid, Midterm/Final Term breakdown, SOG's term grades, Final Grade, Finalize Grades) — one
// SELECT shape per display. A queued SAVE_COMPONENTS item already carries the full, freshly
// computed rows, so any of those readers can reconstruct from it when their own cache has
// nothing (or something stale) to offer, instead of silently showing 0%/blank data.
export async function getComponentsFromQueue(classOfferingId, period) {
  if (!window.gradusApi?.sync) return []
  try {
    const queue = await window.gradusApi.sync.getQueue(getCurrentUserId())
    let latest = []
    for (const item of queue) {
      if (item.op_type !== QUEUE_OP.SAVE_COMPONENTS) continue
      if (item.payload?.classOfferingId !== classOfferingId || item.payload?.period !== period) continue
      latest = item.payload.rows ?? [] // FIFO order — last match wins
    }
    return latest
  } catch {
    return []
  }
}

export async function fetchComponentScores(classOfferingId, period) {
  try {
    return await readOrCache(`components_${classOfferingId}_${period}`, async () => {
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
  } catch {
    return getComponentsFromQueue(classOfferingId, period)
  }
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

// Every other page's own grade_components-derived cache is patched here too — none of them
// were kept in sync with a score/attendance save before, so Midterm/Final Term Computation,
// SOG, Final Grade, and Finalize Grades would keep showing stale data (or 0% attendance) after
// an offline save until the next successful online fetch on each of those pages individually.
function patchDownstreamCaches(classOfferingId, period, rows) {
  try {
    localStorage.setItem(`gradus_cache_components_${classOfferingId}_${period}`, JSON.stringify(rows))
    localStorage.setItem(
      `gradus_cache_${period === 'midterm' ? 'midterm_breakdown' : 'final_breakdown'}_${classOfferingId}`,
      JSON.stringify(rows)
    )
    localStorage.setItem(`gradus_cache_term_grades_${classOfferingId}_${period}`, JSON.stringify(rows))
  } catch { /* ignore */ }

  // final_grade_data and grade_posting_data are multi-period blobs ({ midterm, final, ... }) —
  // only patch the matching period's slice, and only if a cache already exists (don't
  // fabricate an incomplete blob missing the other period/posted/draftIncentives fields).
  for (const key of [`gradus_cache_final_grade_data_${classOfferingId}`, `gradus_cache_grade_posting_data_${classOfferingId}`]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const cached = JSON.parse(raw)
      cached[period] = rows
      localStorage.setItem(key, JSON.stringify(cached))
    } catch { /* ignore */ }
  }
}

export async function saveComponentScores(classOfferingId, period, rows) {
  patchDownstreamCaches(classOfferingId, period, rows)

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
