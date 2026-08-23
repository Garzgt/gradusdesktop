import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'

export { fetchActiveStudents }

export async function fetchFinalGradeData(classOfferingId) {
  return readOrCache(`final_grade_data_${classOfferingId}`, async () => {
    const [{ data: mid, error: e1 }, { data: fin, error: e2 }, { data: grades, error: e3 }] = await Promise.all([
      supabase
        .from('grade_components')
        .select('student_id, term_grade_numeric, attendance_computed, attendance_raw, term_grade_label, status, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'midterm'),
      supabase
        .from('grade_components')
        .select('student_id, term_grade_numeric, attendance_computed, attendance_raw, term_grade_label, status, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'final'),
      // All grades rows, posted or not — a draft row (status != 'posted') only ever exists to
      // hold the grade-level incentive entered here before the class is formally posted.
      supabase
        .from('grades')
        .select('student_id, status, final_points, equivalent_grade, remarks, incentive_points, midterm_points, final_term_points')
        .eq('class_offering_id', classOfferingId),
    ])
    if (e1) throw e1
    if (e2) throw e2
    if (e3) throw e3
    const posted = (grades ?? []).filter(g => g.status === 'posted')
    const draftIncentives = {}
    for (const g of (grades ?? [])) {
      if (g.status !== 'posted') draftIncentives[g.student_id] = Number(g.incentive_points) || 0
    }
    return { midterm: mid ?? [], final: fin ?? [], posted, draftIncentives }
  })
}

// grades has no unique constraint on (class_offering_id, student_id) to upsert against, so
// look the row up first: update if it exists (refusing if already posted, matching the "locked
// after posting" policy), insert a draft row otherwise. That draft row (status left at its
// default) is later fully overwritten by postGrades when formally posted.
export async function saveGradeIncentive(classOfferingId, studentId, value) {
  const { data: existing, error: fetchErr } = await supabase
    .from('grades')
    .select('id, status')
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
    .maybeSingle()
  if (fetchErr) throw fetchErr

  if (existing) {
    if (existing.status === 'posted') {
      throw new Error('Grades are already posted — grade incentive can no longer be edited here.')
    }
    const { error } = await supabase.from('grades').update({ incentive_points: value }).eq('id', existing.id)
    if (error) throw error
    return
  }

  const { error: insErr } = await supabase
    .from('grades')
    .insert({ class_offering_id: classOfferingId, student_id: studentId, incentive_points: value })
  if (insErr) throw insErr
}
