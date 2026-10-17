import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { exportGradesheet } from '@/features/Gradebook/FinalGradeView/services/exportService'

export async function fetchSubmissionStatus(classOfferingId) {
  return readOrCache(`submission_status_${classOfferingId}`, () => fetchSubmissionStatusLive(classOfferingId))
}

async function fetchSubmissionStatusLive(classOfferingId) {
  const [settRes, studRes, midRes, finRes, postedRes, logRes] = await Promise.all([
    supabase
      .from('grade_sheet_settings')
      .select('weight_attendance, weight_quizzes, weight_activities, weight_recitation, weight_laboratory, weight_major_exam, is_locked, locked_at')
      .eq('class_offering_id', classOfferingId)
      .maybeSingle(),
    supabase
      .from('class_students')
      .select('student_id', { count: 'exact', head: true })
      .eq('class_offering_id', classOfferingId)
      .eq('is_active', true),
    supabase
      .from('grade_components')
      .select('student_id', { count: 'exact', head: true })
      .eq('class_offering_id', classOfferingId)
      .eq('period', 'midterm')
      .not('term_grade_numeric', 'is', null),
    supabase
      .from('grade_components')
      .select('student_id', { count: 'exact', head: true })
      .eq('class_offering_id', classOfferingId)
      .eq('period', 'final')
      .not('term_grade_numeric', 'is', null),
    supabase
      .from('grades')
      .select('posted_at')
      .eq('class_offering_id', classOfferingId)
      .eq('status', 'posted')
      .order('posted_at', { ascending: false })
      .limit(1),
    supabase
      .from('grade_export_logs')
      .select('id, export_type, file_name, student_count, exported_at')
      .eq('class_offering_id', classOfferingId)
      .order('exported_at', { ascending: false })
      .limit(20),
  ])

  const settings = settRes.data
  // "Configured" = weights currently sum to 100 (same rule Grading Settings enforces before
  // it will save) — not weight_quizzes > 0, which false-negatives a legitimate 0%-quizzes profile.
  const weightsTotal = settings
    ? ['weight_attendance', 'weight_quizzes', 'weight_activities', 'weight_recitation', 'weight_laboratory', 'weight_major_exam']
        .reduce((sum, key) => sum + (Number(settings[key]) || 0), 0)
    : 0
  return {
    totalStudents:      studRes.count ?? 0,
    settingsConfigured: Math.round(weightsTotal) === 100,
    midtermDone:        midRes.count ?? 0,
    finalDone:          finRes.count ?? 0,
    isLocked:           settings?.is_locked ?? false,
    lockedAt:           settings?.locked_at ?? null,
    gradesPosted:       (postedRes.data ?? []).length > 0,
    postedAt:           postedRes.data?.[0]?.posted_at ?? null,
    exportLogs:         logRes.data ?? [],
  }
}

export async function exportAndLog(classOfferingId, userId, period) {
  // fileName/studentCount now come straight from exportGradesheet, which builds the workbook
  // from the live roster (see exportService.js) — logging its own return value is what keeps
  // this count equal to the file's actual row count. The previous version re-queried
  // class_students independently here, which was really just a second, separately-maintained
  // copy of the same roster count exportGradesheet already needed internally, and the two could
  // disagree whenever the export still read from the old frozen template.
  const { fileName, studentCount } = await exportGradesheet(classOfferingId, period)

  await supabase.from('grade_export_logs').insert({
    class_offering_id: classOfferingId,
    export_type:       period,
    exported_by:       userId,
    file_name:         fileName,
    student_count:     studentCount,
  })
}
