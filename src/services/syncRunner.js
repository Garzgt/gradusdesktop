import { supabase } from '@/config/supabase'
import { QUEUE_OP } from '@/constants/syncStatus'
import { applyIncentiveUpdate } from '@/features/Gradebook/Sog/services/sogService'
import { applyGradeIncentiveUpdate } from '@/features/Gradebook/FinalGradeView/services/finalGradeViewService'
import { splitGradeRowsForPosting, notifyGradePosted, snapshotHonorsBeforePost, notifyNewAchievers } from '@/features/GradePosting/services/gradePostingService'
import { syncGradeComponentsAttendance, markStudentAttendanceOnline, moveAttendanceMeetingDateOnline } from '@/features/Attendance/services/attendanceService'
import { runScoreNotification, applyStudentNotifyEnabledOnline, sendCustomAnnouncementOnline } from '@/features/Gradebook/ComponentScores/services/componentScoresService'
import { updateStudentOnline } from '@/features/ClassRoster/services/classRosterService'

export async function processQueueItem({ op_type, payload }) {
  if (op_type === QUEUE_OP.SAVE_COMPONENTS) {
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
    const { classOfferingId, period, userId, classLabel } = payload
    await runScoreNotification(classOfferingId, period, userId, classLabel)
  }
  else if (op_type === QUEUE_OP.SET_STUDENT_NOTIFY_ENABLED) {
    const { classOfferingId, studentId, enabled } = payload
    await applyStudentNotifyEnabledOnline(classOfferingId, studentId, enabled)
  }
  else if (op_type === QUEUE_OP.SEND_CUSTOM_ANNOUNCEMENT) {
    const { classOfferingId, studentIds, title, message } = payload
    await sendCustomAnnouncementOnline(classOfferingId, studentIds, title, message)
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
    await updateStudentOnline(studentId, fields)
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
  else if (op_type === QUEUE_OP.MOVE_ATTENDANCE_MEETING) {
    const { classOfferingId, oldDate, newDate, period } = payload
    await moveAttendanceMeetingDateOnline({ classOfferingId, oldDate, newDate, period })
    await syncGradeComponentsAttendance(classOfferingId, period)
  }
  else if (op_type === QUEUE_OP.MARK_ATTENDANCE) {
    const { classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy } = payload
    await markStudentAttendanceOnline({ classOfferingId, studentId, meetingDate, period, meetingNumber, value, createdBy })
    // While offline, only the local cache got patched — now that this mark is actually on the
    // server, recompute grade_components' attendance-derived fields there too (same reasoning
    // the old whole-roster SAVE_ATTENDANCE replay had). Safe to call once per replayed mark even
    // when several queue up for the same class/period — it's an idempotent full recompute, not
    // an incremental one.
    await syncGradeComponentsAttendance(classOfferingId, period)
  }
  else if (op_type === QUEUE_OP.POST_GRADES) {
    const { classOfferingId, userId, now, gradeRows } = payload
    const studentIds = gradeRows.map(r => r.studentId)
    const { termId, termLabel, beforeHonorMap } = await snapshotHonorsBeforePost(classOfferingId, studentIds)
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
    await notifyGradePosted(classOfferingId, studentIds)
    await notifyNewAchievers(termId, termLabel, studentIds, beforeHonorMap)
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
