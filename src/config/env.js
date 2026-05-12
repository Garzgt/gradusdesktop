export const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL      || ''
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn('[env] VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is not set. Check your .env file.')
}
