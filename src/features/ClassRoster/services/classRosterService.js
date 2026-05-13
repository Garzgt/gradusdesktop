import { supabase } from '@/config/supabase'

export async function fetchSectionsForProgram(termId, programId, yearLevel) {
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
}

export async function ensureClassOffering({ teacherId, subjectId, termId, programId, sectionId }) {
  const { data: existing, error: fetchErr } = await supabase
    .from('class_offerings')
    .select('id')
    .eq('teacher_id', teacherId)
    .eq('subject_id', subjectId)
    .eq('term_id', termId)
    .eq('section_id', sectionId)
    .maybeSingle()
  if (fetchErr) throw fetchErr
  if (existing) return existing.id

  const { data: created, error: createErr } = await supabase
    .from('class_offerings')
    .insert({ teacher_id: teacherId, subject_id: subjectId, term_id: termId, program_id: programId, section_id: sectionId })
    .select('id')
    .single()
  if (createErr) throw createErr
  return created.id
}

export async function importClasslist({ classOfferingId, students, teacherUserId, fileName, portalClassId, portalSubjectCode, programId, yearLevel }) {
  const batchId = crypto.randomUUID()
  let added = 0, skipped = 0
  const warnings = []

  // Compute majority batch year from this import to set correct year per student
  const batchCounts = {}
  for (const row of students) {
    const b = String(row.studentNumber).slice(0, 4)
    if (/^\d{4}$/.test(b)) batchCounts[b] = (batchCounts[b] ?? 0) + 1
  }
  let majorBatch = null, maxBatchCount = 0
  for (const [yr, cnt] of Object.entries(batchCounts)) {
    if (cnt > maxBatchCount) { maxBatchCount = cnt; majorBatch = yr }
  }
  function studentYear(studentNumber) {
    if (!yearLevel || !majorBatch) return yearLevel ?? null
    const b = String(studentNumber).slice(0, 4)
    if (!/^\d{4}$/.test(b)) return yearLevel
    return Math.min(Math.max(yearLevel + (parseInt(majorBatch) - parseInt(b)), 1), 4)
  }

  for (const row of students) {
    const commaIdx   = row.name.indexOf(', ')
    const lastName   = commaIdx >= 0 ? row.name.slice(0, commaIdx).trim() : row.name.trim()
    const rest       = commaIdx >= 0 ? row.name.slice(commaIdx + 2).trim() : ''
    const parts      = rest.split(' ')
    const firstName  = parts[0] ?? ''
    const middleName = parts.slice(1).join(' ').replace(/\.$/, '') || null

    const { data: existing } = await supabase
      .from('students')
      .select('id')
      .eq('student_number', row.studentNumber)
      .maybeSingle()

    let studentId
    if (existing) {
      await supabase
        .from('students')
        .update({ first_name: firstName, middle_name: middleName, last_name: lastName, sex: row.sex })
        .eq('id', existing.id)
      studentId = existing.id
    } else {
      const { data: created, error: createErr } = await supabase
        .from('students')
        .insert({ student_number: row.studentNumber, first_name: firstName, middle_name: middleName, last_name: lastName, sex: row.sex, program_id: programId, import_source: 'classlist_import', current_year_level: studentYear(row.studentNumber) })
        .select('id')
        .single()
      if (createErr) { warnings.push(`${row.studentNumber}: ${createErr.message}`); skipped++; continue }
      studentId = created.id
    }

    const { data: enrolled } = await supabase
      .from('class_students')
      .select('id, is_active')
      .eq('class_offering_id', classOfferingId)
      .eq('student_id', studentId)
      .maybeSingle()

    if (enrolled) {
      if (!enrolled.is_active) {
        await supabase.from('class_students').update({ is_active: true, removed_at: null, remove_reason: null }).eq('id', enrolled.id)
        added++
      } else {
        skipped++
      }
    } else {
      const { error: enrollErr } = await supabase
        .from('class_students')
        .insert({ class_offering_id: classOfferingId, student_id: studentId, source: 'classlist_import', import_batch_id: batchId })
      if (enrollErr) { warnings.push(`${row.studentNumber}: ${enrollErr.message}`); skipped++ }
      else added++
    }
  }

  try {
    await supabase.from('classlist_import_logs').insert({
      class_offering_id: classOfferingId,
      imported_by: teacherUserId,
      portal_class_id: portalClassId ?? null,
      portal_subject_code: portalSubjectCode ?? null,
      file_name: fileName,
      student_count: students.length,
      new_count: added,
      updated_count: 0,
      skipped_count: skipped,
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
        student_number,
        first_name,
        middle_name,
        last_name,
        sex,
        current_year_level,
        programs ( code )
      )
    `)
    .in('class_offering_id', classOfferingIds)
    .order('added_at', { ascending: true })
  if (error) throw error
  return data ?? []
}
