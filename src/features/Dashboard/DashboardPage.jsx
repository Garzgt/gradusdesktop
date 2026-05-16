import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchActiveTerm,
  fetchTeacherRecord,
  fetchClassOfferingsWithStatus,
  fetchRecentNotifications,
} from './services/dashboardService'
import styles from './DashboardPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconClasses = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
  </svg>
)
const IconStudents = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
    <circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
    <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
)
const IconCheck = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)
const IconPending = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/>
    <polyline points="12 6 12 12 16 14"/>
  </svg>
)
const IconBell = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatDate(d) {
  if (!d) return ''
  return new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })
}

function SkeletonRows({ count = 3 }) {
  return (
    <div className={styles.loadingRow}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeleton} style={{ height: 64, opacity: 1 - i * 0.25 }} />
      ))}
    </div>
  )
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [term, setTerm]         = useState(null)
  const [offerings, setOfferings] = useState([])
  const [notifs, setNotifs]     = useState([])
  const [loading, setLoading]   = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      const [activeTerm, teacherRec] = await Promise.all([
        fetchActiveTerm(),
        fetchTeacherRecord(userId),
      ])
      setTerm(activeTerm)

      if (activeTerm && teacherRec) {
        const [offsR, nsR] = await Promise.allSettled([
          fetchClassOfferingsWithStatus(teacherRec.id, activeTerm.id),
          fetchRecentNotifications(userId),
        ])
        if (offsR.status === 'fulfilled') setOfferings(offsR.value)
        if (nsR.status === 'fulfilled')   setNotifs(nsR.value)
      }
    } catch (e) {
      console.error('Dashboard load error:', e)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  // Computed stats
  const totalStudents      = offerings.reduce((s, o) => s + o.studentCount, 0)
  const settingsConfigured = offerings.filter(o => o.settingsConfigured).length
  const lockedClasses      = offerings.filter(o => o.isLocked).length

  return (
    <div className={styles.page}>
      <div className={styles.body}>

        {/* ── Term banner ── */}
        <div className={styles.termBanner}>
          <div className={styles.termInfo}>
            <span className={styles.termLabel}>Active Academic Term</span>
            {loading ? (
              <span className={styles.termName} style={{ opacity: 0.4 }}>Loading…</span>
            ) : term ? (
              <>
                <span className={styles.termName}>
                  {term.school_year} &mdash; {term.semester === 1 ? '1st Semester' : '2nd Semester'}
                </span>
                <span className={styles.termDates}>
                  {formatDate(term.start_date)} – {formatDate(term.end_date)}
                </span>
              </>
            ) : (
              <span className={styles.termName} style={{ opacity: 0.5 }}>No active term</span>
            )}
          </div>
          <div className={styles.termBadge}>
            <span className={styles.termDot} />
            Active
          </div>
        </div>

        {/* ── Stats ── */}
        <div className={styles.statsRow}>
          <StatCard icon={<IconClasses />}  value={loading ? '—' : offerings.length}      label="Classes"              sub="This term" />
          <StatCard icon={<IconStudents />} value={loading ? '—' : totalStudents}          label="Total Students"       sub="Across all sections" />
          <StatCard icon={<IconCheck />}    value={loading ? '—' : settingsConfigured}     label="Settings Configured"  sub={`of ${offerings.length} classes`} color={settingsConfigured === offerings.length && offerings.length > 0 ? '#15803d' : undefined} />
          <StatCard icon={<IconPending />}  value={loading ? '—' : lockedClasses}          label="Locked Classes"       sub="Grades finalized" color={lockedClasses > 0 ? '#92400e' : undefined} />
        </div>

        {/* ── Two columns ── */}
        <div className={styles.columns}>

          {/* Class list with grade status */}
          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>My Classes This Term</span>
              {!loading && (
                <span className={styles.sectionCount}>
                  {offerings.length} {offerings.length === 1 ? 'class' : 'classes'}
                </span>
              )}
            </div>
            <div className={styles.sectionBody}>
              {loading ? (
                <SkeletonRows count={4} />
              ) : offerings.length === 0 ? (
                <div className={styles.emptyState}>
                  <span className={styles.emptyIcon}><IconClasses /></span>
                  <span className={styles.emptyMsg}>No class offerings found. Import a classlist first.</span>
                </div>
              ) : (
                offerings.map((o, i) => (
                  <div key={o.id} className={styles.classItem}>
                    <span className={styles.classIndex}>{i + 1}</span>
                    <div className={styles.classInfo}>
                      <div className={styles.classTopRow}>
                        <span className={styles.classCode}>{o.subjectCode}</span>
                        {o.isLocked && <span className={styles.classLocked}>Locked</span>}
                        {!o.settingsConfigured && o.studentCount > 0 && (
                          <span className={styles.classWarn}>No settings</span>
                        )}
                      </div>
                      <div className={styles.classDesc}>{o.subjectTitle}</div>
                      <div className={styles.classMeta}>
                        {o.sectionCode} · {o.studentCount} {o.studentCount === 1 ? 'student' : 'students'}
                        {o.creditUnits != null && ` · ${o.creditUnits} units`}
                      </div>
                    </div>
                    </div>
                ))
              )}
            </div>
          </div>

          {/* Notifications */}
          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Notifications</span>
              {!loading && notifs.length > 0 && (
                <span className={styles.sectionCount}>{notifs.length}</span>
              )}
            </div>
            <div className={styles.sectionBody}>
              {loading ? (
                <SkeletonRows count={3} />
              ) : notifs.length === 0 ? (
                <div className={styles.emptyState}>
                  <span className={styles.emptyIcon}><IconBell /></span>
                  <span className={styles.emptyMsg}>No notifications yet.</span>
                </div>
              ) : (
                notifs.map(n => (
                  <div key={n.id} className={styles.notifItem}>
                    <span className={`${styles.notifDot}${!n.is_read ? ` ${styles.unread}` : ''}`} />
                    <div className={styles.notifText}>
                      <div className={styles.notifTitle}>{n.title}</div>
                      {n.message && <div className={styles.notifMsg}>{n.message}</div>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
  )
}

// ── StatCard ──────────────────────────────────────────────────────────────────
function StatCard({ icon, value, label, sub, color }) {
  return (
    <div className={styles.statCard}>
      <div className={styles.statIconWrap}>{icon}</div>
      <div className={styles.statBody}>
        <span className={styles.statLabel}>{label}</span>
        <span className={styles.statValue} style={color ? { color } : undefined}>{value}</span>
        {sub && <span className={styles.statSub}>{sub}</span>}
      </div>
    </div>
  )
}
