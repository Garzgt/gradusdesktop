// Per-integer grade equivalents from DHVTSU Excel grade sheet
const GRADE_EQUIV = {
  100: 1.00, 99: 1.05, 98: 1.10, 97: 1.15, 96: 1.20,
  95: 1.25,  94: 1.30, 93: 1.35, 92: 1.40, 91: 1.45,
  90: 1.50,  89: 1.60, 88: 1.70, 87: 1.80, 86: 1.90,
  85: 2.00,  84: 2.10, 83: 2.20, 82: 2.30, 81: 2.40,
  80: 2.50,  79: 2.60, 78: 2.70, 77: 2.80, 76: 2.90,
  75: 3.00,  74: 3.00,
}

export function computeWeighted(value, weight) {
  return (value * weight) / 100
}

// Chained float arithmetic (weighted sums, midterm/final blending) accumulates IEEE-754 noise
// past the 4th decimal (e.g. 92.68370000000001) — round it away at the point a value is actually
// saved, so what lands in the DB (and what Mobile reads for GWA/achiever precision) is a clean
// 4-decimal number instead of float garbage. Desktop's own display stays on its existing
// .toFixed(2) calls everywhere — this only affects what's stored, not what the teacher sees.
export function roundTo4(n) {
  if (n === null || n === undefined) return n
  return Math.round(Number(n) * 10000) / 10000
}

// Quizzes / Activities: SUM(scores)/SUM(maxes) * (100-base) + base
// Returns null when no items have been configured (totalMax === 0)
export function computeItemEquiv(scores, maxes, base = 50) {
  const totalMax = maxes.reduce((s, m) => s + (Number(m) || 0), 0)
  if (totalMax === 0) return null
  const totalScore = scores.reduce((s, v) => s + (Number(v) || 0), 0)
  return Math.max(base, Math.min(100, (totalScore / totalMax) * (100 - base) + base))
}

// Lab / Major Exam: raw/max * (100-base) + base
// Returns null when max is 0 or raw is not entered
export function transmuteWithMax(raw, max, base = 50) {
  if (!max || raw === null || raw === undefined) return null
  return Math.max(base, Math.min(100, (Number(raw) / Number(max)) * (100 - base) + base))
}

// Attendance and Recitation: used directly — no transmutation
// (matches Excel: Att% = raw, Rec% = raw, both × weight / 100)

// Excel: score = 100 − (absences×10 + lates×5); with stored values P=10,L=5,A=0 this becomes
// score = SUM(attendance values) − meetings×10 + 100, clamped to [0,100].
export function computeAttendancePercent(sum, totalMeetings) {
  return Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
}

// grade_components stores each OTHER component's already-weighted contribution
// (quizzes_weighted, activities_weighted, ...) — term_grade_numeric is just their sum plus
// attendance's. Recomputes just the attendance-derived slice of an already-saved row so a term
// grade stays fresh when attendance changes, without needing the teacher to also touch a score
// field (which is what used to "accidentally" trigger a full, correct recompute before).
export function recomputeRowWithAttendance(row, attPct, weightAttendance, isLab, period) {
  const attWeighted = computeWeighted(attPct, weightAttendance)
  const otherWeighted =
    (Number(row.quizzes_weighted) || 0) +
    (Number(row.activities_weighted) || 0) +
    (Number(row.recitation_weighted) || 0) +
    (isLab ? (Number(row.laboratory_weighted) || 0) : 0) +
    (Number(row.major_exam_weighted) || 0)
  return {
    ...row,
    attendance_raw:      attPct,
    attendance_computed: attPct,
    attendance_weighted: attWeighted,
    term_grade_numeric:  roundTo4(otherWeighted + attWeighted),
    term_grade_label:    attPct <= 40 ? (period === 'midterm' ? 'DRP' : 'FA') : 'NORMAL',
  }
}

export function lookupEquivalent(points) {
  const floored = Math.floor(points)
  if (floored < 74) return 5.00
  return GRADE_EQUIV[Math.min(floored, 100)] ?? 5.00
}

export function computeRemarks(equivalent, attendancePct, hasAllScores) {
  if (attendancePct !== null && attendancePct !== undefined && attendancePct <= 40) return 'DROPPED'
  if (!hasAllScores) return 'INC'
  if (equivalent >= 5.00) return 'FAILED'
  return 'PASSED'
}

export function remarksDisplay(remarks) {
  if (remarks === 'DROPPED') return 'DRP'
  return remarks ?? '—'
}
