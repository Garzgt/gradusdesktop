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
import { notifyStudentsIndividually } from '@/services/notificationService'

export { fetchActiveStudents }

// Shared column-name fragments for the per-item quiz/activity score columns — every grade_
// components select() that needs them builds its list from QUIZ_KEYS/ACT_KEYS instead of hand-
// typing q1_score..q5_score, so a widened cap (see QUIZ_CAP/ACT_CAP) never needs a second edit here.
const ITEM_SCORE_COLUMNS = [...QUIZ_KEYS, ...ACT_KEYS].map(k => `${k}_score`).join(', ')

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
// and returns exactly which items need a fresh notification plus the full set of log-upserts.
// Every candidate item gets a log-upsert regardless of whether it's notified — same reasoning as
// Attendance's buildAttendanceNotificationPlan: without that, a later notify can't distinguish
// "still identical to last time" from "changed, then changed back."
async function buildScoreNotificationPlan(classOfferingId, period, classLabel) {
  const [
    { data: components, error: compErr },
    { data: existingLog, error: logErr },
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
    fetchGradingSettings(classOfferingId).catch(() => null),
    fetchPeriodSettings(classOfferingId, period).catch(() => null),
  ])
  if (compErr) throw compErr
  if (logErr) throw logErr

  const isLab = classSettings?.class_type === 'lab'
  const maxes = effectiveMaxes(periodSettings, classSettings)
  const periodLabel = period === 'midterm' ? 'Midterm' : 'Final Term'

  const loggedMap = {}
  for (const row of existingLog ?? []) loggedMap[`${row.student_id}:${row.item_key}`] = row.notified_value

  const toNotify = []
  const logUpserts = []
  for (const comp of components ?? []) {
    // Excludes the `{period}_grade` candidate -- that's the computed overall term grade, which
    // shifts as a side effect of any single quiz/activity save. Notifying it here would fire a
    // "Midterm/Final Term Grade Posted" alert on every routine score entry. The actual grade-posted
    // notification belongs to the separate Finalize Grades flow (gradePostingService.js), not here.
    const candidates = buildPeriodItemCandidates(period, periodLabel, comp, maxes, isLab, classLabel)
      .filter(item => item.key !== `${period}_grade`)
    for (const item of candidates) {
      const prevValue = loggedMap[`${comp.student_id}:${item.key}`]
      const changed = prevValue === undefined || prevValue !== item.value
      logUpserts.push({ class_offering_id: classOfferingId, student_id: comp.student_id, item_key: item.key, notified_value: item.value })
      if (changed) toNotify.push({ studentId: comp.student_id, title: item.title, message: item.message })
    }
  }
  return { toNotify, logUpserts }
}

// Shared between the direct online call below and syncRunner's replay of a queued notify —
// exported so syncRunner can re-run the exact same sequence, same reasoning as
// runAttendanceFinalization/splitGradeRowsForPosting.
export async function runScoreNotification(classOfferingId, period, userId) {
  const { data: cls } = await supabase
    .from('class_offerings')
    .select('subjects(subject_code, title), sections(section_code)')
    .eq('id', classOfferingId)
    .maybeSingle()
  const sub = cls?.subjects
  const sec = cls?.sections
  const classLabel = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'

  const { toNotify, logUpserts } = await buildScoreNotificationPlan(classOfferingId, period, classLabel)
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

// Deliberately separate from the finalize-grades notification (which only covers the overall
// Final Grade) — this is the teacher clicking "Notify Students" on the Scores tab itself, for
// whichever period they're currently viewing, to let students know about their latest quiz/
// activity/recitation/exam scores before the whole class's grades are finalized. Needs a genuine
// network read to diff against, so it must run inside the online-only writeOrQueue callback —
// same reasoning as splitGradeRowsForPosting/buildAttendanceNotificationPlan.
export async function notifyScoresForPeriod(classOfferingId, period, userId) {
  return writeOrQueue(
    QUEUE_OP.NOTIFY_COMPONENT_SCORES,
    { classOfferingId, period, userId },
    () => runScoreNotification(classOfferingId, period, userId)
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
