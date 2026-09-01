// Shared between gradePostingService.js (overall Final Grade notification, on Finalize Grades)
// and componentScoresService.js (per-period score breakdown notification, on the Scores tab's
// own "Notify Students" button) — kept as pure, framework-agnostic helpers with no supabase
// calls so both features can build their own read/diff/write flow around the same formatting.

export const QUIZ_KEYS = ['q1', 'q2', 'q3', 'q4', 'q5']
export const ACT_KEYS  = ['a1', 'a2', 'a3', 'a4', 'a5']

export function fmtScore(n) {
  if (n === null || n === undefined) return '—'
  const num = Number(n)
  return Number.isInteger(num) ? String(num) : num.toFixed(2)
}

// Period-specific max overrides win when set (>0); otherwise fall back to the class-wide config.
// Recitation/Lab/Exam default to 100/30/100 when neither is configured, matching ComponentScoresPage.
export function effectiveMaxes(periodSettings, classSettings) {
  const pick = (key) => {
    const p = Number(periodSettings?.[`${key}_max`]) || 0
    if (p > 0) return p
    return Number(classSettings?.[`${key}_max`]) || 0
  }
  return {
    q: QUIZ_KEYS.map(pick),
    a: ACT_KEYS.map(pick),
    recitation: Number(periodSettings?.recitation_max) || Number(classSettings?.recitation_max) || 100,
    lab:        Number(periodSettings?.lab_max) || Number(classSettings?.lab_max) || 30,
    exam:       Number(periodSettings?.exam_max) || Number(classSettings?.exam_max) || 100,
  }
}

// Builds one notification candidate per score item for a single period (Q1..Q5/A1..A5 only when
// their max is > 0, matching the "—" ComponentScoresPage shows for an unconfigured slot). Each
// item carries its own `key` (for per-item diffing against grade_finalize_notifications) and a
// plain-text `value` (a scalar, so no jsonb key-ordering ambiguity is possible when comparing).
export function buildPeriodItemCandidates(period, periodLabel, comp, maxes, isLab, classLabel) {
  if (!comp) return []
  const items = []
  QUIZ_KEYS.forEach((key, i) => {
    if (maxes.q[i] <= 0) return
    const raw = comp[`${key}_score`]
    if (raw === null || raw === undefined) return
    const value = fmtScore(raw)
    items.push({
      key: `${period}_${key}`, value,
      title: `New Score: Quiz ${i + 1}`,
      message: `Your Quiz ${i + 1} score for ${classLabel} (${periodLabel}) is ${value}/${maxes.q[i]}.`,
    })
  })
  ACT_KEYS.forEach((key, i) => {
    if (maxes.a[i] <= 0) return
    const raw = comp[`${key}_score`]
    if (raw === null || raw === undefined) return
    const value = fmtScore(raw)
    items.push({
      key: `${period}_${key}`, value,
      title: `New Score: Activity ${i + 1}`,
      message: `Your Activity ${i + 1} score for ${classLabel} (${periodLabel}) is ${value}/${maxes.a[i]}.`,
    })
  })
  // Attendance is intentionally NOT included here — it already has its own dedicated notifier
  // (notifyAttendanceMarked / attendance_meeting_notifications, triggered from the Attendance tab
  // itself when P/L/A status changes). Including it here would double-notify students every time
  // the teacher clicks Notify Students on the Scores tab, even with no attendance change at all.
  if (comp.recitation_raw !== null && comp.recitation_raw !== undefined) {
    const value = fmtScore(comp.recitation_raw)
    items.push({
      key: `${period}_recitation`, value,
      title: 'New Score: Recitation',
      message: `Your Recitation score for ${classLabel} (${periodLabel}) is ${value}/${maxes.recitation}.`,
    })
  }
  if (isLab && comp.laboratory_raw !== null && comp.laboratory_raw !== undefined) {
    const value = fmtScore(comp.laboratory_raw)
    items.push({
      key: `${period}_lab`, value,
      title: 'New Score: Laboratory',
      message: `Your Laboratory score for ${classLabel} (${periodLabel}) is ${value}/${maxes.lab}.`,
    })
  }
  if (comp.major_exam_raw !== null && comp.major_exam_raw !== undefined) {
    const value = fmtScore(comp.major_exam_raw)
    items.push({
      key: `${period}_exam`, value,
      title: 'New Score: Exam',
      message: `Your Exam score for ${classLabel} (${periodLabel}) is ${value}/${maxes.exam}.`,
    })
  }
  if (comp.term_grade_numeric !== null && comp.term_grade_numeric !== undefined) {
    const labelSuffix = comp.term_grade_label && comp.term_grade_label !== 'NORMAL' ? ` (${comp.term_grade_label})` : ''
    const value = `${fmtScore(comp.term_grade_numeric)}${labelSuffix}`
    items.push({
      key: `${period}_grade`, value,
      title: `${periodLabel} Grade Posted`,
      message: `Your ${periodLabel} grade for ${classLabel} is ${value}.`,
    })
  }
  return items
}

// The one item Finalize Grades notifies — the consolidated overall result from the `grades`
// table, independent of any single period's component breakdown.
export function buildFinalGradeItem(gRaw, classLabel) {
  if (!gRaw) return null
  const value = gRaw.remarks === 'DROPPED'
    ? 'DROPPED'
    : gRaw.remarks
      ? `${fmtScore(gRaw.equivalent_grade)} (${gRaw.remarks})`
      : fmtScore(gRaw.equivalent_grade)
  return {
    key: 'final_grade_overall', value,
    title: 'Final Grade Posted',
    message: `Your final grade for ${classLabel} is ${value}.`,
  }
}
