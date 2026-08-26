import { supabase } from '@/config/supabase'

// Best-effort — must never block whatever action it's attached to (grade finalize, attendance
// finalize, etc). Silently skips any student with no linked Mobile account yet (students.user_id
// is null until they activate one). Returns how many rows were actually inserted, since
// studentIds.length can otherwise look like "notified" when nobody in the list has an account.
export async function notifyStudents(studentIds, { notificationType, title, message, metadata }) {
  try {
    if (!studentIds?.length) return 0
    const { data: students, error } = await supabase
      .from('students')
      .select('id, user_id')
      .in('id', studentIds)
    if (error) throw error
    const rows = (students ?? [])
      .filter(s => s.user_id)
      .map(s => ({
        recipient_user_id: s.user_id,
        notification_type: notificationType,
        title,
        message,
        metadata: metadata ?? null,
      }))
    if (rows.length === 0) return 0
    const { error: insErr } = await supabase.from('notifications').insert(rows)
    if (insErr) throw insErr
    return rows.length
  } catch (err) {
    console.warn('[notifyStudents] failed (non-fatal):', err.message)
    return 0
  }
}
