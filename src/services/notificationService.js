import { supabase } from '@/config/supabase'

// Best-effort — must never block whatever action it's attached to. A failed push send should
// never surface to the caller or stop notification rows from being inserted. `items` is an array
// of { userId, notificationType, title, message }, one entry per recipient (title/message may
// differ per recipient, e.g. individual score breakdowns). Exported so callers that need their
// OWN error handling around the `notifications` insert (e.g. to let a genuine offline failure
// throw and get queued, instead of notifyStudents' built-in swallow-and-return-0) can still reuse
// this push step afterward rather than re-implementing it.
export async function sendPushNotifications(items) {
  try {
    if (!items?.length) return
    const userIds = [...new Set(items.map(i => i.userId))]
    const { data: profiles, error } = await supabase
      .rpc('get_push_tokens', { p_user_ids: userIds })
    if (error) throw error

    const tokenByUserId = {}
    for (const p of profiles ?? []) if (p.push_token) tokenByUserId[p.user_id] = p.push_token

    const messages = items
      .filter(i => tokenByUserId[i.userId])
      .map(i => ({
        to: tokenByUserId[i.userId],
        title: i.title,
        body: i.message,
        data: { notificationType: i.notificationType },
      }))
    if (messages.length === 0) return

    const result = await window.gradusApi.notifications.sendPush(messages)
    if (!result.success) console.warn('[sendPushNotifications] Expo API rejected send:', result.status, result.error ?? result.body)
  } catch (err) {
    console.warn('[sendPushNotifications] failed (non-fatal):', err.message)
  }
}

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
    const userIds = (students ?? []).map(s => s.user_id).filter(Boolean)
    const rows = userIds.map(userId => ({
      recipient_user_id: userId,
      notification_type: notificationType,
      title,
      message,
      metadata: metadata ?? null,
    }))
    if (rows.length === 0) return 0
    const { error: insErr } = await supabase.from('notifications').insert(rows)
    if (insErr) throw insErr
    await sendPushNotifications(userIds.map(userId => ({ userId, notificationType, title, message })))
    return rows.length
  } catch (err) {
    console.warn('[notifyStudents] failed (non-fatal):', err.message)
    return 0
  }
}

// Like notifyStudents, but each recipient gets their own distinct message/title (e.g. a
// per-student score breakdown) instead of one shared message for everyone — still just one
// batched user_id lookup + one batched insert regardless of how many students are in the list.
export async function notifyStudentsIndividually(items) {
  console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually called with items:', items)
  try {
    if (!items?.length) { console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually: empty items, returning 0'); return 0 }
    const studentIds = items.map(i => i.studentId)
    const { data: students, error } = await supabase
      .from('students')
      .select('id, user_id')
      .in('id', studentIds)
    if (error) throw error
    console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually students lookup:', students)
    const userIdByStudent = {}
    for (const s of students ?? []) if (s.user_id) userIdByStudent[s.id] = s.user_id

    const recipients = items
      .filter(i => userIdByStudent[i.studentId])
      .map(i => ({
        userId: userIdByStudent[i.studentId],
        notificationType: i.notificationType,
        title: i.title,
        message: i.message,
        metadata: i.metadata ?? null,
      }))
    console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually recipients (after filtering for linked user_id):', recipients)
    if (recipients.length === 0) { console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually: no recipients with linked accounts, returning 0'); return 0 }

    const rows = recipients.map(({ userId, notificationType, title, message, metadata }) => ({
      recipient_user_id: userId,
      notification_type: notificationType,
      title,
      message,
      metadata,
    }))
    const { error: insErr } = await supabase.from('notifications').insert(rows)
    if (insErr) throw insErr
    console.log('[ACHIEVER-DEBUG] notifyStudentsIndividually: notifications insert succeeded, rows:', rows.length)
    await sendPushNotifications(recipients)
    return rows.length
  } catch (err) {
    console.error('[ACHIEVER-DEBUG] notifyStudentsIndividually threw:', err)
    return 0
  }
}
