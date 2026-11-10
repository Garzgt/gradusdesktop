import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveStudents } from '@/features/Attendance/services/attendanceService'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { notifyStudentsIndividually } from '@/services/notificationService'
import { buildFinalGradeItem } from '@/features/Gradebook/services/scoreBreakdownHelpers'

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

// Only the overall Final Grade (from `grades`, the consolidated posted result) is notified from
// Finalize Grades — the per-item quiz/activity/recitation/exam/period-grade breakdown is a
// separate, teacher-triggered "Notify Students" action on the Scores tab (componentScoresService.js),
// so a teacher can let students know mid-term scores are in without needing to finalize the whole
// class first. Fetches `grades` + whatever was logged for 'final_grade_overall' per student, and
// only notifies students whose overall result actually changed since the last time this class
// notified them — re-finalizing with no real change sends nothing.
async function buildFinalGradeNotificationPlan(classOfferingId, studentIds, classLabel) {
  const [
    { data: gradeRecords, error: gradesErr },
    { data: existingLog, error: logErr },
  ] = await Promise.all([
    supabase.from('grades')
      .select('student_id, final_points, equivalent_grade, remarks')
      .eq('class_offering_id', classOfferingId)
      .in('student_id', studentIds),
    supabase.from('grade_finalize_notifications')
      .select('student_id, notified_value')
      .eq('class_offering_id', classOfferingId)
      .eq('item_key', 'final_grade_overall')
      .in('student_id', studentIds),
  ])
  if (gradesErr) throw gradesErr
  if (logErr) throw logErr

  const gradeByStudent = {}
  for (const g of gradeRecords ?? []) gradeByStudent[g.student_id] = g
  const loggedMap = {}
  for (const row of existingLog ?? []) loggedMap[row.student_id] = row.notified_value

  const toNotify = []
  const logUpserts = []
  for (const studentId of studentIds) {
    const item = buildFinalGradeItem(gradeByStudent[studentId] ?? null, classLabel)
    if (!item) continue
    const prevValue = loggedMap[studentId]
    const changed = prevValue === undefined || prevValue !== item.value
    logUpserts.push({ class_offering_id: classOfferingId, student_id: studentId, item_key: item.key, notified_value: item.value })
    if (changed) toNotify.push({ studentId, title: item.title, message: item.message })
  }
  return { toNotify, logUpserts }
}

// grade_posted is the only notification type that's both a real value in the live DB enum and
// one Mobile's NotificationCard actually has an icon/color for — see the plan doc for the full
// enum audit. Only students whose overall final grade actually changed since the last time this
// class notified them get a fresh notification.
export async function notifyGradePosted(classOfferingId, studentIds) {
  console.log('[ACHIEVER-DEBUG] notifyGradePosted called with:', { classOfferingId, studentIds })
  try {
    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const classLabel = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'

    const { toNotify, logUpserts } = await buildFinalGradeNotificationPlan(classOfferingId, studentIds, classLabel)
    console.log('[ACHIEVER-DEBUG] notifyGradePosted toNotify:', toNotify)

    if (logUpserts.length > 0) {
      const { error } = await supabase
        .from('grade_finalize_notifications')
        .upsert(logUpserts, { onConflict: 'class_offering_id,student_id,item_key' })
      if (error) throw error
    }

    const sentCount = await notifyStudentsIndividually(toNotify.map(({ studentId, title, message }) => ({
      studentId,
      notificationType: 'grade_posted',
      title,
      message,
      metadata: { class_offering_id: classOfferingId },
    })))
    console.log('[ACHIEVER-DEBUG] notifyGradePosted -> notifyStudentsIndividually returned:', sentCount)
  } catch (err) { console.error('[ACHIEVER-DEBUG] notifyGradePosted threw:', err) }
}

const HONOR_LABELS = {
  presidents_list: "President's List",
  deans_list:      "Dean's List",
}

// Only presidents_list/deans_list (auto_award_honors) are covered here — top25_university
// is a whole-cohort recalculation on every post (many students can shift in/out of the
// ranking at once), which is a different diffing problem and out of scope for this notifier.
async function fetchHonorSnapshot(termId, studentIds) {
  if (!termId || !studentIds?.length) return {}
  const { data, error } = await supabase
    .from('academic_honors')
    .select('student_id, honor_type, gwa')
    .eq('term_id', termId)
    .in('student_id', studentIds)
    .in('honor_type', ['presidents_list', 'deans_list'])
  if (error) throw error
  const map = {}
  for (const row of data ?? []) map[row.student_id] = { honorType: row.honor_type, gwa: row.gwa }
  return map
}

// auto_award_honors() deletes+reinserts the academic_honors row on every qualifying re-post,
// even when the honor_type hasn't actually changed — so diffing on row identity would re-notify
// on every correction. Comparing honor_type before vs. after this specific post instead means a
// student only gets notified on a genuine new award or an upgrade (e.g. Dean's -> President's),
// never on a re-post that leaves their standing unchanged.
export async function notifyNewAchievers(termId, termLabel, studentIds, beforeMap) {
  console.log('[ACHIEVER-DEBUG] notifyNewAchievers called with:', { termId, termLabel, studentIds, beforeMap })
  try {
    const afterMap = await fetchHonorSnapshot(termId, studentIds)
    console.log('[ACHIEVER-DEBUG] afterMap:', afterMap)
    const toNotify = studentIds
      .filter(id => afterMap[id] && afterMap[id].honorType !== beforeMap[id]?.honorType)
      .map(id => {
        const { honorType, gwa } = afterMap[id]
        const label = HONOR_LABELS[honorType]
        return {
          studentId: id,
          notificationType: 'achiever_awarded',
          title: 'Congratulations, Achiever!',
          message: `You've earned a spot on the ${label} for ${termLabel} with a GWA of ${Number(gwa).toFixed(4)}. Generate your certificate in My Recognition.`,
          metadata: { term_id: termId, honor_type: honorType },
        }
      })
    console.log('[ACHIEVER-DEBUG] toNotify list:', toNotify)
    if (toNotify.length === 0) {
      console.log('[ACHIEVER-DEBUG] Nothing to notify — no honor_type change detected for any student.')
      return
    }
    const sentCount = await notifyStudentsIndividually(toNotify)
    console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually returned:', sentCount)
  } catch (err) {
    console.error('[ACHIEVER-DEBUG] notifyNewAchievers threw:', err)
  }
}

// Exported so syncRunner's offline-queue replay of POST_GRADES can run the identical before/after
// honor diff as the direct online path — whichever path a given post happens to take depending on
// connectivity at that moment must never silently skip the achiever notification.
export async function snapshotHonorsBeforePost(classOfferingId, studentIds) {
  console.log('[ACHIEVER-DEBUG] snapshotHonorsBeforePost called with:', { classOfferingId, studentIds })
  const { data: offeringRow, error: offErr } = await supabase
    .from('class_offerings')
    .select('term_id, academic_terms(school_year, semester, is_summer)')
    .eq('id', classOfferingId)
    .maybeSingle()
  if (offErr) console.error('[ACHIEVER-DEBUG] class_offerings lookup failed:', offErr)
  const termId = offeringRow?.term_id ?? null
  const term = offeringRow?.academic_terms
  const termLabel = term
    ? `${term.is_summer ? 'Summer Term' : (term.semester === 1 ? '1st Sem' : '2nd Sem')} ${term.school_year}`
    : 'this term'
  const beforeHonorMap = await fetchHonorSnapshot(termId, studentIds)
  console.log('[ACHIEVER-DEBUG] snapshotHonorsBeforePost result:', { termId, termLabel, beforeHonorMap })
  return { termId, termLabel, beforeHonorMap }
}

export async function postGrades(classOfferingId, userId, gradeRows) {
  console.log('[ACHIEVER-DEBUG] postGrades ENTERED with:', { classOfferingId, userId, studentCount: gradeRows?.length })
  const now = new Date().toISOString()
  patchPostedStatus(classOfferingId, 'posted', now, gradeRows)

  return writeOrQueue(
    QUEUE_OP.POST_GRADES,
    { classOfferingId, userId, now, gradeRows },
    async () => {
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
      console.log('[ACHIEVER-DEBUG] postGrades: writes done, about to call notifyGradePosted then notifyNewAchievers')
      await notifyGradePosted(classOfferingId, studentIds)
      await notifyNewAchievers(termId, termLabel, studentIds, beforeHonorMap)
      console.log('[ACHIEVER-DEBUG] postGrades: both notify calls completed without throwing')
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
      // Un-finalizing invalidates whatever "all subjects posted and passing" state a prior
      // finalize may have qualified these students for -- fetch who's affected (and which term)
      // *before* reverting status, so any academic_honors row the posting trigger created for
      // them can be revoked below. Otherwise a later re-finalize's trigger-driven insert hits
      // academic_honors_student_term_unique, since the stale row from this cycle was never removed.
      const [{ data: postedGrades }, { data: offering }] = await Promise.all([
        supabase.from('grades')
          .select('student_id')
          .eq('class_offering_id', classOfferingId)
          .eq('status', 'posted'),
        supabase.from('class_offerings')
          .select('term_id')
          .eq('id', classOfferingId)
          .maybeSingle(),
      ])
      const affectedStudentIds = [...new Set((postedGrades ?? []).map(g => g.student_id))]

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

      if (offering?.term_id && affectedStudentIds.length > 0) {
        const { error: honorsErr } = await supabase
          .from('academic_honors')
          .delete()
          .eq('term_id', offering.term_id)
          .in('student_id', affectedStudentIds)
        if (honorsErr) console.warn('[unpostGrades] failed to revoke academic_honors (non-fatal):', honorsErr.message)
      }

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
