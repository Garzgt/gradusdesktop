import { supabase } from '@/config/supabase'
import { QUEUE_OP } from '@/constants/syncStatus'
import { applyIncentiveUpdate } from '@/features/Gradebook/Sog/services/sogService'
import { applyGradeIncentiveUpdate } from '@/features/Gradebook/FinalGradeView/services/finalGradeViewService'
import { splitGradeRowsForPosting, notifyGradePosted } from '@/features/GradePosting/services/gradePostingService'
import { syncGradeComponentsAttendance, runAttendanceFinalization } from '@/features/Attendance/services/attendanceService'
import { runScoreNotification } from '@/features/Gradebook/ComponentScores/services/componentScoresService'

export async function processQueueItem({ op_type, payload }) {
  if (op_type === QUEUE_OP.SAVE_ATTENDANCE) {
    const { classOfferingId, period, meetingDate, rows } = payload
    const { error: delErr } = await supabase
      .from('grade_attendance_entries')
      .delete()
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
      .eq('meeting_date', meetingDate)
    if (delErr) throw delErr
    if (rows.length > 0) {
      const { error } = await supabase.from('grade_attendance_entries').insert(rows)
      if (error) throw error
    }
    // Refresh meeting dates cache so next offline session sees this meeting
    try {
      const { data } = await supabase
        .from('grade_attendance_entries')
        .select('meeting_date, meeting_number')
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (data) {
        const map = {}
        for (const e of data) {
          if (!map[e.meeting_date]) map[e.meeting_date] = e.meeting_number
        }
        const sorted = Object.entries(map)
          .map(([date, meetingNumber]) => ({ date, meetingNumber }))
          .sort((a, b) => a.date.localeCompare(b.date))
        localStorage.setItem(`gradus_cache_meeting_dates_${classOfferingId}_${period}`, JSON.stringify(sorted))
      }
    } catch { /* non-fatal */ }
    // Now that the attendance rows are actually on the server, recompute grade_components'
    // attendance-derived fields there too — while offline, only the local cache got patched.
    await syncGradeComponentsAttendance(classOfferingId, period)
  }
  else if (op_type === QUEUE_OP.SAVE_COMPONENTS) {
    const { classOfferingId, period, rows } = payload
    const { error: delErr } = await supabase
      .from('grade_components')
      .delete()
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
    if (delErr) throw delErr
    if (rows.length > 0) {
      const { error } = await supabase.from('grade_components').insert(rows)
      if (error) throw error
    }
  }
  else if (op_type === QUEUE_OP.NOTIFY_COMPONENT_SCORES) {
    const { classOfferingId, period, userId } = payload
    await runScoreNotification(classOfferingId, period, userId)
  }
  else if (op_type === QUEUE_OP.SAVE_SETTINGS) {
    const { error } = await supabase
      .from('grade_sheet_settings')
      .upsert(payload.record, { onConflict: 'class_offering_id' })
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.SAVE_MAX_SCORES) {
    const { classOfferingId, fields } = payload
    const { error } = await supabase
      .from('grade_sheet_settings')
      .update(fields)
      .eq('class_offering_id', classOfferingId)
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.SAVE_PERIOD_SETTINGS) {
    const { record } = payload
    const { error } = await supabase
      .from('grade_period_settings')
      .upsert(record, { onConflict: 'class_offering_id,period' })
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.SAVE_LOCK_STATE) {
    const { classOfferingId, locked } = payload
    const { error } = await supabase
      .from('grade_sheet_settings')
      .update({ is_locked: locked })
      .eq('class_offering_id', classOfferingId)
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.SAVE_INCENTIVE) {
    const { classOfferingId, period, studentId, value } = payload
    await applyIncentiveUpdate(classOfferingId, period, studentId, value)
  }
  else if (op_type === QUEUE_OP.SAVE_GRADE_INCENTIVE) {
    const { classOfferingId, studentId, value } = payload
    await applyGradeIncentiveUpdate(classOfferingId, studentId, value)
  }
  else if (op_type === QUEUE_OP.REMOVE_STUDENT) {
    const { classStudentId, reason, removedAt } = payload
    const { error } = await supabase
      .from('class_students')
      .update({ is_active: false, removed_at: removedAt, remove_reason: reason || null })
      .eq('id', classStudentId)
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.RESTORE_STUDENT) {
    const { classStudentId } = payload
    const { error } = await supabase
      .from('class_students')
      .update({ is_active: true, removed_at: null, remove_reason: null })
      .eq('id', classStudentId)
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.UPDATE_STUDENT) {
    const { studentId, fields } = payload
    const { error } = await supabase
      .from('students')
      .update(fields)
      .eq('id', studentId)
    if (error) throw error
  }
  else if (op_type === QUEUE_OP.DELETE_ATTENDANCE_MEETING) {
    const { classOfferingId, meetingDate, period } = payload
    const { error } = await supabase
      .from('grade_attendance_entries')
      .delete()
      .eq('class_offering_id', classOfferingId)
      .eq('meeting_date', meetingDate)
      .eq('period', period)
    if (error) throw error
    await syncGradeComponentsAttendance(classOfferingId, period)
  }
  else if (op_type === QUEUE_OP.FINALIZE_ATTENDANCE_MEETING) {
    const { classOfferingId, meetingDate, period, userId } = payload
    await runAttendanceFinalization(classOfferingId, meetingDate, period, userId)
  }
  else if (op_type === QUEUE_OP.POST_GRADES) {
    const { classOfferingId, userId, now, gradeRows } = payload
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
  else if (op_type === QUEUE_OP.UNPOST_GRADES) {
    const { classOfferingId, userId } = payload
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
}
