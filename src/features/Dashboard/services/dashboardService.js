import { supabase } from '@/config/supabase'

export async function fetchActiveTerm() {
  const { data, error } = await supabase
    .from('academic_terms')
    .select('id, school_year, semester, start_date, end_date, is_locked')
    .eq('is_active', true)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function fetchTeacherRecord(userId) {
  const { data, error } = await supabase
    .from('teachers')
    .select('id, first_name, last_name, employee_no, employment_type')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function fetchClassOfferings(teacherId, termId) {
  const { data, error } = await supabase
    .from('teacher_subject_assignments')
    .select(`
      id,
      subjects ( subject_code, title, credit_units, year_level, semester ),
      programs ( code )
    `)
    .eq('teacher_id', teacherId)
    .eq('term_id', termId)
  if (error) throw error
  return data ?? []
}

// class_offerings and notifications tables do not yet have RLS policies
// for the teacher role — skip querying them to avoid 404 console errors.
// These will be wired up once RLS grants are added in Supabase.

export async function fetchGradeStatusCounts() {
  return { draft: 0, posted: 0, noGrades: 0 }
}

export async function fetchStudentCount() {
  return 0
}

export async function fetchRecentNotifications() {
  return []
}
