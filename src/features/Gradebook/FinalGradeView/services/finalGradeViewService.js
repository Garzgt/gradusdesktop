import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getIsOnline } from '@/services/networkStatus'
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

async function fetchIsPosted(classOfferingId, studentId) {
  try {
    const { data, error } = await supabase
      .from('grades')
      .select('status')
      .eq('class_offering_id', classOfferingId)
      .eq('student_id', studentId)
      .maybeSingle()
    if (error) throw error
    return data?.status === 'posted'
  } catch (err) {
    // Can't verify while offline — FinalGradeViewPage's own isPosted state (loaded the same
    // way) already gates the input as non-editable once posted, so this is only a race-guard.
    // Don't let it block a legitimate offline queue. Genuine online errors still throw.
    if (!getIsOnline()) return false
    throw err
  }
}

// grades has no unique constraint on (class_offering_id, student_id) to upsert against, so
// UPDATE first and fall back to INSERT if it matched nothing — same pattern as SOG's
// applyIncentiveUpdate, and avoids needing an offline-blocking existence check up front.
export async function applyGradeIncentiveUpdate(classOfferingId, studentId, value) {
  const { data, error } = await supabase
    .from('grades')
    .update({ incentive_points: value })
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
    .select('id')
  if (error) throw error
  if (data.length > 0) return

  const { error: insErr } = await supabase
    .from('grades')
    .insert({ class_offering_id: classOfferingId, student_id: studentId, incentive_points: value })
  if (insErr) throw insErr
}

export async function saveGradeIncentive(classOfferingId, studentId, value) {
  if (await fetchIsPosted(classOfferingId, studentId)) {
    throw new Error('Grades are already posted — grade incentive can no longer be edited here.')
  }

  // Optimistically patch the cached final-grade-data blob so offline reads stay current
  try {
    const cacheKey = `gradus_cache_final_grade_data_${classOfferingId}`
    const existing = localStorage.getItem(cacheKey)
    if (existing) {
      const cached = JSON.parse(existing)
      cached.draftIncentives = { ...(cached.draftIncentives ?? {}), [studentId]: value }
      localStorage.setItem(cacheKey, JSON.stringify(cached))
    }
  } catch { /* ignore */ }

  // Finalize Grades reads grade_posting_data's own `grades` array for this same
  // incentive_points field — without this it'd keep showing the pre-edit value there.
  try {
    const gpCacheKey = `gradus_cache_grade_posting_data_${classOfferingId}`
    const gpRaw = localStorage.getItem(gpCacheKey)
    if (gpRaw) {
      const gpCached = JSON.parse(gpRaw)
      if (Array.isArray(gpCached.grades)) {
        const idx = gpCached.grades.findIndex(g => g.student_id === studentId)
        if (idx >= 0) gpCached.grades[idx] = { ...gpCached.grades[idx], incentive_points: value }
        else gpCached.grades.push({ student_id: studentId, status: 'draft', incentive_points: value })
        localStorage.setItem(gpCacheKey, JSON.stringify(gpCached))
      }
    }
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_GRADE_INCENTIVE,
    { classOfferingId, studentId, value },
    async () => {
      await applyGradeIncentiveUpdate(classOfferingId, studentId, value)
    }
  )
}
