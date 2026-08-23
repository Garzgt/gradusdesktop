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

async function fetchStudentNumberMap(classOfferingId) {
  const { data, error } = await supabase
    .from('class_students')
    .select('student_id, students(student_number)')
    .eq('class_offering_id', classOfferingId)
    .eq('is_active', true)
  if (error) throw error
  const map = {}
  for (const r of (data ?? [])) {
    const num = r.students?.student_number
    if (num != null) map[String(num)] = r.student_id
  }
  return map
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

  // 7. Fetch grades, student number map, and class info in parallel
  const gradesFetcher = period === 'midterm'
    ? fetchMidtermGradesForExport(classOfferingId)
    : fetchFinalGradesForExport(classOfferingId)

  const [studentNumMap, gradeMap, classInfo] = await Promise.all([
    fetchStudentNumberMap(classOfferingId),
    gradesFetcher,
    fetchClassInfo(classOfferingId),
  ])

  // 8. Fill grades into rows 9+ by matching col B (student number)
  ws.eachRow((row, rowNum) => {
    if (rowNum < 9) return
    const studentNum = String(row.getCell(2).value ?? '').trim()
    const studentId = studentNumMap[studentNum]
    if (!studentId) return

    const cell = row.getCell(5) // Column E

    if (period === 'midterm') {
      // Midterm export: write midterm term grade + incentive (matches the xlsx AVERAGE!F
      // column, AG7+I14 — the incentive is already part of the official midterm submission)
      const gradeRow = gradeMap[studentId]
      const label = gradeRow?.term_grade_label
      const isDropped = label === 'DRP' || label === 'FA'
      const grade = !isDropped && gradeRow?.term_grade_numeric != null
        ? Number(gradeRow.term_grade_numeric) + (Number(gradeRow.incentive_points) || 0) : null
      if (grade !== null) cell.value = Number(grade.toFixed(2))
      else if (isDropped) cell.value = label
    } else {
      // Final export: write computed final grade (midterm*0.5 + finalTerm*0.5, rounded)
      const entry = gradeMap[studentId]
      if (!entry) return
      if (entry.grade !== null) cell.value = entry.grade
      else if (entry.label === 'DRP' || entry.label === 'FA') cell.value = entry.label
    }
  })

  // 9. Write buffer and trigger download
  const buffer = await workbook.xlsx.writeBuffer()
  const dlBlob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const { sectionCode, subjectCode } = classInfo
  const filename = `${sectionCode}_${subjectCode}_${periodLabel}.xlsx`

  const url = URL.createObjectURL(dlBlob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
