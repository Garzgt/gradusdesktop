import { supabase } from '@/config/supabase'

// class_offerings has a broken RLS policy referencing public.admin_profile
// (table does not exist) — returns 404 for the teacher role.
// Stubbed until the RLS policy is corrected in Supabase.
export async function fetchClassOffering(_teacherId, _subjectId, _termId) {
  return []
}

// class_students depends on class_offering_id — also stubbed until
// class_offerings RLS is fixed and offerings are actually created.
export async function fetchRosterStudents(_classOfferingIds) {
  return []
}

// These will be the real implementations once RLS is fixed:
//
// export async function fetchClassOffering(teacherId, subjectId, termId) {
//   const { data, error } = await supabase
//     .from('class_offerings')
//     .select('id, section_id, sections ( section_code, year_level, semester )')
//     .eq('teacher_id', teacherId)
//     .eq('subject_id', subjectId)
//     .eq('term_id', termId)
//     .eq('is_active', true)
//   if (error) throw error
//   return data ?? []
// }
//
// export async function fetchRosterStudents(classOfferingIds) {
//   if (classOfferingIds.length === 0) return []
//   const { data, error } = await supabase
//     .from('class_students')
//     .select(`
//       id, class_offering_id, source, is_active, added_at,
//       students ( id, student_number, first_name, middle_name, last_name,
//                  sex, current_year_level, programs ( code ) )
//     `)
//     .in('class_offering_id', classOfferingIds)
//     .order('added_at', { ascending: true })
//   if (error) throw error
//   return data ?? []
// }
