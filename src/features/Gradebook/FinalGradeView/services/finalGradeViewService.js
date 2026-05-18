import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'

export { fetchActiveStudents }

export async function fetchFinalGradeData(classOfferingId) {
  return readOrCache(`final_grade_data_${classOfferingId}`, async () => {
    const [{ data: mid, error: e1 }, { data: fin, error: e2 }] = await Promise.all([
      supabase
        .from('grade_components')
        .select('student_id, term_grade_numeric, attendance_computed, attendance_raw, term_grade_label, status')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'midterm'),
      supabase
        .from('grade_components')
        .select('student_id, term_grade_numeric, attendance_computed, attendance_raw, term_grade_label, status')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'final'),
    ])
    if (e1) throw e1
    if (e2) throw e2
    return { midterm: mid ?? [], final: fin ?? [] }
  })
}
