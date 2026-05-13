import { supabase } from '@/config/supabase'

export async function fetchTeacherProfile(userId) {
  const { data, error } = await supabase
    .from('teachers')
    .select('id, employee_no, first_name, middle_name, last_name, employment_type, max_load_units, max_teaching_days, department_tags, avatar_url')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function changePassword(email, currentPassword, newPassword) {
  const { error: authError } = await supabase.auth.signInWithPassword({ email, password: currentPassword })
  if (authError) throw new Error('Current password is incorrect.')
  const { error: updateError } = await supabase.auth.updateUser({ password: newPassword })
  if (updateError) throw updateError
}
