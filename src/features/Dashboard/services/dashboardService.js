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

export async function fetchClassOfferingsWithStatus(teacherId, termId) {
  const { data: offerings, error } = await supabase
    .from('class_offerings')
    .select('id, sections(section_code), subjects(subject_code, title, credit_units, year_level, semester), programs(code)')
    .eq('teacher_id', teacherId)
    .eq('term_id', termId)
    .eq('is_active', true)
  if (error) throw error
  if (!offerings?.length) return []

  const ids = offerings.map(o => o.id)

  const [studRes, settRes] = await Promise.allSettled([
    supabase.from('class_students').select('class_offering_id').in('class_offering_id', ids).eq('is_active', true),
    supabase.from('grade_sheet_settings').select('class_offering_id, is_locked, weight_quizzes').in('class_offering_id', ids),
  ])

  const studentCounts = {}, settMap = {}

  if (studRes.status === 'fulfilled') {
    for (const r of (studRes.value.data ?? [])) {
      studentCounts[r.class_offering_id] = (studentCounts[r.class_offering_id] ?? 0) + 1
    }
  }
  if (settRes.status === 'fulfilled') {
    for (const r of (settRes.value.data ?? [])) settMap[r.class_offering_id] = r
  }

  return offerings.map(o => ({
    id: o.id,
    sectionCode:        o.sections?.section_code ?? '—',
    subjectCode:        o.subjects?.subject_code ?? '—',
    subjectTitle:       o.subjects?.title ?? '',
    creditUnits:        o.subjects?.credit_units ?? null,
    studentCount:       studentCounts[o.id] ?? 0,
    isLocked:           settMap[o.id]?.is_locked ?? false,
    settingsConfigured: !!settMap[o.id] && Number(settMap[o.id].weight_quizzes) > 0,
  }))
}

export async function fetchRecentNotifications() {
  return []
}
