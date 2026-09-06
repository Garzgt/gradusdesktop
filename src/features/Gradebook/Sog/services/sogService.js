import ExcelJS from 'exceljs'
import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { writeOrQueue } from '@/services/offlineQueue'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getIsOnline } from '@/services/networkStatus'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '@/features/Attendance/services/attendanceService'
import { getComponentsFromQueue } from '@/features/Gradebook/ComponentScores/services/componentScoresService'
import { lookupEquivalent } from '../../utils/gradeCompute'
import { notifyStudents } from '@/services/notificationService'

export { fetchActiveStudents }

async function fetchTermGrades(classOfferingId, period) {
  try {
    return await readOrCache(`term_grades_${classOfferingId}_${period}`, async () => {
      const { data, error } = await supabase
        .from('grade_components')
        .select('student_id, term_grade_numeric, term_grade_label, incentive_points')
        .eq('class_offering_id', classOfferingId)
        .eq('period', period)
      if (error) throw error
      return data ?? []
    })
  } catch {
    return getComponentsFromQueue(classOfferingId, period)
  }
}

// Patches a single student's incentive_points in a cached array — either a flat array
// (term_grades_*) or, when `period` is given, the array nested at cached[period]
// (grade_posting_data_*, shaped { midterm: [...], final: [...], ... }).
function patchIncentiveInCache(cacheKey, studentId, value, period) {
  try {
    const raw = localStorage.getItem(cacheKey)
    if (!raw) return
    const cached = JSON.parse(raw)
    const rows = period ? cached[period] : cached
    if (!Array.isArray(rows)) return
    const idx = rows.findIndex(r => r.student_id === studentId)
    if (idx >= 0) rows[idx] = { ...rows[idx], incentive_points: value }
    localStorage.setItem(cacheKey, JSON.stringify(cached))
  } catch { /* ignore */ }
}

// Matches the Blank_GradeSheet.xlsx MIDTERM SOG sheet, which pulls AVERAGE!F (= raw midterm
// grade + I-column incentive) for its equivalent/remarks lookup — so the incentive has to be
// recorded here, at submission time for THIS period, not held back for final posting (a
// teacher submits Midterm and Final SOG to the university portal separately, each term).
export async function saveIncentive(classOfferingId, period, studentId, value) {
  if (await fetchIsLocked(classOfferingId)) {
    throw new Error('Grades are finalized and locked — unfinalize in Finalize Grades to make changes.')
  }

  patchIncentiveInCache(`gradus_cache_term_grades_${classOfferingId}_${period}`, studentId, value)
  // Finalize Grades reads its own grade_posting_data cache, whose midterm/final arrays carry
  // this same incentive_points field — without this it'd keep showing the pre-edit value there.
  patchIncentiveInCache(`gradus_cache_grade_posting_data_${classOfferingId}`, studentId, value, period)

  return writeOrQueue(
    QUEUE_OP.SAVE_INCENTIVE,
    { classOfferingId, period, studentId, value },
    async () => {
      await applyIncentiveUpdate(classOfferingId, period, studentId, value)
    }
  )
}

// Best-effort, mirrors notifyGradePosted's class-label lookup exactly. Reuses the shared
// grade_finalize_notifications log (same table the Scores tab and Finalize Grades already log
// into) with a dedicated item_key per period, so a re-save with the exact same incentive value
// notifies nobody — only a genuine change does.
async function notifyIncentiveChange(classOfferingId, period, studentId, value, itemKey, itemLabel) {
  try {
    const { data: existingLog } = await supabase
      .from('grade_finalize_notifications')
      .select('notified_value')
      .eq('class_offering_id', classOfferingId)
      .eq('student_id', studentId)
      .eq('item_key', itemKey)
      .maybeSingle()
    const prevValue = existingLog?.notified_value
    const newValue = String(value)
    if (prevValue !== undefined && prevValue === newValue) return 0

    const { error: logErr } = await supabase
      .from('grade_finalize_notifications')
      .upsert(
        { class_offering_id: classOfferingId, student_id: studentId, item_key: itemKey, notified_value: newValue },
        { onConflict: 'class_offering_id,student_id,item_key' }
      )
    if (logErr) throw logErr

    const { data: cls } = await supabase
      .from('class_offerings')
      .select('subjects(subject_code, title), sections(section_code)')
      .eq('id', classOfferingId)
      .maybeSingle()
    const sub = cls?.subjects
    const sec = cls?.sections
    const label = sub ? `${sub.subject_code} — ${sub.title}${sec ? ` (${sec.section_code})` : ''}` : 'your class'

    return await notifyStudents([studentId], {
      notificationType: 'general',
      title: 'Incentive Points Updated',
      message: `Your ${itemLabel} incentive points for ${label} are now ${newValue}.`,
      metadata: { class_offering_id: classOfferingId },
    })
  } catch {
    return 0 /* non-fatal, matches notifyGradePosted's own try/catch */
  }
}

// UPDATE alone silently matches zero rows (no error) if this student has no grade_components
// row yet for the period — e.g. added to the roster before any score was ever saved there.
// grade_components has no unique constraint to upsert against, so fall back to an insert.
export async function applyIncentiveUpdate(classOfferingId, period, studentId, value) {
  const { data, error } = await supabase
    .from('grade_components')
    .update({ incentive_points: value })
    .eq('class_offering_id', classOfferingId)
    .eq('period', period)
    .eq('student_id', studentId)
    .select('student_id')
  if (error) throw error
  if (data.length === 0) {
    const { error: insErr } = await supabase
      .from('grade_components')
      .insert({ class_offering_id: classOfferingId, student_id: studentId, period, incentive_points: value })
    if (insErr) throw insErr
  }

  const periodLabel = period === 'midterm' ? 'Midterm' : 'Final Term'
  await notifyIncentiveChange(classOfferingId, period, studentId, value, `${period}_incentive`, periodLabel)
}

async function fetchIsLocked(classOfferingId) {
  try {
    const { data, error } = await supabase
      .from('grade_sheet_settings')
      .select('is_locked')
      .eq('class_offering_id', classOfferingId)
      .maybeSingle()
    if (error) throw error
    return data?.is_locked ?? false
  } catch (err) {
    // Can't verify while offline — don't let this pre-flight guard block saveIncentive from
    // ever reaching writeOrQueue. A genuine online error (RLS, real API failure) still throws.
    if (!getIsOnline()) return false
    throw err
  }
}

export async function fetchSogData(classOfferingId, period) {
  const [studsRes, meetingsRes, entriesRes, gradesRes, lockRes] = await Promise.allSettled([
    fetchActiveStudents(classOfferingId),
    fetchDistinctMeetingCount(classOfferingId, period),
    fetchAttendanceSummaryEntries(classOfferingId, period),
    fetchTermGrades(classOfferingId, period),
    fetchIsLocked(classOfferingId),
  ])
  const students     = studsRes.status    === 'fulfilled' ? studsRes.value    : []
  const totalMeetings = meetingsRes.status === 'fulfilled' ? meetingsRes.value : 0
  const entries      = entriesRes.status  === 'fulfilled' ? entriesRes.value  : []
  const gradeRows    = gradesRes.status   === 'fulfilled' ? gradesRes.value   : []
  const isLocked     = lockRes.status     === 'fulfilled' ? lockRes.value     : false

  const attMap = {}
  for (const e of entries) {
    const sid = e.student_id
    if (!attMap[sid]) attMap[sid] = { p: 0, a: 0, l: 0 }
    const v = Number(e.attendance_value)
    if (v === 10) attMap[sid].p++
    else if (v === 5) attMap[sid].l++
    else attMap[sid].a++
  }

  const gradeMap = {}
  for (const r of gradeRows) {
    gradeMap[r.student_id] = r
  }

  return { students, totalMeetings, attMap, gradeMap, isLocked }
}

export async function exportSog(classOfferingId, period, students, totalMeetings, attMap, gradeMap) {
  let sectionCode = '', subjectCode = '', subjectTitle = ''
  try {
    const cached = localStorage.getItem(`gradus_cache_class_info_${classOfferingId}`)
    if (cached) {
      const c = JSON.parse(cached)
      sectionCode = c.sectionCode; subjectCode = c.subjectCode; subjectTitle = c.subjectTitle
    }
    const { data } = await supabase
      .from('class_offerings')
      .select('sections(section_code), subjects(subject_code, title)')
      .eq('id', classOfferingId)
      .single()
    if (data) {
      sectionCode  = data.sections?.section_code ?? ''
      subjectCode  = data.subjects?.subject_code ?? ''
      subjectTitle = data.subjects?.title ?? ''
      localStorage.setItem(`gradus_cache_class_info_${classOfferingId}`, JSON.stringify({ sectionCode, subjectCode, subjectTitle }))
    }
  } catch { /* offline — use cached values set above */ }
  const periodLabel  = period === 'midterm' ? 'Midterm' : 'Final Term'

  // Build computed rows
  const rows = students.map((s, idx) => {
    const att  = attMap[s.studentId] ?? { p: 0, a: 0, l: 0 }
    const gRow = gradeMap[s.studentId]
    const label = gRow?.term_grade_label
    const isDropped = label === 'DRP' || label === 'FA'
    const attPct = Math.max(0, 100 - att.a * 10 - att.l * 5)
    const rawGrade = gRow?.term_grade_numeric != null ? Number(gRow.term_grade_numeric) : null
    const incentive = Number(gRow?.incentive_points) || 0
    const grade = !isDropped && rawGrade !== null ? rawGrade + incentive : null
    let equiv = null, remarks = 'INC'
    if (isDropped) {
      remarks = label
    } else if (grade !== null) {
      // Math.round to match Finalize Grades/Final Grade tab's lookupEquivalent(Math.round(...))
      // convention — same underlying number, same equivalent grade on every page and export.
      equiv = lookupEquivalent(Math.round(grade))
      remarks = equiv >= 5.00 ? 'FAILED' : 'PASSED'
    }
    const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
    const fullName = `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
    return { num: idx + 1, studentNumber: s.studentNumber, fullName, p: att.p, a: att.a, l: att.l, meetings: totalMeetings, attPct, incentive, grade, equiv, remarks }
  })

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('SOG')

  const NAVY = 'FF1E3A8A'

  // Title block (rows 1-4)
  const merge = (row, value, opts = {}) => {
    ws.mergeCells(`A${row}:L${row}`)
    const cell = ws.getCell(`A${row}`)
    cell.value = value
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    if (opts.font) cell.font = opts.font
    if (opts.height) ws.getRow(row).height = opts.height
  }

  merge(1, 'SUMMARY OF GRADES', { font: { bold: true, size: 13, color: { argb: NAVY } }, height: 22 })
  merge(2, `${subjectCode}${subjectTitle ? ' — ' + subjectTitle : ''}  |  ${sectionCode}`, { font: { size: 10, color: { argb: 'FF374151' } } })
  merge(3, `Period: ${periodLabel}`, { font: { size: 10, color: { argb: 'FF6B7280' } } })
  merge(4, `Exported: ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`, { font: { size: 9, color: { argb: 'FF9CA3AF' } } })

  ws.addRow([]) // row 5 blank

  // Header row (row 6)
  const hdr = ws.addRow(['#', 'Student No.', 'Full Name', 'P', 'A', 'L', 'Meetings', 'Att%', 'Incentive', 'Grade', 'Equiv.', 'Remarks'])
  hdr.height = 20
  hdr.eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF163172' } } }
  })
  hdr.getCell(3).alignment = { horizontal: 'left', vertical: 'middle' }

  // Data rows
  const REMARK_COLOR = { PASSED: 'FF15803D', FAILED: 'FFB91C1C', DRP: 'FF92400E', FA: 'FF92400E', INC: 'FF6B7280' }

  for (const r of rows) {
    const dr = ws.addRow([
      r.num,
      r.studentNumber,
      r.fullName,
      r.p,
      r.a,
      r.l,
      r.meetings,
      `${r.attPct.toFixed(1)}%`,
      r.incentive || '',
      r.grade !== null ? Number(r.grade.toFixed(2)) : '',
      r.equiv !== null ? Number(r.equiv.toFixed(2)) : '',
      r.remarks,
    ])
    dr.height = 18
    // Center all except name
    for (let c = 1; c <= 12; c++) {
      dr.getCell(c).alignment = { horizontal: c === 3 ? 'left' : 'center', vertical: 'middle' }
    }
    // Incentive, grade & equiv 2dp
    if (r.incentive) dr.getCell(9).numFmt = '0.00'
    if (r.grade !== null) dr.getCell(10).numFmt = '0.00'
    if (r.equiv !== null) dr.getCell(11).numFmt = '0.00'
    // Att% color
    if (r.attPct <= 40)       dr.getCell(8).font = { bold: true, color: { argb: 'FFB91C1C' } }
    else if (r.attPct < 70)   dr.getCell(8).font = { color: { argb: 'FFD97706' } }
    // Remarks color
    const rc = REMARK_COLOR[r.remarks] ?? 'FF6B7280'
    dr.getCell(12).font = { bold: true, color: { argb: rc } }
  }

  // Column widths
  ws.getColumn(1).width  = 6
  ws.getColumn(2).width  = 15
  ws.getColumn(3).width  = 36
  ws.getColumn(4).width  = 6
  ws.getColumn(5).width  = 6
  ws.getColumn(6).width  = 6
  ws.getColumn(7).width  = 12
  ws.getColumn(8).width  = 10
  ws.getColumn(9).width  = 11
  ws.getColumn(10).width = 10
  ws.getColumn(11).width = 10
  ws.getColumn(12).width = 12

  // Summary row
  ws.addRow([])
  const counts = rows.reduce((acc, r) => { acc[r.remarks] = (acc[r.remarks] ?? 0) + 1; return acc }, {})
  const parts = []
  if (counts.PASSED) parts.push(`Passed: ${counts.PASSED}`)
  if (counts.FAILED) parts.push(`Failed: ${counts.FAILED}`)
  if (counts.INC)    parts.push(`INC: ${counts.INC}`)
  const drpFa = (counts.DRP ?? 0) + (counts.FA ?? 0)
  if (drpFa)         parts.push(`DRP/FA: ${drpFa}`)
  parts.push(`Total: ${students.length}`)
  const sumRow = ws.addRow([parts.join('   ')])
  ws.mergeCells(`A${sumRow.number}:L${sumRow.number}`)
  sumRow.getCell(1).font = { size: 9, color: { argb: 'FF6B7280' } }

  // Write and download
  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const filename = `${sectionCode}_${subjectCode}_SOG_${period === 'midterm' ? 'Midterm' : 'FinalTerm'}.xlsx`
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}
