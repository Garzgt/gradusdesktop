import { supabase } from '@/config/supabase'

export async function fetchGradingSettings(classOfferingId) {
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

  const withMax = hasMigration ? {
    ...base,
    q1_max: maxScores.q1, q2_max: maxScores.q2, q3_max: maxScores.q3,
    q4_max: maxScores.q4, q5_max: maxScores.q5,
    a1_max: maxScores.a1, a2_max: maxScores.a2, a3_max: maxScores.a3,
    a4_max: maxScores.a4, a5_max: maxScores.a5,
    recitation_max: maxScores.recitation,
    lab_max:        maxScores.lab,
    exam_max:       maxScores.exam,
  } : base

  const { error } = await supabase
    .from('grade_sheet_settings')
    .upsert(withMax, { onConflict: 'class_offering_id' })
  if (error) throw error
}

export async function saveLockState(classOfferingId, locked) {
  const { error } = await supabase
    .from('grade_sheet_settings')
    .update({ is_locked: locked })
    .eq('class_offering_id', classOfferingId)
  if (error) throw error
}

export async function saveMaxScoresOnly(classOfferingId, maxScores) {
  const { error } = await supabase
    .from('grade_sheet_settings')
    .update({
      q1_max: maxScores.q1, q2_max: maxScores.q2, q3_max: maxScores.q3,
      q4_max: maxScores.q4, q5_max: maxScores.q5,
      a1_max: maxScores.a1, a2_max: maxScores.a2, a3_max: maxScores.a3,
      a4_max: maxScores.a4, a5_max: maxScores.a5,
      recitation_max: maxScores.recitation,
      lab_max:        maxScores.lab,
      exam_max:       maxScores.exam,
    })
    .eq('class_offering_id', classOfferingId)
  if (error) throw error
}
