import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { fetchActiveAssignments, formatUnits } from '@/features/MyClasses/services/classesService'

export async function fetchActiveTerm() {
  return readOrCache('active_term', async () => {
    const { data, error } = await supabase
      .from('academic_terms')
      .select('id, school_year, semester, is_summer, start_date, end_date, is_locked')
      .eq('is_active', true)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

export async function fetchTeacherRecord(userId) {
  return readOrCache(`teacher_${userId}`, async () => {
    const { data, error } = await supabase
      .from('teachers')
      .select('id, first_name, last_name, employee_no, employment_type')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    return data
  })
}

// Every subject the teacher is ASSIGNED this term (matches MyClasses' count), each annotated
// with how far along it is. A subject with no class_offerings yet (teacher hasn't clicked into
// a section on MyClasses) is still listed, marked opened:false — it used to be silently
// dropped, which made the dashboard undercount teachers who hadn't opened every class yet.
export async function fetchDashboardClasses(teacherId, termId) {
  return readOrCache(`dashboard_classes_${teacherId}_${termId}`, async () => {
    const assignments = await fetchActiveAssignments(teacherId, termId)
    if (!assignments.length) return []

    const [{ data: offerings, error }, { data: schedRows, error: schedErr }] = await Promise.all([
      supabase
        .from('class_offerings')
        .select('id, subject_id')
        .eq('teacher_id', teacherId)
        .eq('term_id', termId)
        .eq('is_active', true),
      // Sections this teacher is actually scheduled for, straight off schedule_entries — this
      // lets unopened subjects still show a real section count instead of going blank.
      supabase
        .from('schedule_entries')
        .select('subject_id, section_id')
        .eq('teacher_id', teacherId)
        .eq('term_id', termId),
    ])
    if (error) throw error
    if (schedErr) throw schedErr

    const scheduledBySubject = new Map()
    for (const row of (schedRows ?? [])) {
      if (!scheduledBySubject.has(row.subject_id)) scheduledBySubject.set(row.subject_id, new Set())
      scheduledBySubject.get(row.subject_id).add(row.section_id)
    }

    const offeringIds = (offerings ?? []).map(o => o.id)
    const [studRes, settRes] = offeringIds.length
      ? await Promise.allSettled([
          supabase.from('class_students').select('class_offering_id').in('class_offering_id', offeringIds).eq('is_active', true),
          supabase.from('grade_sheet_settings').select('class_offering_id, is_locked, weight_attendance, weight_quizzes, weight_activities, weight_recitation, weight_laboratory, weight_major_exam').in('class_offering_id', offeringIds),
        ])
      : []

    const studentCounts = {}, settMap = {}
    if (studRes?.status === 'fulfilled') {
      for (const r of (studRes.value.data ?? [])) {
        studentCounts[r.class_offering_id] = (studentCounts[r.class_offering_id] ?? 0) + 1
      }
    }
    if (settRes?.status === 'fulfilled') {
      for (const r of (settRes.value.data ?? [])) settMap[r.class_offering_id] = r
    }

    // Roll offerings up per subject. Locked/settings status is tracked as counts
    // (lockedCount/configuredCount out of sectionCount) rather than OR'd together, so a subject
    // taught in 2 sections doesn't show "Locked" when only one section is locked, and doesn't
    // hide the "No settings" warning just because one of its sections has settings.
    const bySubject = new Map()
    for (const o of (offerings ?? [])) {
      if (!bySubject.has(o.subject_id)) {
        bySubject.set(o.subject_id, { sectionCount: 0, studentCount: 0, lockedCount: 0, configuredCount: 0 })
      }
      const s = bySubject.get(o.subject_id)
      s.sectionCount += 1
      s.studentCount += studentCounts[o.id] ?? 0
      const settRow = settMap[o.id]
      if (settRow?.is_locked) s.lockedCount += 1
      // "Configured" = weights currently sum to 100 — the exact same rule Grading Settings
      // itself enforces before it will save. Checking weight_quizzes > 0 (the old approach)
      // false-negatives any teacher who legitimately sets quizzes to 0% of the grade, and
      // just checking the row exists false-positives a roster-cleared row (hardDeleteRoster
      // zeroes every weight but leaves the row in place).
      if (settRow) {
        const total = ['weight_attendance', 'weight_quizzes', 'weight_activities', 'weight_recitation', 'weight_laboratory', 'weight_major_exam']
          .reduce((sum, key) => sum + (Number(settRow[key]) || 0), 0)
        if (Math.round(total) === 100) s.configuredCount += 1
      }
    }

    return assignments.map(a => {
      const s = bySubject.get(a.subject_id) ?? { sectionCount: 0, studentCount: 0, lockedCount: 0, configuredCount: 0 }
      const opened = s.sectionCount > 0
      return {
        id:                    a.id,
        subjectCode:           a.subjects?.subject_code ?? '—',
        subjectTitle:          a.subjects?.title ?? '',
        creditUnits:           formatUnits(a.subjects),
        sectionCount:          s.sectionCount,
        scheduledSectionCount: scheduledBySubject.get(a.subject_id)?.size ?? 0,
        studentCount:          s.studentCount,
        lockedCount:           s.lockedCount,
        configuredCount:       s.configuredCount,
        opened,
        allLocked:     opened && s.lockedCount === s.sectionCount,
        someLocked:    s.lockedCount > 0 && s.lockedCount < s.sectionCount,
        // Mirrors allLocked/someLocked — without this middle state, a subject with 1 of 2
        // sections configured showed the exact same "No settings" badge as a subject with zero,
        // which reads as "nothing you did took effect" even though the first section saved fine.
        allConfigured:  opened && s.configuredCount === s.sectionCount,
        someConfigured: s.configuredCount > 0 && s.configuredCount < s.sectionCount,
        needsSettings: opened && s.configuredCount < s.sectionCount,
      }
    })
  })
}
