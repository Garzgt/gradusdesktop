import { supabase } from '@/config/supabase'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'

export { fetchActiveStudents }

export async function fetchGradePostingData(classOfferingId) {
  const [studs, midRes, finRes, gradesRes] = await Promise.all([
    fetchActiveStudents(classOfferingId),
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
    students: studs,
    midterm: midRes.data ?? [],
    final: finRes.data ?? [],
    grades: gradesRes.data ?? [],
  }
}

export async function postGrades(classOfferingId, userId, gradeRows) {
  const now = new Date().toISOString()

  // Build insert/update split by fetching current grades state first (read always online)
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

  return writeOrQueue(
    QUEUE_OP.POST_GRADES,
    { classOfferingId, userId, now, toInsert, toUpdate },
    async () => {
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
    }
  )
}

// Reverts a finalize: grades go back to draft (immediately hides them from students, since the
// Mobile app only shows status posted/approved) and the grade sheet unlocks so the teacher can
// fix whatever was wrong before finalizing again.
export async function unpostGrades(classOfferingId, userId) {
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
