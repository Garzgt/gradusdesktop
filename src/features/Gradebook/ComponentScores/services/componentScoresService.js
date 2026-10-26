import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { readOrCache } from '@/services/readOrCache'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getCurrentUserId } from '@/services/currentUser'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '@/features/Attendance/services/attendanceService'
import { fetchGradingSettings, fetchPeriodSettings } from '@/features/Gradebook/GradingSettings/services/gradingSettingsService'
import { effectiveMaxes, buildPeriodItemCandidates, QUIZ_KEYS, ACT_KEYS } from '@/features/Gradebook/services/scoreBreakdownHelpers'
import { notifyStudentsIndividually, sendPushNotifications } from '@/services/notificationService'

export { fetchActiveStudents }

// Shared by the direct online call below and syncRunner's replay. Deliberately does NOT call the
// existing notifyStudents() helper — that one swallows its own errors (by design, documented
// "best-effort, must never block") and returns 0 on failure instead of throwing, which would make
// writeOrQueue think a genuinely offline send had succeeded and never queue it for retry. This
// inserts directly so a real network failure throws and gets queued like every other write here.
export async function sendCustomAnnouncementOnline(classOfferingId, studentIds, title, message) {
  if (!studentIds?.length) return 0
  const { data: recipients, error } = await supabase
    .from('students')
    .select('id, user_id')
    .in('id', studentIds)
  if (error) throw error
  const userIds = (recipients ?? []).map(s => s.user_id).filter(Boolean)
  if (userIds.length === 0) return 0
  const rows = userIds.map(userId => ({
    recipient_user_id: userId,
    notification_type: 'general',
    title,
    message,
    metadata: { class_offering_id: classOfferingId },
  }))
  const { error: insErr } = await supabase.from('notifications').insert(rows)
  if (insErr) throw insErr
  await sendPushNotifications(userIds.map(userId => ({ userId, notificationType: 'general', title, message })))
  return rows.length
}

// The teacher's own one-off announcement, composed freehand and sent to whichever students were
// checked in the No. column's message-select mode (ComponentScoresPage) — unrelated to the
// grade-change auto-notify system (separate button, separate selection, separate send).
export async function sendCustomAnnouncement(classOfferingId, studentIds, title, message) {
  return writeOrQueue(
    QUEUE_OP.SEND_CUSTOM_ANNOUNCEMENT,
    { classOfferingId, studentIds, title, message },
    () => sendCustomAnnouncementOnline(classOfferingId, studentIds, title, message)
  )
}

// Shared column-name fragments for the per-item quiz/activity score columns — every grade_
// components select() that needs them builds its list from QUIZ_KEYS/ACT_KEYS instead of hand-
// typing q1_score..q5_score, so a widened cap (see QUIZ_CAP/ACT_CAP) never needs a second edit here.
const ITEM_SCORE_COLUMNS = [...QUIZ_KEYS, ...ACT_KEYS].map(k => `${k}_score`).join(', ')

// Shared by the direct online call below and syncRunner's replay, same reasoning as
// runScoreNotification — exported so both paths run the exact same sequence.
//
// Deliberately does NOT touch grade_finalize_notifications. An earlier version cleared it here on
// uncheck, meaning to fix one narrow case (a grade that's edited while unchecked, then reverted
// to exactly its old logged value after re-checking, stays silent since nothing looks "changed").
// In practice that's the correct behavior, not a bug — if a student's current grade matches what
// they were already told, there's genuinely nothing new to say. The clear's actual effect was
// much bigger than intended: it wiped EVERY item's history for that student (all quizzes,
// activities, recitation, exam, both periods), not just the one being edited — so editing a
// single quiz after any uncheck would make every OTHER already-known, unchanged item look "new"
// too and get renotified right alongside it. Leaving the log alone avoids that collateral damage.
export async function applyStudentNotifyEnabledOnline(classOfferingId, studentId, enabled) {
  const { error } = await supabase
    .from('class_students')
    .update({ notify_enabled: enabled })
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
  if (error) throw error
}

// Direct, immediate write (not bundled into any score-save cycle) — class_students rows aren't
// deleted/reinserted the way grade_components is, so this can be a plain targeted UPDATE.
export async function setStudentNotifyEnabled(classOfferingId, studentId, enabled) {
  return writeOrQueue(
    QUEUE_OP.SET_STUDENT_NOTIFY_ENABLED,
    { classOfferingId, studentId, enabled },
    () => applyStudentNotifyEnabledOnline(classOfferingId, studentId, enabled)
  )
}

// grade_components is read through several *different* cache keys across the app (this page's
// own grid, Midterm/Final Term breakdown, SOG's term grades, Final Grade, Finalize Grades) — one
// SELECT shape per display. A queued SAVE_COMPONENTS item already carries the full, freshly
// computed rows, so any of those readers can reconstruct from it when their own cache has
// nothing (or something stale) to offer, instead of silently showing 0%/blank data.
export async function getComponentsFromQueue(classOfferingId, period) {
  if (!window.gradusApi?.sync) return []
  try {
    const queue = await window.gradusApi.sync.getQueue(getCurrentUserId())
    let latest = []
    for (const item of queue) {
      if (item.op_type !== QUEUE_OP.SAVE_COMPONENTS) continue
      if (item.payload?.classOfferingId !== classOfferingId || item.payload?.period !== period) continue
      latest = item.payload.rows ?? [] // FIFO order — last match wins
    }
    return latest
  } catch {
    return []
  }
}

export async function fetchComponentScores(classOfferingId, period) {
  try {
    return await readOrCache(`components_${classOfferingId}_${period}`, async () => {
      const { data, error } = await supabase
        .from('grade_components')
        .select(`
          student_id,
          ${ITEM_SCORE_COLUMNS},
          recitation_raw, laboratory_raw, major_exam_raw,
          attendance_raw, term_grade_numeric, status, incentive_points
        `)
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (error) throw error
      return data ?? []
    })
  } catch {
    return getComponentsFromQueue(classOfferingId, period)
  }
}

// Excel formula: score = 100 − (absences×10 + lates×5)
// With stored values P=10,L=5,A=0: score = SUM(values) − meetings×10 + 100
// Final period uses CUMULATIVE score (mid + final deductions from 100)
export async function fetchAttendancePcts(classOfferingId, period) {
  if (period === 'midterm') {
    const [entries, totalMeetings] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
    ])
    const sums = {}
    for (const e of entries) {
      sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    }
    const pcts = {}
    for (const [id, sum] of Object.entries(sums)) {
      pcts[id] = Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
    }
    return { pcts, totalMeetings }
  } else {
    // Final: cumulative across both periods (AJ formula in Excel ATT sheet)
    const [midEntries, midCount, finEntries, finCount] = await Promise.all([
      fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
      fetchDistinctMeetingCount(classOfferingId, 'midterm'),
      fetchAttendanceSummaryEntries(classOfferingId, 'final'),
      fetchDistinctMeetingCount(classOfferingId, 'final'),
    ])
    const sums = {}
    for (const e of [...midEntries, ...finEntries]) {
      sums[e.student_id] = (sums[e.student_id] ?? 0) + Number(e.attendance_value)
    }
    const totalMeetings = midCount + finCount
    const pcts = {}
    for (const [id, sum] of Object.entries(sums)) {
      pcts[id] = Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
    }
    return { pcts, totalMeetings }
  }
}

// Every other page's own grade_components-derived cache is patched here too — none of them
// were kept in sync with a score/attendance save before, so Midterm/Final Term Computation,
// SOG, Final Grade, and Finalize Grades would keep showing stale data (or 0% attendance) after
// an offline save until the next successful online fetch on each of those pages individually.
function patchDownstreamCaches(classOfferingId, period, rows) {
  try {
    localStorage.setItem(`gradus_cache_components_${classOfferingId}_${period}`, JSON.stringify(rows))
    localStorage.setItem(
      `gradus_cache_${period === 'midterm' ? 'midterm_breakdown' : 'final_breakdown'}_${classOfferingId}`,
      JSON.stringify(rows)
    )
    localStorage.setItem(`gradus_cache_term_grades_${classOfferingId}_${period}`, JSON.stringify(rows))
  } catch { /* ignore */ }

  // final_grade_data and grade_posting_data are multi-period blobs ({ midterm, final, ... }) —
  // only patch the matching period's slice, and only if a cache already exists (don't
  // fabricate an incomplete blob missing the other period/posted/draftIncentives fields).
  for (const key of [`gradus_cache_final_grade_data_${classOfferingId}`, `gradus_cache_grade_posting_data_${classOfferingId}`]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const cached = JSON.parse(raw)
      cached[period] = rows
      localStorage.setItem(key, JSON.stringify(cached))
    } catch { /* ignore */ }
  }
}

// Reads current grade_components for this one period + whatever was logged the last time each
// item was notified (scoped to this period's item keys only, e.g. "midterm_q1"), diffs PER ITEM,
// and returns one candidate list PER STUDENT (only items that genuinely changed since last
// logged), tagged with that student's current auto-notify eligibility (class_students.
// notify_enabled — ONE flag per student per class, shared by both Midterm and Final Term, edited
// via the No. column's checkbox mode in ComponentScoresPage, default true). Deliberately does NOT
// skip ineligible students here — every changed item for EVERY student still comes back, so
// runScoreNotification below can still log it (just never send it) for anyone ineligible. Skipping
// them entirely here was tried first and caused a worse bug: an item saved while unchecked never
// got logged, so it kept looking "new" forever and would resurface — and get sent — the next time
// ANY item changed for that student after re-checking, even a completely unrelated one. Logging
// unconditionally means a value recorded while unchecked is immediately treated as "already
// accounted for," so only a genuine further change to THAT item notifies once re-checked.
// Excludes the `{period}_grade` candidate -- that's the computed overall term grade, which shifts
// as a side effect of any single quiz/activity save; the actual grade-posted notification belongs
// to the separate Finalize Grades flow (gradePostingService.js), not here.
async function computeNotificationCandidates(classOfferingId, period, classLabel) {
  classLabel = classLabel || 'your class'
  const [
    { data: components, error: compErr },
    { data: existingLog, error: logErr },
    { data: enrollment, error: enrErr },
    classSettings,
    periodSettings,
  ] = await Promise.all([
    supabase.from('grade_components')
      .select(`student_id, ${ITEM_SCORE_COLUMNS}, recitation_raw, major_exam_raw, laboratory_raw, attendance_computed, term_grade_numeric, term_grade_label`)
      .eq('class_offering_id', classOfferingId)
      .eq('period', period),
    supabase.from('grade_finalize_notifications')
      .select('student_id, item_key, notified_value')
      .eq('class_offering_id', classOfferingId)
      .like('item_key', `${period}_%`),
    supabase.from('class_students')
      .select('student_id, notify_enabled')
      .eq('class_offering_id', classOfferingId),
    fetchGradingSettings(classOfferingId).catch(() => null),
    fetchPeriodSettings(classOfferingId, period).catch(() => null),
  ])
  if (compErr) throw compErr
  if (logErr) throw logErr
  if (enrErr) throw enrErr

  const isLab = classSettings?.class_type === 'lab'
  const maxes = effectiveMaxes(periodSettings, classSettings)
  const periodLabel = period === 'midterm' ? 'Midterm' : 'Final Term'

  const loggedMap = {}
  for (const row of existingLog ?? []) loggedMap[`${row.student_id}:${row.item_key}`] = row.notified_value
  const eligibleMap = {}
  for (const row of enrollment ?? []) eligibleMap[row.student_id] = row.notify_enabled ?? true

  const perStudent = []
  for (const comp of components ?? []) {
    const changedItems = buildPeriodItemCandidates(period, periodLabel, comp, maxes, isLab, classLabel)
      .filter(item => item.key !== `${period}_grade`)
      .filter(item => {
        const prevValue = loggedMap[`${comp.student_id}:${item.key}`]
        return prevValue === undefined || prevValue !== item.value
      })
    if (changedItems.length > 0) {
      perStudent.push({ studentId: comp.student_id, items: changedItems, eligible: eligibleMap[comp.student_id] !== false })
    }
  }
  return perStudent
}

// Shared between the direct online call below and syncRunner's replay of a queued notify —
// exported so syncRunner can re-run the exact same sequence, same reasoning as
// runAttendanceFinalization/splitGradeRowsForPosting.
export async function runScoreNotification(classOfferingId, period, userId, classLabel) {
  const perStudent = await computeNotificationCandidates(classOfferingId, period, classLabel)

  const toNotify = []
  const logUpserts = []
  for (const { studentId, items, eligible } of perStudent) {
    for (const item of items) {
      // Logged regardless of eligibility (see computeNotificationCandidates) — only sent if
      // this student is currently eligible.
      logUpserts.push({ class_offering_id: classOfferingId, student_id: studentId, item_key: item.key, notified_value: item.value })
      if (eligible) toNotify.push({ studentId, title: item.title, message: item.message })
    }
  }

  if (logUpserts.length > 0) {
    const { error } = await supabase
      .from('grade_finalize_notifications')
      .upsert(
        logUpserts.map(r => ({ ...r, notified_by: userId })),
        { onConflict: 'class_offering_id,student_id,item_key' }
      )
    if (error) throw error
  }
  const notifiedCount = await notifyStudentsIndividually(toNotify.map(({ studentId, title, message }) => ({
    studentId,
    notificationType: 'grade_posted',
    title,
    message,
    metadata: { class_offering_id: classOfferingId },
  })))
  return { changedCount: toNotify.length, notifiedCount }
}

// Automatic — called right after every successful score autosave (usePeriodScoreSheet's
// doAutoSave), same as the original behavior. Needs a genuine network read to diff against, so it
// must run inside the online-only writeOrQueue callback — same reasoning as
// splitGradeRowsForPosting/buildAttendanceNotificationPlan.
export async function notifyScoresForPeriod(classOfferingId, period, userId, classLabel) {
  return writeOrQueue(
    QUEUE_OP.NOTIFY_COMPONENT_SCORES,
    { classOfferingId, period, userId, classLabel },
    () => runScoreNotification(classOfferingId, period, userId, classLabel)
  )
}

export async function saveComponentScores(classOfferingId, period, rows) {
  patchDownstreamCaches(classOfferingId, period, rows)

  return writeOrQueue(
    QUEUE_OP.SAVE_COMPONENTS,
    { classOfferingId, period, rows },
    async () => {
      const { error: delErr } = await supabase
        .from('grade_components')
        .delete()
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (delErr) throw delErr
      if (rows.length === 0) return
      const { error: insErr } = await supabase
        .from('grade_components')
        .insert(rows)
      if (insErr) throw insErr
    }
  )
}
