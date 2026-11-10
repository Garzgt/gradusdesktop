import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'

// Lec-lab subjects (lab_units > 0) show as "2(1)" per PSU curriculum convention (2 lec + 1 lab),
// not the flattened credit_units total (3) — lecture-only subjects just show the plain number.
export function formatUnits(subject) {
  if (!subject) return null
  const lec = Number(subject.lec_units) || 0
  const lab = Number(subject.lab_units) || 0
  if (lab > 0) return `${lec}(${lab})`
  if (subject.credit_units != null) return String(subject.credit_units)
  return null
}

export async function fetchActiveTerm() {
  return readOrCache('active_term', async () => {
    const { data, error } = await supabase
      .from('academic_terms')
      .select('id, school_year, semester, is_summer, start_date, end_date, is_locked')
      .eq('is_active', true)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

// As of the 2026-08-31 Website refactor, "schedule published" is no longer academic_terms.
// is_locked (that flag now means something else entirely — see fetchTermLockStatus below).
// Publishing now inserts a row into schedule_publications instead, so this is the only correct
// way to answer "is this term's schedule published" — mirrors the Website's own check exactly
// (app/(super-admin)/super-admin/scheduling/publish/services/publishService.js).
export async function fetchSchedulePublicationStatus(termId) {
  if (!termId) return false
  return readOrCache(`schedule_published_${termId}`, async () => {
    const { data, error } = await supabase
      .from('schedule_publications')
      .select('id')
      .eq('term_id', termId)
      .eq('status', 'published')
      .maybeSingle()
    if (error) throw error
    return !!data
  })
}

// academic_terms.is_locked now means "grading is closed for teachers this term" — set only by
// the super-admin's "Lock Term" control (Academic Terms page), independent of schedule
// publication (see fetchSchedulePublicationStatus above, which used to share this same flag
// before the 2026-08-31 refactor split the two concepts apart).
export async function fetchTermLockStatus(termId) {
  if (!termId) return false
  return readOrCache(`term_locked_${termId}`, async () => {
    const { data, error } = await supabase
      .from('academic_terms')
      .select('is_locked')
      .eq('id', termId)
      .maybeSingle()
    if (error) throw error
    return !!data?.is_locked
  })
}

export async function fetchTeacherRecord(userId) {
  return readOrCache(`teacher_${userId}`, async () => {
    const { data, error } = await supabase
      .from('teachers')
      .select('id, first_name, last_name, employee_no')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

export async function fetchArchivedTerms(teacherId) {
  const { data: rows, error: e1 } = await supabase
    .from('teacher_subject_assignments')
    .select('term_id')
    .eq('teacher_id', teacherId)
  if (e1) throw e1

  const termIds = [...new Set((rows ?? []).map(r => r.term_id))]
  if (termIds.length === 0) return []

  const { data, error: e2 } = await supabase
    .from('academic_terms')
    .select('id, school_year, semester, is_summer, start_date, end_date')
    .eq('is_active', false)
    .in('id', termIds)
    .order('school_year', { ascending: false })
  if (e2) throw e2
  return data ?? []
}

export async function fetchActiveAssignments(teacherId, termId) {
  return readOrCache(`assignments_${teacherId}_${termId}`, async () => {
    const { data, error } = await supabase
      .from('teacher_subject_assignments')
      .select(`
        id,
        teacher_id,
        subject_id,
        program_id,
        term_id,
        subjects ( subject_code, title, credit_units, lec_units, lab_units, year_level, semester ),
        programs ( code, name )
      `)
      .eq('teacher_id', teacherId)
      .eq('term_id', termId)
      .order('id')
    if (error) throw error
    return data ?? []
  })
}

// Sections this teacher actually opened a class for, in a past (closed) term — read straight
// off class_offerings, since a closed term has no future scheduling to gate against and we
// never create a new offering here, only show ones that already exist.
export async function fetchArchivedOfferingSections(teacherId, subjectId, termId) {
  const key = `archived_sections_${teacherId}_${subjectId}_${termId}`
  return readOrCache(key, async () => {
    const { data, error } = await supabase
      .from('class_offerings')
      .select('id, section_id, sections ( id, section_code )')
      .eq('teacher_id', teacherId)
      .eq('subject_id', subjectId)
      .eq('term_id', termId)
      .eq('is_active', true)
    if (error) throw error

    return (data ?? [])
      .filter(row => row.sections)
      .map(row => ({ id: row.sections.id, section_code: row.sections.section_code, offeringId: row.id }))
      .sort((a, b) => a.section_code.localeCompare(b.section_code))
  })
}
