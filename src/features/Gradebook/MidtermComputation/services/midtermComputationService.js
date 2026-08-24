import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'
import { getComponentsFromQueue } from '@/features/Gradebook/ComponentScores/services/componentScoresService'

export { fetchActiveStudents }

export async function fetchMidtermBreakdown(classOfferingId) {
  try {
    return await readOrCache(`midterm_breakdown_${classOfferingId}`, async () => {
      const { data, error } = await supabase
        .from('grade_components')
        .select('student_id, quizzes_raw, quizzes_transmuted, quizzes_weighted, activities_raw, activities_transmuted, activities_weighted, attendance_raw, attendance_computed, attendance_weighted, recitation_raw, recitation_transmuted, recitation_weighted, laboratory_raw, laboratory_transmuted, laboratory_weighted, major_exam_raw, major_exam_transmuted, major_exam_weighted, term_grade_numeric, term_grade_label, status, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'midterm')
      if (error) throw error
      return data ?? []
    })
  } catch {
    return getComponentsFromQueue(classOfferingId, 'midterm')
  }
}
