import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'

export async function fetchActiveTerm() {
  return readOrCache('active_term', async () => {
    const { data, error } = await supabase
      .from('academic_terms')
      .select('id, school_year, semester, start_date, end_date, is_locked')
      .eq('is_active', true)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

export async function fetchTeacherRecord(userId) {
  return readOrCache(`teacher_${userId}`, async () => {
    const { data, error } = await supabase
      .from('teachers')
      .select('id, first_name, last_name, employee_no, employment_type')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

export async function fetchClassOfferingsWithStatus(teacherId, termId) {
  return readOrCache(`dashboard_offerings_${teacherId}_${termId}`, async () => {
    const { data: offerings, error } = await supabase
      .from('class_offerings')
      .select('id, subject_id, sections(section_code), subjects(subject_code, title, credit_units, year_level, semester), programs(code)')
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

    // Group by subject so each subject appears once (same as My Classes page)
    const subjectMap = new Map()
    for (const o of offerings) {
      const key = o.subject_id
      if (!subjectMap.has(key)) {
        subjectMap.set(key, {
          id:                 o.id,
          subjectCode:        o.subjects?.subject_code ?? '—',
          subjectTitle:       o.subjects?.title ?? '',
          creditUnits:        o.subjects?.credit_units ?? null,
          sectionCount:       0,
          studentCount:       0,
          isLocked:           false,
          settingsConfigured: false,
        })
      }
      const entry = subjectMap.get(key)
      entry.sectionCount  += 1
      entry.studentCount  += studentCounts[o.id] ?? 0
      if (settMap[o.id]?.is_locked)                           entry.isLocked           = true
      if (settMap[o.id] && Number(settMap[o.id].weight_quizzes) > 0) entry.settingsConfigured = true
    }

    return Array.from(subjectMap.values())
  })
}

export async function fetchRecentNotifications(userId) {
  return readOrCache(`notif_recent_${userId}`, async () => {
    const { data, error } = await supabase
      .from('notifications')
      .select('id, title, message, is_read, created_at')
      .eq('recipient_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(10)
    if (error) throw error
    return data ?? []
  })
}
