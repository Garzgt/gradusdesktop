import { supabase } from '@/config/supabase'
import { exportGradesheet } from '@/features/Gradebook/FinalGradeView/services/exportService'

export async function fetchSubmissionStatus(classOfferingId) {
  const [settRes, studRes, midRes, finRes, postedRes, logRes] = await Promise.all([
    supabase
      .from('grade_sheet_settings')
      .select('weight_quizzes, is_locked, locked_at')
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
  return {
    totalStudents:      studRes.count ?? 0,
    settingsConfigured: !!settings && Number(settings.weight_quizzes) > 0,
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
  await exportGradesheet(classOfferingId, period)

  const [clsRes, studRes] = await Promise.all([
    supabase
      .from('class_offerings')
      .select('sections(section_code), subjects(subject_code)')
      .eq('id', classOfferingId)
      .single(),
    supabase
      .from('class_students')
      .select('student_id', { count: 'exact', head: true })
      .eq('class_offering_id', classOfferingId)
      .eq('is_active', true),
  ])

  const sectionCode = clsRes.data?.sections?.section_code ?? ''
  const subjectCode = clsRes.data?.subjects?.subject_code ?? ''
  const periodLabel = period === 'midterm' ? 'Midterm' : 'Finals'
  const fileName    = `${sectionCode}_${subjectCode}_${periodLabel}.xlsx`

  await supabase.from('grade_export_logs').insert({
    class_offering_id: classOfferingId,
    export_type:       period,
    exported_by:       userId,
    file_name:         fileName,
    student_count:     studRes.count ?? 0,
  })
}
