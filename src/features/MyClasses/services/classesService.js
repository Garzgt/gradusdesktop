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
    .select('id, first_name, last_name, employee_no')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function fetchArchivedTerms(teacherId) {
  // Get all term_ids this teacher has assignments in
  const { data: rows, error: e1 } = await supabase
    .from('teacher_subject_assignments')
    .select('term_id')
    .eq('teacher_id', teacherId)
  if (e1) throw e1

  const termIds = [...new Set((rows ?? []).map(r => r.term_id))]
  if (termIds.length === 0) return []

  const { data, error: e2 } = await supabase
    .from('academic_terms')
    .select('id, school_year, semester, start_date, end_date')
    .eq('is_active', false)
    .in('id', termIds)
    .order('school_year', { ascending: false })
  if (e2) throw e2
  return data ?? []
}

export async function fetchActiveAssignments(teacherId, termId) {
  const { data, error } = await supabase
    .from('teacher_subject_assignments')
    .select(`
      id,
      teacher_id,
      subject_id,
      program_id,
      term_id,
      subjects ( subject_code, title, credit_units, year_level, semester ),
      programs ( code, name )
    `)
    .eq('teacher_id', teacherId)
    .eq('term_id', termId)
    .order('id')
  if (error) throw error
  return data ?? []
}
