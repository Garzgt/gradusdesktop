import { supabase } from '@/config/supabase'

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data
}

export async function signOut() {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

// Clears the local session only (no network request) — safe to await even offline
export async function signOutLocal() {
  await supabase.auth.signOut({ scope: 'local' })
}

export async function getProfile(userId, userEmail) {
  const { data, error } = await supabase
    .from('teachers')
    .select('*')
    .eq('user_id', userId)
    .single()

  if (error) {
    // PGRST116 = no row found — teachers table exists but user has no row yet
    if (error.code === 'PGRST116') {
      return {
        user_id:     userId,
        first_name:  '',
        last_name:   '',
        full_name:   userEmail ?? 'Teacher',
        is_active:   true,
        _incomplete: true,
      }
    }
    throw new Error(`Profile error (${error.code}): ${error.message}`)
  }

  // Compute full_name so the rest of the app can reference profile.full_name
  const first = data.first_name ?? ''
  const last  = data.last_name  ?? ''
  return {
    ...data,
    full_name: [first, last].filter(Boolean).join(' ') || userEmail || 'Teacher',
  }
}

export function onAuthStateChange(callback) {
  return supabase.auth.onAuthStateChange(callback)
}
