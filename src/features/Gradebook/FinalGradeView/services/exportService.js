import ExcelJS from 'exceljs'
import { supabase } from '@/config/supabase'

async function fetchClassInfo(classOfferingId) {
  const { data, error } = await supabase
    .from('class_offerings')
    .select('sections(section_code), subjects(subject_code)')
    .eq('id', classOfferingId)
    .single()
  if (error) return { sectionCode: '', subjectCode: '' }
  return {
    sectionCode: data?.sections?.section_code ?? '',
    subjectCode: data?.subjects?.subject_code ?? '',
  }
}

// ClasslistImportModal already records the uploaded file's original name on every import
// (classlist_import_logs.file_name) — no new storage needed, just reading it back. A class can
// have several import log rows (one per re-import), so this takes the most recent one, matching
// the template.xlsx download above, which is also always whatever was uploaded LAST. Returns
// null for a class offering with no import log at all (every row is manually added, or the
// best-effort log insert at import time failed), which is the signal to fall back to the
// generated name below.
async function fetchLatestImportFileName(classOfferingId) {
  const { data, error } = await supabase
    .from('classlist_import_logs')
    .select('file_name')
    .eq('class_offering_id', classOfferingId)
    .order('imported_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  return data?.file_name ?? null
}

// The exported sheet's row SET comes from here, not from the stored template — see
// exportGradesheet step 8. Fetched live (no readOrCache) rather than through the shared
// fetchActiveStudents, because an export is a file handed to the registrar: a stale cached
// roster has no business being authoritative for it, and the template download this function
// already does is itself a hard network requirement, so this adds no new offline failure mode.
// Sorted last name then first name — same order the on-screen tables use and the same order the
// PSU portal's own sample files ship in.
async function fetchActiveRosterForExport(classOfferingId) {
  const { data, error } = await supabase
    .from('class_students')
    .select('student_id, students(student_number, first_name, middle_name, last_name, sex)')
    .eq('class_offering_id', classOfferingId)
    .eq('is_active', true)
  if (error) throw error
  const rows = (data ?? []).sort((a, b) => {
    const la = a.students?.last_name ?? ''
    const lb = b.students?.last_name ?? ''
    if (la !== lb) return la.localeCompare(lb)
    return (a.students?.first_name ?? '').localeCompare(b.students?.first_name ?? '')
  })
  return rows.map(r => ({
    studentId:     r.student_id,
    studentNumber: r.students?.student_number ?? '',
    firstName:     r.students?.first_name ?? '',
    middleName:    r.students?.middle_name ?? null,
    lastName:      r.students?.last_name ?? '',
    sex:           r.students?.sex ?? '',
  }))
}

// The PSU portal's own name format is "LAST, First M." — last name in caps, everything else
// as entered (confirmed against Rules/Desktop/TeacherImport/35112_MS 323.xlsx, e.g.
// "ADDURU, Shane Q."). Deliberately not one of the fullName() helpers already duplicated across
// the Gradebook pages — those upper-case the WHOLE name for on-screen scanability, which the
// registrar's actual file does not do.
function formatPortalName(s) {
  const mid = s.middleName ? ` ${s.middleName[0].toUpperCase()}.` : ''
  return `${s.lastName.toUpperCase()}, ${s.firstName}${mid}`
}

async function fetchMidtermGradesForExport(classOfferingId) {
  const { data, error } = await supabase
    .from('grade_components')
    .select('student_id, term_grade_numeric, term_grade_label, incentive_points')
    .eq('class_offering_id', classOfferingId)
    .eq('period', 'midterm')
  if (error) throw error
  const map = {}
  for (const row of (data ?? [])) map[row.student_id] = row
  return map
}

async function fetchFinalGradesForExport(classOfferingId) {
  // Fetch both periods (fallback for not-yet-posted classes) plus the posted grades record,
  // which is authoritative once it exists — it's the only place incentive points are baked in.
  // Without preferring it here, an exported sheet would silently disagree with what was posted.
  const [{ data: midData, error: midErr }, { data: finData, error: finErr }, { data: postedData, error: postedErr }] = await Promise.all([
    supabase.from('grade_components').select('student_id, term_grade_numeric, term_grade_label, incentive_points').eq('class_offering_id', classOfferingId).eq('period', 'midterm'),
    supabase.from('grade_components').select('student_id, term_grade_numeric, term_grade_label, incentive_points').eq('class_offering_id', classOfferingId).eq('period', 'final'),
    supabase.from('grades').select('student_id, final_points, remarks').eq('class_offering_id', classOfferingId).eq('status', 'posted'),
  ])
  if (midErr) throw midErr
  if (finErr) throw finErr
  if (postedErr) throw postedErr

  const midMap = {}
  for (const r of (midData ?? [])) midMap[r.student_id] = r
  const finMap = {}
  for (const r of (finData ?? [])) finMap[r.student_id] = r
  const postedMap = {}
  for (const r of (postedData ?? [])) postedMap[r.student_id] = r

  // Build a combined map: student_id → { grade, label }
  const allIds = new Set([...Object.keys(midMap), ...Object.keys(finMap), ...Object.keys(postedMap)])
  const map = {}
  for (const id of allIds) {
    const mid = midMap[id]
    const fin = finMap[id]
    const posted = postedMap[id]

    if (posted) {
      if (posted.remarks === 'DROPPED') {
        const label = mid?.term_grade_label === 'DRP' || fin?.term_grade_label === 'DRP' ? 'DRP' : 'FA'
        map[id] = { grade: null, label }
      } else if (posted.final_points != null) {
        map[id] = { grade: Math.round(Number(posted.final_points)), label: 'NORMAL' }
      } else {
        map[id] = { grade: null, label: 'INC' }
      }
      continue
    }

    const isDropped = mid?.term_grade_label === 'FA' || mid?.term_grade_label === 'DRP'
                   || fin?.term_grade_label === 'FA' || fin?.term_grade_label === 'DRP'
    if (isDropped) {
      const label = mid?.term_grade_label === 'DRP' || fin?.term_grade_label === 'DRP' ? 'DRP' : 'FA'
      map[id] = { grade: null, label }
    } else {
      const midGrade = mid?.term_grade_numeric != null ? Number(mid.term_grade_numeric) : null
      const finGrade = fin?.term_grade_numeric != null ? Number(fin.term_grade_numeric) : null
      if (midGrade !== null && finGrade !== null) {
        const midIncentive = Number(mid?.incentive_points) || 0
        const finIncentive = Number(fin?.incentive_points) || 0
        map[id] = { grade: Math.round((midGrade + midIncentive) * 0.5 + (finGrade + finIncentive) * 0.5), label: 'NORMAL' }
      } else {
        map[id] = { grade: null, label: 'INC' }
      }
    }
  }
  return map
}

function formatDate(date) {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

// period: 'midterm' | 'final'
export async function exportGradesheet(classOfferingId, period) {
  // 1. Download the saved template file from Supabase Storage
  const { data: blob, error: dlError } = await supabase.storage
    .from('class-templates')
    .download(`${classOfferingId}/template.xlsx`)
  if (dlError) throw new Error('Template not found. Please re-import the classlist to enable export.')

  // 2. Load with ExcelJS — preserves ALL original styles, colors, fonts, alignments
  const arrayBuffer = await blob.arrayBuffer()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(arrayBuffer)

  const ws = workbook.getWorksheet('eClassRecord')
  if (!ws) throw new Error('Invalid template: "eClassRecord" sheet not found.')

  // 3. Hide rows 1-3 (metadata rows hidden in the original PSU template)
  ws.getRow(1).hidden = true
  ws.getRow(2).hidden = true
  ws.getRow(3).hidden = true

  // 4. Update period label in E4 (preserves original cell style)
  const periodLabel = period === 'midterm' ? 'Midterm' : 'Finals'
  ws.getCell('E4').value = periodLabel

  // 5. Auto-fill today's date in E7
  ws.getCell('E7').value = formatDate(new Date())

  // 6. Set column widths to match original template display
  ws.getColumn(1).width = 6   // A — row number
  ws.getColumn(2).width = 14  // B — student number
  ws.getColumn(3).width = 34  // C — full name
  ws.getColumn(4).width = 5   // D — sex
  ws.getColumn(5).width = 10  // E — term grade

  // 7. Fetch the CURRENT roster, grades, and class info in parallel.
  const gradesFetcher = period === 'midterm'
    ? fetchMidtermGradesForExport(classOfferingId)
    : fetchFinalGradesForExport(classOfferingId)

  const [roster, gradeMap, classInfo, importFileName] = await Promise.all([
    fetchActiveRosterForExport(classOfferingId),
    gradesFetcher,
    fetchClassInfo(classOfferingId),
    fetchLatestImportFileName(classOfferingId),
  ])

  // 8. Rewrite rows 9+ to match the roster exactly, in roster order.
  //
  // This used to be "fill whatever rows already exist in the stored template," matching by
  // student number read out of column B. That left a student who had since been removed from the
  // roster sitting in the file as a full name row (the template still had them; the lookup just
  // skipped writing their grade), and silently dropped a student enrolled after the classlist was
  // imported (no row in the template for them, and nothing ever added one). The export's row SET
  // is now the roster, not the stored file — the file is kept only for its header block (rows
  // 1-8, untouched above) and as a source of per-row cell styling.
  //
  // `styleSrc` is captured once, before any row is touched. row.cellCount === 0 is how a row
  // beyond what the template originally had (an append, for a student with no template row) is
  // told apart from an existing template row that should keep the style it already carries —
  // writing a cell's .value never changes its .style, so this check stays valid as the loop
  // proceeds even though it mutates row FIRST itself on the very first iteration.
  const FIRST = 9
  const styleSrc = ws.getRow(FIRST)
  const hasTemplateStyle = styleSrc.cellCount > 0

  roster.forEach((s, i) => {
    const row = ws.getRow(FIRST + i)
    if (row.cellCount === 0 && hasTemplateStyle) {
      for (let c = 1; c <= 5; c++) row.getCell(c).style = styleSrc.getCell(c).style
      row.height = styleSrc.height
    }

    row.getCell(1).value = i + 1
    // Written as a number when the student number is purely digits (matching how the real PSU
    // portal file stores it), falling back to string otherwise so a non-numeric number is never
    // silently coerced to NaN.
    row.getCell(2).value = /^\d+$/.test(s.studentNumber) ? Number(s.studentNumber) : s.studentNumber
    row.getCell(3).value = formatPortalName(s)
    row.getCell(4).value = s.sex ?? ''

    const cell = row.getCell(5) // Column E
    if (period === 'midterm') {
      // Midterm export: write midterm term grade + incentive (matches the xlsx AVERAGE!F
      // column, AG7+I14 — the incentive is already part of the official midterm submission).
      // Every branch assigns the cell explicitly, INC included (falls through to null) — the old
      // version only ever wrote a value, never cleared one, so a student with no computed grade
      // yet kept whatever the originally uploaded portal file happened to have in that cell.
      const gradeRow = gradeMap[s.studentId]
      const label = gradeRow?.term_grade_label
      const isDropped = label === 'DRP' || label === 'FA'
      const grade = !isDropped && gradeRow?.term_grade_numeric != null
        ? Number(gradeRow.term_grade_numeric) + (Number(gradeRow.incentive_points) || 0) : null
      cell.value = grade !== null ? Number(grade.toFixed(2)) : (isDropped ? label : null)
    } else {
      // Final export: write the computed final grade (midterm*0.5 + finalTerm*0.5, rounded).
      const entry = gradeMap[s.studentId]
      cell.value = entry?.grade != null ? entry.grade
        : (entry?.label === 'DRP' || entry?.label === 'FA') ? entry.label
        : null
    }
  })

  // Whatever the template had past the roster's own rows belonged to a student who is no longer
  // enrolled (or, for a row the import parser rejected outright, was never enrolled at all) —
  // drop it rather than leaving a ghost name row with a blank grade. Nothing sits below the data
  // block in a real PSU file (confirmed against the sample import), so this can't disturb
  // anything else on the sheet.
  //
  // ExcelJS's own ws.spliceRows(start, count) cannot remove a range that reaches the sheet's
  // last row: internally it only clears a row by copying a later surviving row DOWN into its
  // slot, and when the removed range runs all the way to the end there is no later row left to
  // copy — the shift loop's bounds (`nKeep > nEnd`) mean it silently does nothing. Confirmed
  // directly against a real PSU export: one bulk spliceRows(14, 61) call left rowCount and every
  // trailing row completely untouched. Removing one row at a time FROM THE END sidesteps this —
  // each single-row call is always removing the sheet's current actual last row, which the
  // library's start === nEnd fast path (or, once the backing array's cached length and the live
  // row number drift apart after the first removal, its general shift loop) does handle
  // correctly. Verified empirically: shrinks a 74-row sheet to 13 with no stale cells left behind.
  const lastKeep = FIRST + roster.length - 1
  for (let r = ws.rowCount; r > lastKeep; r--) ws.spliceRows(r, 1)

  // 9. Write buffer and trigger download
  const buffer = await workbook.xlsx.writeBuffer()
  const dlBlob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  // Reuse the exact name the teacher uploaded, if one was ever recorded — some PSU portal
  // re-submission flows expect the file handed back to carry the same name it was issued with.
  // Falls back to the generated section/subject/period name for a class with no import log at
  // all (every student added manually, or the import's own file_name log insert failed).
  const { sectionCode, subjectCode } = classInfo
  const filename = importFileName ?? `${sectionCode}_${subjectCode}_${periodLabel}.xlsx`

  const url = URL.createObjectURL(dlBlob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)

  // Returned so callers that log the export (Submission Center) can record what was actually
  // written instead of re-deriving their own, independent — and, before this fix, frequently
  // disagreeing — count of the roster.
  return { fileName: filename, studentCount: roster.length }
}
