import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchNotifications,
  markAsRead,
  markAllAsRead,
} from './services/teacherNotificationService'
import styles from './NotificationsPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconBell = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
  </svg>
)
const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)

// ── Type display map ──────────────────────────────────────────────────────────
const TYPE_META = {
  general:      { label: 'General',       cls: 'typeGeneral'      },
  grade_posted: { label: 'Grade Posted',  cls: 'typeGrade'        },
  announcement: { label: 'Announcement',  cls: 'typeAnnouncement' },
  reminder:     { label: 'Reminder',      cls: 'typeReminder'     },
}

function typeMeta(type) {
  return TYPE_META[type] ?? { label: type ?? 'General', cls: 'typeGeneral' }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function timeAgo(dateStr) {
  if (!dateStr) return ''
  const diff = Date.now() - new Date(dateStr).getTime()
  const min  = Math.floor(diff / 60_000)
  const hr   = Math.floor(diff / 3_600_000)
  const day  = Math.floor(diff / 86_400_000)
  if (min < 1)  return 'Just now'
  if (min < 60) return `${min}m ago`
  if (hr  < 24) return `${hr}h ago`
  if (day === 1) return 'Yesterday'
  if (day < 7)  return `${day}d ago`
  return new Date(dateStr).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
}

function SkeletonRows({ count = 4 }) {
  return (
    <div className={styles.skeletonWrap}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeletonItem} style={{ opacity: 1 - i * 0.2 }}>
          <div className={styles.skeletonDot} />
          <div className={styles.skeletonBody}>
            <div className={styles.skeletonLine} style={{ width: '55%' }} />
            <div className={styles.skeletonLine} style={{ width: '80%', height: 10 }} />
            <div className={styles.skeletonLine} style={{ width: '30%', height: 9 }} />
          </div>
        </div>
      ))}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function NotificationsPage() {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [notifs,     setNotifs]     = useState([])
  const [loading,    setLoading]    = useState(true)
  const [filter,     setFilter]     = useState('all')   // 'all' | 'unread'
  const [markingAll, setMarkingAll] = useState(false)

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      const data = await fetchNotifications(userId)
      setNotifs(data)
    } catch {
      // offline with no cache — stay empty
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  const unreadCount = notifs.filter(n => !n.is_read).length
  const displayed   = filter === 'unread' ? notifs.filter(n => !n.is_read) : notifs

  async function handleMarkRead(n) {
    if (n.is_read) return
    const now = new Date().toISOString()
    setNotifs(prev => prev.map(x => x.id === n.id ? { ...x, is_read: true, read_at: now } : x))
    await markAsRead(n.id, userId).catch(() => {})
  }

  async function handleMarkAllRead() {
    if (!unreadCount || markingAll) return
    setMarkingAll(true)
    const now = new Date().toISOString()
    setNotifs(prev => prev.map(n => ({ ...n, is_read: true, read_at: n.read_at ?? now })))
    await markAllAsRead(userId).catch(() => {})
    setMarkingAll(false)
  }

  return (
    <div className={styles.page}>
      <div className={styles.body}>

        {/* ── Top card: header + filters ── */}
        <div className={styles.topCard}>
          <div className={styles.pageHeader}>
            <div className={styles.pageHeaderLeft}>
              <span className={styles.pageIcon}><IconBell /></span>
              <span className={styles.pageTitle}>Notifications</span>
              {!loading && unreadCount > 0 && (
                <span className={styles.unreadBadge}>{unreadCount} unread</span>
              )}
            </div>
            {!loading && unreadCount > 0 && (
              <button
                className={styles.markAllBtn}
                onClick={handleMarkAllRead}
                disabled={markingAll}
              >
                <IconCheck />
                Mark all read
              </button>
            )}
          </div>

          <div className={styles.filterRow}>
            <button
              className={`${styles.filterBtn} ${filter === 'all' ? styles.filterActive : ''}`}
              onClick={() => setFilter('all')}
            >
              All
              {!loading && <span className={styles.filterCount}>{notifs.length}</span>}
            </button>
            <button
              className={`${styles.filterBtn} ${filter === 'unread' ? styles.filterActive : ''}`}
              onClick={() => setFilter('unread')}
            >
              Unread
              {!loading && unreadCount > 0 && (
                <span className={`${styles.filterCount} ${styles.filterCountUnread}`}>{unreadCount}</span>
              )}
            </button>
          </div>
        </div>

        {/* ── List ── */}
        <div className={styles.listCard}>
          {loading ? (
            <SkeletonRows count={5} />
          ) : displayed.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><IconBell /></span>
              <span className={styles.emptyMsg}>
                {filter === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}
              </span>
            </div>
          ) : (
            displayed.map(n => {
              const meta = typeMeta(n.notification_type)
              return (
                <div
                  key={n.id}
                  className={`${styles.notifItem} ${!n.is_read ? styles.notifUnread : ''}`}
                  onClick={() => handleMarkRead(n)}
                >
                  <span className={`${styles.unreadDot} ${!n.is_read ? styles.dotActive : ''}`} />
                  <div className={styles.notifContent}>
                    <div className={styles.notifTopRow}>
                      <span className={`${styles.typeBadge} ${styles[meta.cls]}`}>{meta.label}</span>
                      <span className={styles.notifTime}>{timeAgo(n.created_at)}</span>
                    </div>
                    <div className={styles.notifTitle}>{n.title}</div>
                    {n.message && <div className={styles.notifMsg}>{n.message}</div>}
                  </div>
                </div>
              )
            })
          )}
        </div>

      </div>
    </div>
  )
}
