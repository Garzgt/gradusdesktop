import { supabase } from '@/config/supabase'
import { readOrCache } from '@/services/readOrCache'
import { getIsOnline } from '@/services/networkStatus'

const CACHE_KEY = (userId) => `notifications_${userId}`

export async function fetchNotifications(userId) {
  return readOrCache(CACHE_KEY(userId), async () => {
    const { data, error } = await supabase
      .from('notifications')
      .select('id, notification_type, title, message, link, is_read, read_at, created_at')
      .eq('recipient_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) throw error
    return data ?? []
  })
}

export async function markAsRead(notificationId, userId) {
  if (!getIsOnline()) return
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('id', notificationId)
  if (error) throw error
  _bustCache(userId)
}

export async function markAllAsRead(userId) {
  if (!getIsOnline()) return
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_user_id', userId)
    .eq('is_read', false)
  if (error) throw error
  _bustCache(userId)
}

function _bustCache(userId) {
  try { localStorage.removeItem(`gradus_cache_${CACHE_KEY(userId)}`) } catch {}
}
