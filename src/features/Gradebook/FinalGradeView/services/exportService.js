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

async function fetchTermGradesForExport(classOfferingId, period) {
  const { data, error } = await supabase
    .from('grade_components')
    .select('student_id, term_grade_numeric, term_grade_label')
    .eq('class_offering_id', classOfferingId)
    .eq('period', period)
  if (error) throw error
  const map = {}
  for (const row of (data ?? [])) map[row.student_id] = row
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
  const [studentNumMap, gradeMap, classInfo] = await Promise.all([
    fetchStudentNumberMap(classOfferingId),
    fetchTermGradesForExport(classOfferingId, period),
    fetchClassInfo(classOfferingId),
  ])

  // 8. Fill grades into rows 9+ by matching col B (student number)
  ws.eachRow((row, rowNum) => {
    if (rowNum < 9) return
    const studentNum = String(row.getCell(2).value ?? '').trim()
    const studentId = studentNumMap[studentNum]
    if (!studentId) return

    const gradeRow = gradeMap[studentId]
    const label = gradeRow?.term_grade_label
    const isDropped = label === 'DRP' || label === 'FA'
    const grade = !isDropped && gradeRow?.term_grade_numeric != null
      ? Number(gradeRow.term_grade_numeric) : null

    const cell = row.getCell(5) // Column E — term grade
    if (grade !== null) {
      cell.value = Number(grade.toFixed(2))
    } else if (isDropped) {
      cell.value = label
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
