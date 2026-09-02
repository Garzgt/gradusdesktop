import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getIsOnline } from '@/services/networkStatus'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'
import { notifyStudents } from '@/services/notificationService'

export { fetchActiveStudents }

// Best-effort, mirrors notifyGradePosted's class-label lookup exactly. Reuses the shared
// grade_finalize_notifications log (same table Scores/SOG/Finalize Grades already log into) with
// a dedicated 'grade_incentive' item_key, so a re-save with the exact same value notifies nobody
// — only a genuine change does.
async function notifyGradeIncentiveChange(classOfferingId, studentId, value) {
  try {
    const { data: existingLog } = await supabase
      .from('grade_finalize_notifications')
      .select('notified_value')
      .eq('class_offering_id', classOfferingId)
      .eq('student_id', studentId)
      .eq('item_key', 'grade_incentive')
      .maybeSingle()
    const prevValue = existingLog?.notified_value
    const newValue = String(value)
    if (prevValue !== undefined && prevValue === newValue) return 0

    const { error: logErr } = await supabase
      .from('grade_finalize_notifications')
      .upsert(
        { class_offering_id: classOfferingId, student_id: studentId, item_key: 'grade_incentive', notified_value: newValue },
        { onConflict: 'class_offering_id,student_id,item_key' }
      )
    if (logErr) throw logErr

    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const label = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'

    return await notifyStudents([studentId], {
      notificationType: 'general',
      title: 'Incentive Points Updated',
      message: `Your final grade incentive points for ${label} are now ${newValue}.`,
      metadata: { class_offering_id: classOfferingId },
    })
  } catch {
    return 0 /* non-fatal, matches notifyGradePosted's own try/catch */
  }
}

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
  if (data.length === 0) {
    const { error: insErr } = await supabase
      .from('grades')
      .insert({ class_offering_id: classOfferingId, student_id: studentId, incentive_points: value })
    if (insErr) throw insErr
  }

  await notifyGradeIncentiveChange(classOfferingId, studentId, value)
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
