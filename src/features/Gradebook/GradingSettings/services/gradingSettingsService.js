import { supabase } from '@/config/supabase'
import { writeOrQueue } from '@/services/offlineQueue'
import { readOrCache } from '@/services/readOrCache'
import { QUEUE_OP } from '@/constants/syncStatus'
import { getIsOnline } from '@/services/networkStatus'
import { QUIZ_KEYS, ACT_KEYS } from '@/features/Gradebook/services/scoreBreakdownHelpers'

const ITEM_KEYS = [...QUIZ_KEYS, ...ACT_KEYS]

// q1_max..q10_max/a1_max..a10_max (+ the matching _date fields on grade_period_settings) are
// built from QUIZ_KEYS/ACT_KEYS everywhere below instead of hand-typed, so a widened QUIZ_CAP/
// ACT_CAP never needs a second edit here.
function maxFields(maxScores) {
  return Object.fromEntries(ITEM_KEYS.map(k => [`${k}_max`, maxScores[k]]))
}
function dateFields(dates) {
  return Object.fromEntries(ITEM_KEYS.map(k => [`${k}_date`, dates[k] || null]))
}

export async function fetchGradingSettings(classOfferingId) {
  return readOrCache(`settings_${classOfferingId}`, async () => {
    // Try full query with new max-score columns first
    const { data, error } = await supabase
      .from('grade_sheet_settings')
      .select(`
        class_type,
        weight_attendance, weight_quizzes, weight_activities,
        weight_recitation, weight_laboratory, weight_major_exam,
        q1_max, q2_max, q3_max, q4_max, q5_max,
        a1_max, a2_max, a3_max, a4_max, a5_max,
        recitation_max, lab_max, exam_max,
        transmutation_base,
        is_locked
      `)
      .eq('class_offering_id', classOfferingId)
      .maybeSingle()

    if (!error) return data ?? null

    // Fallback: new columns not migrated yet — fetch only core columns
    const { data: fallback, error: e2 } = await supabase
      .from('grade_sheet_settings')
      .select('class_type, weight_attendance, weight_quizzes, weight_activities, weight_recitation, weight_laboratory, weight_major_exam, is_locked')
      .eq('class_offering_id', classOfferingId)
      .maybeSingle()
    if (e2) throw e2
    return fallback ? { ...fallback, _migrationNeeded: true } : null
  })
}

export async function saveGradingSettings(classOfferingId, { classType, weights, maxScores, hasMigration, transmutationBase }) {
  const base = {
    class_offering_id:  classOfferingId,
    class_type:         classType,
    weight_attendance:  weights.attendance,
    weight_quizzes:     weights.quizzes,
    weight_activities:  weights.activities,
    weight_recitation:  weights.recitation,
    weight_laboratory:  weights.laboratory ?? 0,
    weight_major_exam:  weights.majorExam,
    transmutation_base: transmutationBase ?? 50,
  }

  const record = hasMigration ? {
    ...base,
    q1_max: maxScores.q1, q2_max: maxScores.q2, q3_max: maxScores.q3,
    q4_max: maxScores.q4, q5_max: maxScores.q5,
    a1_max: maxScores.a1, a2_max: maxScores.a2, a3_max: maxScores.a3,
    a4_max: maxScores.a4, a5_max: maxScores.a5,
    recitation_max: maxScores.recitation,
    lab_max:        maxScores.lab,
    exam_max:       maxScores.exam,
  } : base

  // Optimistically update settings cache so offline reads stay current
  try {
    const cacheKey = `gradus_cache_settings_${classOfferingId}`
    const existing = localStorage.getItem(cacheKey)
    const merged = existing ? { ...JSON.parse(existing), ...record } : record
    localStorage.setItem(cacheKey, JSON.stringify(merged))
  } catch { /* ignore */ }

  // Submission Center's "Settings configured" checklist item reads a separately-cached,
  // pre-computed status blob — without this it'd keep showing the pre-edit configured state.
  try {
    const subCacheKey = `gradus_cache_submission_status_${classOfferingId}`
    const subRaw = localStorage.getItem(subCacheKey)
    if (subRaw) {
      const subCached = JSON.parse(subRaw)
      const total = ['attendance', 'quizzes', 'activities', 'recitation', 'laboratory', 'majorExam']
        .reduce((sum, k) => sum + (Number(weights[k]) || 0), 0)
      subCached.settingsConfigured = Math.round(total) === 100
      localStorage.setItem(subCacheKey, JSON.stringify(subCached))
    }
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_SETTINGS,
    { record },
    async () => {
      const { error } = await supabase
        .from('grade_sheet_settings')
        .upsert(record, { onConflict: 'class_offering_id' })
      if (error) throw error
    }
  )
}

// While a class is finalized (grades.status = 'posted'), Finalize/Unfinalize owns is_locked —
// this manual toggle has to step aside, otherwise unlocking here would leave a posted (student-
// visible) grade sitting on top of now-editable scores with nothing keeping them in sync.
export async function fetchIsFinalized(classOfferingId) {
  try {
    const { count, error } = await supabase
      .from('grades')
      .select('id', { count: 'exact', head: true })
      .eq('class_offering_id', classOfferingId)
      .eq('status', 'posted')
    if (error) throw error
    return (count ?? 0) > 0
  } catch (err) {
    // Can't verify while offline. Without this, GradingSettingsPage's Promise.all([settings,
    // fetchIsFinalized]) load would throw entirely offline (settings alone is cache-safe via
    // readOrCache) and saveLockState's guard would block ever reaching writeOrQueue. A genuine
    // online error (RLS, real API failure) still throws.
    if (!getIsOnline()) return false
    throw err
  }
}

export async function saveLockState(classOfferingId, locked) {
  if (await fetchIsFinalized(classOfferingId)) {
    throw new Error('Grades are finalized — unfinalize in Finalize Grades to unlock.')
  }

  // Optimistically update settings cache
  try {
    const cacheKey = `gradus_cache_settings_${classOfferingId}`
    const existing = localStorage.getItem(cacheKey)
    if (existing) {
      const merged = { ...JSON.parse(existing), is_locked: locked }
      localStorage.setItem(cacheKey, JSON.stringify(merged))
    }
  } catch { /* ignore */ }

  // Keep Submission Center's separately-cached status blob in sync too
  try {
    const subCacheKey = `gradus_cache_submission_status_${classOfferingId}`
    const subRaw = localStorage.getItem(subCacheKey)
    if (subRaw) {
      const subCached = JSON.parse(subRaw)
      subCached.isLocked = locked
      localStorage.setItem(subCacheKey, JSON.stringify(subCached))
    }
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_LOCK_STATE,
    { classOfferingId, locked },
    async () => {
      const { error } = await supabase
        .from('grade_sheet_settings')
        .update({ is_locked: locked })
        .eq('class_offering_id', classOfferingId)
      if (error) throw error
    }
  )
}

const PERIOD_SETTINGS_SELECT = [
  ...ITEM_KEYS.map(k => `${k}_max`),
  'recitation_max', 'lab_max', 'exam_max',
  ...ITEM_KEYS.map(k => `${k}_date`),
  'lab_date', 'exam_date',
].join(', ')

export async function fetchPeriodSettings(classOfferingId, period) {
  return readOrCache(`period_settings_${classOfferingId}_${period}`, async () => {
    const { data, error } = await supabase
      .from('grade_period_settings')
      .select(PERIOD_SETTINGS_SELECT)
      .eq('class_offering_id', classOfferingId)
      .eq('period', period)
      .maybeSingle()
    if (error) throw error
    return data ?? null
  })
}

// `dates` (q1..q10/a1..a10, free-text like "11-11") are the Excel template's per-item date labels —
// pure display metadata for students/teachers, nothing in gradeCompute.js depends on them.
export async function savePeriodSettings(classOfferingId, period, maxScores, dates = {}) {
  const record = {
    class_offering_id: classOfferingId,
    period,
    ...maxFields(maxScores),
    recitation_max: maxScores.recitation,
    lab_max:        maxScores.lab,
    exam_max:       maxScores.exam,
    ...dateFields(dates),
    lab_date: dates.lab || null, exam_date: dates.exam || null,
    updated_at:     new Date().toISOString(),
  }

  // Optimistic cache update
  try {
    const cacheKey = `gradus_cache_period_settings_${classOfferingId}_${period}`
    localStorage.setItem(cacheKey, JSON.stringify(record))
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_PERIOD_SETTINGS,
    { record },
    async () => {
      const { error } = await supabase
        .from('grade_period_settings')
        .upsert(record, { onConflict: 'class_offering_id,period' })
      if (error) throw error
    }
  )
}

export async function saveMaxScoresOnly(classOfferingId, maxScores) {
  const fields = {
    q1_max: maxScores.q1, q2_max: maxScores.q2, q3_max: maxScores.q3,
    q4_max: maxScores.q4, q5_max: maxScores.q5,
    a1_max: maxScores.a1, a2_max: maxScores.a2, a3_max: maxScores.a3,
    a4_max: maxScores.a4, a5_max: maxScores.a5,
    recitation_max: maxScores.recitation,
    lab_max:        maxScores.lab,
    exam_max:       maxScores.exam,
  }

  // Optimistically update settings cache
  try {
    const cacheKey = `gradus_cache_settings_${classOfferingId}`
    const existing = localStorage.getItem(cacheKey)
    if (existing) {
      const merged = { ...JSON.parse(existing), ...fields }
      localStorage.setItem(cacheKey, JSON.stringify(merged))
    }
  } catch { /* ignore */ }

  return writeOrQueue(
    QUEUE_OP.SAVE_MAX_SCORES,
    { classOfferingId, fields },
    async () => {
      const { error } = await supabase
        .from('grade_sheet_settings')
        .update(fields)
        .eq('class_offering_id', classOfferingId)
      if (error) throw error
    }
  )
}
