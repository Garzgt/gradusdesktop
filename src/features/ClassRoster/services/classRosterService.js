import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { notifyStudents } from '@/services/notificationService'

// Best-effort patch of every cached roster array (keyed by class_offering_id list) so an
// offline remove/restore/edit is reflected immediately if the page reloads before the queue
// syncs. `match` finds the row to patch; `patch` is merged shallowly onto it.
function patchRosterCache(match, patch) {
  try {
    const prefix = 'gradus_cache_roster_'
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const rows = JSON.parse(localStorage.getItem(key))
      if (!Array.isArray(rows)) continue
      const idx = rows.findIndex(match)
      if (idx === -1) continue
      rows[idx] = { ...rows[idx], ...patch }
      localStorage.setItem(key, JSON.stringify(rows))
    }
  } catch { /* ignore */ }
}

export async function fetchSectionsForProgram(termId, programId, yearLevel) {
  const key = `sections_${termId}_${programId}_${yearLevel ?? 'all'}`
  return readOrCache(key, async () => {
    let query = supabase
      .from('sections')
      .select('id, section_code, year_level, semester')
      .eq('term_id', termId)
      .eq('program_id', programId)
      .eq('is_active', true)
      .order('section_code')
    if (yearLevel != null) query = query.eq('year_level', yearLevel)
    const { data, error } = await query
    if (error) throw error
    return data ?? []
  })
}

// Sections a specific teacher is actually scheduled to teach for a subject, read straight
// off schedule_entries. A subject can have multiple entries per section (e.g. lecture + lab
// blocks), so results are deduped by section_id, and other teachers' sections for the same
// subject are excluded — that's what keeps co-taught subjects from leaking sections.
//
// NOTE: schedule_entries.schedule_status is always "draft" in practice — the super-admin
// publish flow (app/(super-admin)/super-admin/scheduling/publish) only flips
// academic_terms.is_locked and never touches this column or schedule_publications, so it is
// NOT a usable publish signal. Callers must gate on the active term's is_locked flag
// themselves before calling this (see ActiveClassesPage).
export async function fetchTeacherScheduledSections(termId, subjectId, teacherId) {
  const key = `sched_sections_${termId}_${subjectId}_${teacherId}`
  return readOrCache(key, async () => {
    const { data, error } = await supabase
      .from('schedule_entries')
      .select('section_id, sections ( id, section_code, year_level, semester )')
      .eq('term_id', termId)
      .eq('subject_id', subjectId)
      .eq('teacher_id', teacherId)
    if (error) throw error

    const bySection = new Map()
    for (const row of data ?? []) {
      if (row.sections && !bySection.has(row.section_id)) bySection.set(row.section_id, row.sections)
    }
    return [...bySection.values()].sort((a, b) => a.section_code.localeCompare(b.section_code))
  })
}

export async function ensureClassOffering({ teacherId, subjectId, termId, programId, sectionId }) {
  const cacheKey = `gradus_cache_offering_${teacherId}_${subjectId}_${termId}_${sectionId}`

  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('class_offerings')
      .select('id, is_active')
      .eq('teacher_id', teacherId)
      .eq('subject_id', subjectId)
      .eq('term_id', termId)
      .eq('section_id', sectionId)
      .maybeSingle()
    if (fetchErr) throw fetchErr

    if (existing) {
      // A prior deactivated offering for this exact teacher+subject+term+section (e.g. from a
      // schedule reassignment that later got reverted) must be reactivated here — otherwise it
      // stays invisible to every is_active=true query (Dashboard, MyClasses) even though the
      // teacher just clicked "Enter" on it.
      if (!existing.is_active) {
        const { error: reactivateErr } = await supabase
          .from('class_offerings')
          .update({ is_active: true })
          .eq('id', existing.id)
        if (reactivateErr) throw reactivateErr
      }
      localStorage.setItem(cacheKey, existing.id)
      return existing.id
    }

    const { data: created, error: createErr } = await supabase
      .from('class_offerings')
      .insert({ teacher_id: teacherId, subject_id: subjectId, term_id: termId, program_id: programId, section_id: sectionId })
      .select('id')
      .single()
    if (createErr) throw createErr
    localStorage.setItem(cacheKey, created.id)
    return created.id
  } catch {
    // Offline fallback — return cached offering id if teacher entered this class before
    const cached = localStorage.getItem(cacheKey)
    if (cached) return cached
    throw new Error('Cannot open this class while offline. Please connect to the internet first.')
  }
}

export async function importClasslist({ classOfferingId, students, teacherUserId, fileName, portalClassId, portalSubjectCode, programId, yearLevel }) {
  const batchId  = crypto.randomUUID()
  const warnings = []

  // ── Year level from each student's own cohort, not a per-file guess ──────
  // Derived from the student's own student number (first 4 digits = the year they enrolled)
  // against the term this class actually belongs to — e.g. cohort 2023 in term 2026-2027 is
  // year (2026-2023)+1 = 4. This is deterministic per student regardless of which class or
  // which other students happen to be in this particular import file, unlike the previous
  // "majority batch in this file" heuristic, which could compute a different year for the same
  // student on every re-import depending on file composition — that's what silently drifted
  // students' year levels out of sync with reality. Falls back to the class's own declared
  // yearLevel when the term's school_year or the student's own number can't be parsed.
  const { data: offeringTerm } = await supabase
    .from('class_offerings')
    .select('academic_terms(school_year)')
    .eq('id', classOfferingId)
    .maybeSingle()
  const termStartYear = offeringTerm?.academic_terms?.school_year
    ? parseInt(offeringTerm.academic_terms.school_year.slice(0, 4), 10)
    : null

  // Transferees/shifters flagged `is_transferee` at registration have a student number that
  // reflects the year PSU admitted them, not their real academic standing — the cohort-math
  // formula would compute a wrong year for them (e.g. a transferee entering directly at 3rd
  // year would otherwise get computed as 1st year from their PSU admission-year number).
  // Instead, they get the same formula applied to their own `effective_cohort_year` (computed
  // once at registration from their self-reported year level) instead of their student number --
  // so they keep auto-advancing every term exactly like a regular student, just from a personal
  // baseline instead of one read off their number. A transferee who hasn't registered yet at
  // import time has no flag or baseline to use here -- they get treated as regular for this one
  // import, and their own later registration is what corrects the value going forward (see
  // setup_student_profile's ON CONFLICT override for is_transferee = true).
  const studentNumbers = students.map(row => row.studentNumber)
  const { data: existingStudents } = await supabase
    .from('students')
    .select('student_number, is_transferee, effective_cohort_year, current_year_level')
    .in('student_number', studentNumbers)
  const existingByNumber = {}
  for (const s of (existingStudents ?? [])) existingByNumber[s.student_number] = s

  function studentYear(studentNumber) {
    const known = existingByNumber[studentNumber]
    if (known?.is_transferee) {
      if (known.effective_cohort_year && termStartYear) {
        return Math.min(Math.max((termStartYear - known.effective_cohort_year) + 1, 1), 4)
      }
      return known.current_year_level ?? null
    }
    const b = String(studentNumber).slice(0, 4)
    if (!termStartYear || !/^\d{4}$/.test(b)) return yearLevel ?? null
    return Math.min(Math.max((termStartYear - parseInt(b, 10)) + 1, 1), 4)
  }

  // ── Parse all names up front ───────────────────────────────
  const parsed = students.map(row => {
    const commaIdx  = row.name.indexOf(', ')
    const lastName  = commaIdx >= 0 ? row.name.slice(0, commaIdx).trim() : row.name.trim()
    const rest      = commaIdx >= 0 ? row.name.slice(commaIdx + 2).trim() : ''
    const parts     = rest.split(' ')
    return {
      studentNumber: row.studentNumber,
      firstName:     parts[0] ?? '',
      middleName:    parts.slice(1).join(' ').replace(/\.$/, '') || null,
      lastName,
      sex:           row.sex,
    }
  })

  // ── 1. Upsert all students in one query ───────────────────
  const { data: upserted, error: upsertErr } = await supabase
    .from('students')
    .upsert(
      parsed.map(s => ({
        student_number:     s.studentNumber,
        first_name:         s.firstName,
        middle_name:        s.middleName,
        last_name:          s.lastName,
        sex:                s.sex,
        program_id:         programId,
        import_source:      'classlist_import',
        current_year_level: studentYear(s.studentNumber),
      })),
      { onConflict: 'student_number', ignoreDuplicates: false }
    )
    .select('id, student_number')
  if (upsertErr) throw new Error('Failed to upsert students: ' + upsertErr.message)

  const idMap = {}
  for (const s of (upserted ?? [])) idMap[s.student_number] = s.id

  const studentIds = []
  for (const s of parsed) {
    if (idMap[s.studentNumber]) studentIds.push(idMap[s.studentNumber])
    else warnings.push(`${s.studentNumber}: could not resolve after upsert`)
  }

  if (studentIds.length === 0) {
    return { added: 0, skipped: 0, warnings, total: students.length }
  }

  // ── 2. Fetch existing enrollments in one query ────────────
  const { data: existing, error: existErr } = await supabase
    .from('class_students')
    .select('id, student_id, is_active')
    .eq('class_offering_id', classOfferingId)
    .in('student_id', studentIds)
  if (existErr) throw new Error('Failed to check enrollments: ' + existErr.message)

  const enrolledMap = {}
  for (const e of (existing ?? [])) enrolledMap[e.student_id] = e

  // ── 3. Categorize ─────────────────────────────────────────
  const toInsert         = []
  const toReactivate     = []
  const newlyEnrolledIds = [] // student_id, for the "you're enrolled" notification below
  let   skipped          = 0

  for (const sid of studentIds) {
    const e = enrolledMap[sid]
    if (!e) {
      toInsert.push({ class_offering_id: classOfferingId, student_id: sid, source: 'classlist_import', import_batch_id: batchId })
      newlyEnrolledIds.push(sid)
    } else if (!e.is_active) {
      toReactivate.push(e.id)
      newlyEnrolledIds.push(sid)
    } else {
      skipped++
    }
  }

  // ── 4. Bulk insert new enrollments ────────────────────────
  if (toInsert.length > 0) {
    const { error: insertErr } = await supabase.from('class_students').insert(toInsert)
    if (insertErr) throw new Error('Failed to enroll students: ' + insertErr.message)
  }

  // ── 5. Bulk reactivate previously removed students ────────
  if (toReactivate.length > 0) {
    const { error: reactErr } = await supabase
      .from('class_students')
      .update({ is_active: true, removed_at: null, remove_reason: null })
      .in('id', toReactivate)
    if (reactErr) warnings.push(`Could not reactivate ${toReactivate.length} student(s): ${reactErr.message}`)
  }

  const added = toInsert.length + toReactivate.length

  // ── 6. Notify newly enrolled students ─────────────────────
  // Re-importing an already-enrolled student does NOT re-notify them (they're in `skipped`,
  // not `newlyEnrolledIds`) — only a genuinely new or reactivated enrollment does. notifyStudents
  // already silently skips any student with no linked Mobile account yet.
  if (newlyEnrolledIds.length > 0) {
    try {
      const { data: cls } = await supabase
        .from('class_offerings')
        .select('subjects(subject_code, title), sections(section_code)')
        .eq('id', classOfferingId)
        .maybeSingle()
      const sub = cls?.subjects
      const sec = cls?.sections
      const classLabel = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'a class'
      await notifyStudents(newlyEnrolledIds, {
        notificationType: 'general',
        title: 'Enrolled in a New Class',
        message: `You have been officially enrolled in ${classLabel}.`,
        metadata: { class_offering_id: classOfferingId },
      })
    } catch (_) { /* non-fatal, matches the classlist_import_logs try/catch right below it */ }
  }

  // ── 7. Log import ─────────────────────────────────────────
  try {
    await supabase.from('classlist_import_logs').insert({
      class_offering_id:   classOfferingId,
      imported_by:         teacherUserId,
      portal_class_id:     portalClassId ?? null,
      portal_subject_code: portalSubjectCode ?? null,
      file_name:           fileName,
      student_count:       students.length,
      new_count:           added,
      updated_count:       0,
      skipped_count:       skipped,
      import_batch_id:     batchId,
    })
  } catch (_) { /* log failure is non-fatal */ }

  return { added, skipped, warnings, total: students.length }
}

export async function fetchClassOffering(teacherId, subjectId, termId) {
  const { data, error } = await supabase
    .from('class_offerings')
    .select(`
      id,
      section_id,
      sections ( section_code, year_level, semester )
    `)
    .eq('teacher_id', teacherId)
    .eq('subject_id', subjectId)
    .eq('term_id', termId)
    .eq('is_active', true)
  if (error) throw error
  return data ?? []
}

export async function fetchRosterStudents(classOfferingIds) {
  if (classOfferingIds.length === 0) return []
  const key = classOfferingIds.sort().join('_')
  return readOrCache(`roster_${key}`, async () => {
    const { data, error } = await supabase
      .from('class_students')
      .select(`
        id,
        class_offering_id,
        source,
        is_active,
        added_at,
        students (
          id,
          user_id,
          student_number,
          first_name,
          middle_name,
          last_name,
          sex,
          contact_number,
          current_year_level,
          is_transferee,
          programs ( code )
        )
      `)
      .in('class_offering_id', classOfferingIds)
      .order('added_at', { ascending: true })
    if (error) throw error
    return data ?? []
  })
}

export async function removeStudentFromRoster(classStudentId, reason) {
  const removedAt = new Date().toISOString()
  patchRosterCache(r => r.id === classStudentId, { is_active: false, removed_at: removedAt, remove_reason: reason || null })
  return writeOrQueue(
    QUEUE_OP.REMOVE_STUDENT,
    { classStudentId, reason: reason || null, removedAt },
    async () => {
      const { error } = await supabase
        .from('class_students')
        .update({ is_active: false, removed_at: removedAt, remove_reason: reason || null })
        .eq('id', classStudentId)
      if (error) throw error
    }
  )
}

export async function restoreStudentToRoster(classStudentId) {
  patchRosterCache(r => r.id === classStudentId, { is_active: true, removed_at: null, remove_reason: null })
  return writeOrQueue(
    QUEUE_OP.RESTORE_STUDENT,
    { classStudentId },
    async () => {
      const { error } = await supabase
        .from('class_students')
        .update({ is_active: true, removed_at: null, remove_reason: null })
        .eq('id', classStudentId)
      if (error) throw error
    }
  )
}

export async function lookupStudentByNumber(studentNumber) {
  const { data, error } = await supabase
    .from('students')
    .select('id, student_number, first_name, middle_name, last_name, sex, current_year_level, programs ( code )')
    .eq('student_number', studentNumber.trim())
    .maybeSingle()
  if (error) throw error
  return data
}

export async function enrollStudent({ classOfferingId, studentId }) {
  const { data: existing } = await supabase
    .from('class_students')
    .select('id, is_active')
    .eq('class_offering_id', classOfferingId)
    .eq('student_id', studentId)
    .maybeSingle()

  let reactivated
  if (existing) {
    if (existing.is_active) throw new Error('Student is already enrolled in this class.')
    const { error } = await supabase
      .from('class_students')
      .update({ is_active: true, removed_at: null, remove_reason: null })
      .eq('id', existing.id)
    if (error) throw error
    reactivated = true
  } else {
    const { error } = await supabase
      .from('class_students')
      .insert({ class_offering_id: classOfferingId, student_id: studentId, source: 'manual_add' })
    if (error) throw error
    reactivated = false
  }

  // Same "you're officially enrolled" notification as classlist import (importClasslist) — covers
  // both "Add Student" paths since createAndEnrollStudent calls through here too. notifyStudents
  // already silently skips this if the student has no linked Mobile account yet (always true for
  // a brand-new record createAndEnrollStudent just created).
  try {
    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const classLabel = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'a class'
    await notifyStudents([studentId], {
      notificationType: 'general',
      title: 'Enrolled in a New Class',
      message: `You have been officially enrolled in ${classLabel}.`,
      metadata: { class_offering_id: classOfferingId },
    })
  } catch (_) { /* non-fatal */ }

  return { reactivated }
}

export async function fetchImportHistory(classOfferingId) {
  const { data, error } = await supabase
    .from('classlist_import_logs')
    .select('id, file_name, student_count, new_count, skipped_count, import_batch_id, created_at')
    .eq('class_offering_id', classOfferingId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data ?? []
}

export async function undoImportBatch(importBatchId) {
  const { error } = await supabase
    .from('class_students')
    .update({ is_active: false, removed_at: new Date().toISOString(), remove_reason: 'Import undone' })
    .eq('import_batch_id', importBatchId)
    .eq('is_active', true)
  if (error) throw error
}

export async function hardDeleteRoster(classOfferingId) {
  // Refuse outright if grades are currently finalized/locked for this class — clearing the
  // roster out from under posted grades would strand academic_honors and audit history with no
  // clean way to reconstruct them. The teacher must explicitly Unfinalize first (Finalize Grades
  // tab / unpostGrades()), which already correctly revokes academic_honors and writes an audit
  // log entry — reusing that path instead of duplicating its cleanup logic here.
  const { data: settings, error: settingsCheckErr } = await supabase
    .from('grade_sheet_settings')
    .select('is_locked')
    .eq('class_offering_id', classOfferingId)
    .maybeSingle()
  if (settingsCheckErr) throw settingsCheckErr
  if (settings?.is_locked) {
    throw new Error('Grades are finalized for this class. Unfinalize them first (Finalize Grades tab) before clearing the roster.')
  }

  // Delete all related student data first, then the roster itself. Each failure is collected
  // (not swallowed) — a missing DELETE RLS policy on any of these tables must surface to the
  // teacher as a partial result, not report as a clean "permanently deleted" success while
  // stale grade config / import history silently survives for the next import to pick up.
  //
  // grade_audit_logs and grade_export_logs are deliberately NOT included — they're audit trails,
  // and an audit log that the audited teacher can erase defeats its own purpose. They're left
  // in place permanently, even after a hard roster clear.
  const tables = [
    'grade_attendance_entries',
    'grade_components',
    'grade_period_settings',
    'grades',
    'classlist_import_logs',
    // Without these two, a stale notification log survives a hard clear — if this offering is
    // later re-imported and re-graded/re-attended, the notify diff (computeNotificationCandidates /
    // buildAttendanceNotificationPlan / buildFinalGradeNotificationPlan) could wrongly compare
    // fresh values against leftover pre-clear ones instead of treating them as genuinely new.
    'grade_finalize_notifications',
    'attendance_meeting_notifications',
  ]

  const warnings = []
  for (const table of tables) {
    const { error } = await supabase
      .from(table)
      .delete()
      .eq('class_offering_id', classOfferingId)
    if (error) warnings.push(`${table}: ${error.message}`)
  }

  // Reset grading settings to defaults. DELETE may lack RLS permission, so always UPDATE
  // to zero out all fields — UPDATE permission is already granted (teachers can save settings).
  await supabase
    .from('grade_sheet_settings')
    .delete()
    .eq('class_offering_id', classOfferingId)
  const { error: settingsErr } = await supabase
    .from('grade_sheet_settings')
    .update({
      class_type: 'non_lab',
      weight_attendance: 0, weight_quizzes: 0, weight_activities: 0,
      weight_recitation: 0, weight_laboratory: 0, weight_major_exam: 0,
      q1_max: 0, q2_max: 0, q3_max: 0, q4_max: 0, q5_max: 0,
      a1_max: 0, a2_max: 0, a3_max: 0, a4_max: 0, a5_max: 0,
      recitation_max: 100, lab_max: 30, exam_max: 100,
      transmutation_base: 50,
      is_locked: false,
    })
    .eq('class_offering_id', classOfferingId)
  if (settingsErr) warnings.push(`grade_sheet_settings: ${settingsErr.message}`)

  // Finally delete the roster enrollment records
  const { error, count } = await supabase
    .from('class_students')
    .delete({ count: 'exact' })
    .eq('class_offering_id', classOfferingId)
  if (error) throw error
  if (count === 0) throw new Error('No records were deleted. Run the DELETE RLS policy in Supabase first — see the danger zone SQL migration.')

  // Bust all localStorage caches tied to this class offering so stale
  // max scores, attendance, and component data don't survive a re-import
  try {
    const keysToRemove = Object.keys(localStorage).filter(k => k.includes(classOfferingId))
    keysToRemove.forEach(k => localStorage.removeItem(k))
  } catch { /* ignore */ }

  return { deletedCount: count, warnings }
}

export async function restoreImportBatch(importBatchId) {
  // Only restores students that were removed specifically by an undo — not manually removed ones
  const { error } = await supabase
    .from('class_students')
    .update({ is_active: true, removed_at: null, remove_reason: null })
    .eq('import_batch_id', importBatchId)
    .eq('remove_reason', 'Import undone')
  if (error) throw error
}

const EDIT_FIELD_LABELS = {
  first_name:     'First Name',
  middle_name:    'Middle Name',
  last_name:      'Last Name',
  sex:            'Gender',
  student_number: 'Student No.',
}

// Shared between the direct online path below and syncRunner's replay of a queued edit — exported
// so both apply the exact same update + diff + notify sequence, same reasoning as
// markStudentAttendanceOnline. Reads the row BEFORE updating so it can tell the student exactly
// which fields actually changed, and says nothing at all when a save left everything the same
// (e.g. clicking Save Changes without editing anything).
export async function updateStudentOnline(studentId, fields) {
  const { data: before } = await supabase
    .from('students')
    .select('first_name, middle_name, last_name, sex, student_number')
    .eq('id', studentId)
    .maybeSingle()

  const { error } = await supabase
    .from('students')
    .update(fields)
    .eq('id', studentId)
  if (error) {
    // 23505 = unique_violation — student_number has a uniqueness constraint (it's the natural
    // key classlist imports upsert against), so a typo'd correction that collides with another
    // student's number needs a message a teacher can actually act on, not a raw Postgres error.
    if (error.code === '23505') {
      throw new Error(`Student No. "${fields.student_number}" is already used by another student.`)
    }
    throw error
  }

  if (!before) return
  const changedLabels = []
  for (const [key, label] of Object.entries(EDIT_FIELD_LABELS)) {
    if (!(key in fields)) continue
    if (String(before[key] ?? '') !== String(fields[key] ?? '')) changedLabels.push(label)
  }
  if (changedLabels.length === 0) return

  try {
    await notifyStudents([studentId], {
      notificationType: 'general',
      title: 'Profile Updated',
      message: `Your student profile has been updated: ${changedLabels.join(', ')}.`,
    })
  } catch { /* non-fatal, matches every other notifier in this app */ }
}

export async function updateStudent(studentId, { studentNumber, firstName, middleName, lastName, sex }) {
  const fields = { first_name: firstName, middle_name: middleName || null, last_name: lastName, sex }
  if (studentNumber !== undefined) fields.student_number = studentNumber

  // Patches the nested `students` sub-object (keyed by students.id, not class_students.id,
  // so this can't reuse the plain patchRosterCache helper above as-is).
  try {
    const prefix = 'gradus_cache_roster_'
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const rows = JSON.parse(localStorage.getItem(key))
      if (!Array.isArray(rows)) continue
      const idx = rows.findIndex(r => r.students?.id === studentId)
      if (idx === -1) continue
      rows[idx] = { ...rows[idx], students: { ...rows[idx].students, ...fields } }
      localStorage.setItem(key, JSON.stringify(rows))
    }
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.UPDATE_STUDENT,
    { studentId, fields },
    () => updateStudentOnline(studentId, fields)
  )
}

export async function createAndEnrollStudent({ studentNumber, firstName, middleName, lastName, sex, programId, yearLevel, classOfferingId }) {
  const { data: existing } = await supabase
    .from('students')
    .select('id')
    .eq('student_number', studentNumber.trim())
    .maybeSingle()

  let studentId
  if (existing) {
    studentId = existing.id
  } else {
    const { data: created, error: createErr } = await supabase
      .from('students')
      .insert({
        student_number: studentNumber.trim(),
        first_name: firstName.trim(),
        middle_name: middleName?.trim() || null,
        last_name: lastName.trim(),
        sex,
        program_id: programId,
        import_source: 'manual_add',
        current_year_level: yearLevel ?? null,
      })
      .select('id')
      .single()
    if (createErr) throw createErr
    studentId = created.id
  }

  return enrollStudent({ classOfferingId, studentId })
}
