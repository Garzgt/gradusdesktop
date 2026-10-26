// Shared between gradePostingService.js (overall Final Grade notification, on Finalize Grades)
// and componentScoresService.js (per-period score breakdown notification, on the Scores tab's
// own "Notify Students" button) — kept as pure, framework-agnostic helpers with no supabase
// calls so both features can build their own read/diff/write flow around the same formatting.

import { computeItemEquiv, transmuteWithMax, computeWeighted, roundTo4 } from '../utils/gradeCompute'

// The per-period cap on how many quiz/activity slots exist in the DB schema (grade_components'
// q1_score..q10_score/a1_score..a10_score, grade_period_settings' matching _max/_date columns).
// Raising this later is just: run one more additive ALTER TABLE batch, then bump these two
// numbers — every consumer of QUIZ_KEYS/ACT_KEYS below scales automatically.
export const QUIZ_CAP = 10
export const ACT_CAP  = 10
export const QUIZ_KEYS = Array.from({ length: QUIZ_CAP }, (_, i) => `q${i + 1}`)
export const ACT_KEYS  = Array.from({ length: ACT_CAP },  (_, i) => `a${i + 1}`)

function clampTo(v, max) {
  if (v === null || v === undefined || v === '') return null
  return Math.min(Number(max) || 0, Math.max(0, Number(v) || 0))
}

// The single source of per-component numbers for the Scores sheet — used for BOTH the live
// on-screen display and the row that gets persisted (usePeriodScoreSheet's buildSaveRow), so the
// two can no longer drift apart the way the old liveGrade()/buildSaveRow() pair in
// ComponentScoresPage could. `sc` is one student's raw score object (q1..q5, a1..a5, recitation,
// laboratory, majorExam), `attPct` their computed attendance %, `settings` the effective
// settings object (weights + this period's max scores, classType, transmutationBase).
export function computeComponentBreakdown(sc, attPct, settings) {
  const isLab = settings.classType === 'lab'
  const base  = settings.transmutationBase ?? 50

  const qMaxes = QUIZ_KEYS.map((_, i) => Number(settings[`q${i + 1}Max`]) || 0)
  const aMaxes = ACT_KEYS.map((_, i)  => Number(settings[`a${i + 1}Max`]) || 0)

  const qScores = QUIZ_KEYS.map((k, i) => qMaxes[i] > 0 ? clampTo(sc?.[k], qMaxes[i]) : null)
  const aScores = ACT_KEYS.map((k, i)  => aMaxes[i] > 0 ? clampTo(sc?.[k], aMaxes[i]) : null)

  const qEquiv = computeItemEquiv(qScores.map(v => v ?? 0), qMaxes, base)
  const aEquiv = computeItemEquiv(aScores.map(v => v ?? 0), aMaxes, base)

  const qTotalMax   = qMaxes.reduce((s, m) => s + m, 0)
  const qTotalScore = qScores.reduce((s, v) => s + (v ?? 0), 0)
  const qRawPct     = qTotalMax > 0 ? (qTotalScore / qTotalMax) * 100 : null

  const aTotalMax   = aMaxes.reduce((s, m) => s + m, 0)
  const aTotalScore = aScores.reduce((s, v) => s + (v ?? 0), 0)
  const aRawPct     = aTotalMax > 0 ? (aTotalScore / aTotalMax) * 100 : null

  // Recitation/Lab/Major Exam behave exactly like an unconfigured quiz/activity slot when their
  // max is 0 — no score can be entered and they contribute nothing to the term grade, rather
  // than silently assuming a max of 100/30/100 the teacher never actually set.
  const rMax = Number(settings.recitationMax) || 0
  const lMax = Number(settings.labMax) || 0
  const eMax = Number(settings.examMax) || 0

  const rRaw = rMax > 0 ? clampTo(sc?.recitation, rMax) : null
  const lRaw = (isLab && lMax > 0) ? clampTo(sc?.laboratory, lMax) : null
  const eRaw = eMax > 0 ? clampTo(sc?.majorExam, eMax) : null

  const lEquiv = isLab ? transmuteWithMax(lRaw, lMax, base) : null
  const eEquiv = transmuteWithMax(eRaw, eMax, base)

  const att   = attPct ?? 0
  const attWt = computeWeighted(att, settings.weightAttendance)
  const qWt   = qEquiv !== null ? computeWeighted(qEquiv, settings.weightQuizzes)   : 0
  const aWt   = aEquiv !== null ? computeWeighted(aEquiv, settings.weightActivities) : 0
  const rWt   = computeWeighted(rRaw ?? 0, settings.weightRecitation)
  const lWt   = lEquiv !== null ? computeWeighted(lEquiv, settings.weightLaboratory) : 0
  const eWt   = eEquiv !== null ? computeWeighted(eEquiv, settings.weightMajorExam)  : 0

  let termGrade = attWt + qWt + aWt + rWt + eWt
  if (isLab) termGrade += lWt
  termGrade = roundTo4(termGrade)

  return {
    qScores, qEquiv, qRawPct, qWt, qTotalScore, qTotalMax,
    aScores, aEquiv, aRawPct, aWt, aTotalScore, aTotalMax,
    att, attWt,
    rRaw, rWt,
    lRaw, lEquiv, lWt: isLab ? lWt : null,
    eRaw, eEquiv, eWt,
    termGrade,
  }
}

export function fmtScore(n) {
  if (n === null || n === undefined) return '—'
  const num = Number(n)
  return Number.isInteger(num) ? String(num) : num.toFixed(2)
}

// Period-specific max overrides win when set (>0); otherwise fall back to the class-wide config.
// 0 means "not configured" for every component here, Recitation/Lab/Exam included — none of them
// get an assumed default anymore, matching how an unconfigured quiz/activity slot already works.
export function effectiveMaxes(periodSettings, classSettings) {
  const pick = (key) => {
    const p = Number(periodSettings?.[`${key}_max`]) || 0
    if (p > 0) return p
    return Number(classSettings?.[`${key}_max`]) || 0
  }
  return {
    q: QUIZ_KEYS.map(pick),
    a: ACT_KEYS.map(pick),
    recitation: Number(periodSettings?.recitation_max) || Number(classSettings?.recitation_max) || 0,
    lab:        Number(periodSettings?.lab_max) || Number(classSettings?.lab_max) || 0,
    exam:       Number(periodSettings?.exam_max) || Number(classSettings?.exam_max) || 0,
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
