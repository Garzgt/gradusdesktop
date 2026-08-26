import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'

export { fetchActiveStudents }

export async function fetchGradePostingData(classOfferingId) {
  const students = await fetchActiveStudents(classOfferingId)
  const { midterm, final, grades } = await readOrCache(`grade_posting_data_${classOfferingId}`, async () => {
    const [midRes, finRes, gradesRes] = await Promise.all([
      supabase.from('grade_components')
        .select('student_id, term_grade_numeric, term_grade_label, status, posted_at, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'midterm'),
      supabase.from('grade_components')
        .select('student_id, term_grade_numeric, term_grade_label, status, posted_at, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', 'final'),
      // midterm_incentive_points/final_incentive_points aren't read here — those are sourced
      // live from grade_components (set during Midterm/Final SOG submission) instead, so
      // Finalize Grades always reflects the latest value rather than a stale posted snapshot.
      supabase.from('grades')
        .select('id, student_id, status, posted_at, incentive_points')
        .eq('class_offering_id', classOfferingId),
    ])
    if (midRes.error) throw midRes.error
    if (finRes.error) throw finRes.error
    if (gradesRes.error) throw gradesRes.error
    return {
      midterm: midRes.data ?? [],
      final: finRes.data ?? [],
      grades: gradesRes.data ?? [],
    }
  })
  return { students, midterm, final, grades }
}

// Builds the insert/update split by reading current `grades` state — this genuinely requires
// network access, so it must only ever run inside an online-execution path (either the direct
// online write below, or syncRunner's replay once back online) — never before writeOrQueue
// decides online-vs-queue, or every offline Finalize attempt would throw before ever reaching
// the queue and QUEUE_OP.POST_GRADES would be unreachable dead code.
export async function splitGradeRowsForPosting(classOfferingId, gradeRows, now, userId) {
  const { data: existing, error: fetchErr } = await supabase
    .from('grades')
    .select('id, student_id')
    .eq('class_offering_id', classOfferingId)
  if (fetchErr) throw fetchErr

  const existingMap = {}
  for (const r of (existing ?? [])) existingMap[r.student_id] = r.id

  const toInsert = []
  const toUpdate = []

  for (const row of gradeRows) {
    const isDropped = row.remarks === 'DROPPED'
    const midGradeText = isDropped
      ? (row.midLabel === 'DRP' || row.midLabel === 'FA' ? row.midLabel : row.finLabel ?? 'DRP')
      : row.midtermGrade != null ? String(Number(row.midtermGrade).toFixed(2)) : null
    const finGradeText = isDropped
      ? (row.finLabel === 'DRP' || row.finLabel === 'FA' ? row.finLabel : row.midLabel ?? 'DRP')
      : row.finalTermGrade != null ? String(Number(row.finalTermGrade).toFixed(2)) : null

    const record = {
      class_offering_id: classOfferingId,
      student_id:        row.studentId,
      midterm_grade:     midGradeText,
      final_term_grade:  finGradeText,
      midterm_points:    isDropped ? null : row.midtermGrade,
      final_term_points: isDropped ? null : row.finalTermGrade,
      midterm_incentive_points: isDropped ? 0 : (row.midtermIncentivePoints ?? 0),
      final_incentive_points:   isDropped ? 0 : (row.finalIncentivePoints ?? 0),
      incentive_points:  isDropped ? 0 : (row.incentivePoints ?? 0),
      final_points:      row.finalPoints,
      equivalent_grade:  row.equivalentGrade,
      remarks:           row.remarks,
      status:            'posted',
      posted_at:         now,
      posted_by:         userId,
    }

    const existingId = existingMap[row.studentId]
    if (existingId) {
      toUpdate.push({ id: existingId, ...record })
    } else {
      toInsert.push(record)
    }
  }

  return { toInsert, toUpdate }
}

// Neither postGrades nor unpostGrades patched any cache before this — meaning finalizing while
// offline looked like it silently did nothing: GradePostingPage re-fetches after every action,
// readOrCache falls back to the (pre-finalize) cache since we're offline, and the page would
// keep showing "Not Finalized" until back online despite the finalize being correctly queued.
function patchPostedStatus(classOfferingId, status, now, gradeRows) {
  try {
    const cacheKey = `gradus_cache_grade_posting_data_${classOfferingId}`
    const raw = localStorage.getItem(cacheKey)
    if (raw) {
      const cached = JSON.parse(raw)
      for (const periodKey of ['midterm', 'final']) {
        if (Array.isArray(cached[periodKey])) {
          cached[periodKey] = cached[periodKey].map(r => ({ ...r, status, posted_at: status === 'posted' ? now : null }))
        }
      }
      if (Array.isArray(cached.grades)) {
        const byId = {}
        for (const row of gradeRows ?? []) byId[row.studentId] = row
        const existingIds = new Set(cached.grades.map(g => g.student_id))
        cached.grades = cached.grades.map(g => ({ ...g, status, posted_at: status === 'posted' ? now : null }))
        if (status === 'posted') {
          for (const row of gradeRows ?? []) {
            if (!existingIds.has(row.studentId)) {
              cached.grades.push({ student_id: row.studentId, status, posted_at: now, incentive_points: row.incentivePoints ?? 0 })
            }
          }
        }
      }
      localStorage.setItem(cacheKey, JSON.stringify(cached))
    }
  } catch { /* ignore */ }

  try {
    const subCacheKey = `gradus_cache_submission_status_${classOfferingId}`
    const subRaw = localStorage.getItem(subCacheKey)
    if (subRaw) {
      const subCached = JSON.parse(subRaw)
      subCached.gradesPosted = status === 'posted'
      subCached.postedAt = status === 'posted' ? now : null
      localStorage.setItem(subCacheKey, JSON.stringify(subCached))
    }
  } catch { /* ignore */ }
}

// Best-effort — must never block the grade finalize it's attached to. Silently skips any
// student with no linked Mobile account yet (students.user_id is null until they activate one).
async function notifyStudents(studentIds, { notificationType, title, message, metadata }) {
  try {
    if (!studentIds?.length) return
    const { data: students, error } = await supabase
      .from('students')
      .select('id, user_id')
      .in('id', studentIds)
    if (error) throw error
    const rows = (students ?? [])
      .filter(s => s.user_id)
      .map(s => ({
        recipient_user_id: s.user_id,
        notification_type: notificationType,
        title,
        message,
        metadata: metadata ?? null,
      }))
    if (rows.length === 0) return
    const { error: insErr } = await supabase.from('notifications').insert(rows)
    if (insErr) throw insErr
  } catch (err) {
    console.warn('[notifyStudents] failed (non-fatal):', err.message)
  }
}

// grade_posted is the only notification type that's both a real value in the live DB enum and
// one Mobile's NotificationCard actually has an icon/color for — see the plan doc for the full
// enum audit. Fires for every student in gradeRows, DRP/FA included, since all of them get a
// grades row that becomes visible the moment this finalize lands.
export async function notifyGradePosted(classOfferingId, studentIds) {
  try {
    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const label = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'
    await notifyStudents(studentIds, {
      notificationType: 'grade_posted',
      title: 'Final Grade Posted',
      message: `Your final grade for ${label} is now available.`,
      metadata: { class_offering_id: classOfferingId },
    })
  } catch { /* non-fatal, matches the existing grade_audit_logs try/catch right above it */ }
}

export async function postGrades(classOfferingId, userId, gradeRows) {
  const now = new Date().toISOString()
  patchPostedStatus(classOfferingId, 'posted', now, gradeRows)

  return writeOrQueue(
    QUEUE_OP.POST_GRADES,
    { classOfferingId, userId, now, gradeRows },
    async () => {
      const { toInsert, toUpdate } = await splitGradeRowsForPosting(classOfferingId, gradeRows, now, userId)
      const [r1, r2, r3] = await Promise.all([
        supabase.from('grade_components')
          .update({ status: 'posted', posted_at: now, posted_by: userId })
          .eq('class_offering_id', classOfferingId)
          .eq('period', 'midterm'),
        supabase.from('grade_components')
          .update({ status: 'posted', posted_at: now, posted_by: userId })
          .eq('class_offering_id', classOfferingId)
          .eq('period', 'final'),
        // Finalizing also locks the grade sheet — otherwise a teacher could keep editing
        // scores afterward and the (already-visible-to-students) posted grade would silently
        // drift out of sync with them.
        supabase.from('grade_sheet_settings')
          .update({ is_locked: true })
          .eq('class_offering_id', classOfferingId),
      ])
      if (r1.error) throw r1.error
      if (r2.error) throw r2.error
      if (r3.error) throw r3.error
      if (toInsert.length > 0) {
        const { error } = await supabase.from('grades').insert(toInsert)
        if (error) throw error
      }
      if (toUpdate.length > 0) {
        const { error } = await supabase.from('grades').upsert(toUpdate, { onConflict: 'id' })
        if (error) throw error
      }
      try {
        await supabase.from('grade_audit_logs').insert({
          class_offering_id: classOfferingId,
          actor_id:          userId,
          actor_role:         'teacher',
          action_type:        'finalize_grades',
          after_value:        { status: 'posted', student_count: toInsert.length + toUpdate.length },
        })
      } catch { /* audit log failure shouldn't block finalizing */ }
      await notifyGradePosted(classOfferingId, gradeRows.map(r => r.studentId))
    }
  )
}

// Reverts a finalize: grades go back to draft (immediately hides them from students, since the
// Mobile app only shows status posted/approved) and the grade sheet unlocks so the teacher can
// fix whatever was wrong before finalizing again.
export async function unpostGrades(classOfferingId, userId) {
  patchPostedStatus(classOfferingId, 'draft', null)

  return writeOrQueue(
    QUEUE_OP.UNPOST_GRADES,
    { classOfferingId, userId },
    async () => {
      const [r1, r2, r3, r4] = await Promise.all([
        supabase.from('grade_components')
          .update({ status: 'draft' })
          .eq('class_offering_id', classOfferingId)
          .eq('period', 'midterm'),
        supabase.from('grade_components')
          .update({ status: 'draft' })
          .eq('class_offering_id', classOfferingId)
          .eq('period', 'final'),
        supabase.from('grades')
          .update({ status: 'draft' })
          .eq('class_offering_id', classOfferingId)
          .eq('status', 'posted'),
        supabase.from('grade_sheet_settings')
          .update({ is_locked: false })
          .eq('class_offering_id', classOfferingId),
      ])
      if (r1.error) throw r1.error
      if (r2.error) throw r2.error
      if (r3.error) throw r3.error
      if (r4.error) throw r4.error
      try {
        await supabase.from('grade_audit_logs').insert({
          class_offering_id: classOfferingId,
          actor_id:          userId,
          actor_role:         'teacher',
          action_type:        'unfinalize_grades',
          before_value:       { status: 'posted' },
          after_value:        { status: 'draft' },
        })
      } catch { /* audit log failure shouldn't block unfinalizing */ }
    }
  )
}
