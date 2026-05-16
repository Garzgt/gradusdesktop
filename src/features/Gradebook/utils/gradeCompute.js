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
