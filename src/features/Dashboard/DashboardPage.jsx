import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchActiveTerm,
  fetchTeacherRecord,
  fetchDashboardClasses,
  fetchRecentNotifications,
} from './services/dashboardService'
import styles from './DashboardPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconClasses = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
  </svg>
)
const IconStudents = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
    <circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
    <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
)
const IconCheck = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)
const IconLock = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
)
const IconBell = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
  </svg>
)
const IconCalendar = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
    <line x1="16" y1="2" x2="16" y2="6"/>
    <line x1="8" y1="2" x2="8" y2="6"/>
    <line x1="3" y1="10" x2="21" y2="10"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatDate(d) {
  if (!d) return ''
  return new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })
}

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

// scheduledSectionCount comes from schedule_entries (what the teacher is actually scheduled to
// teach) while sectionCount comes from class_offerings (what they've clicked "enter" on). These
// can diverge — a subject can be scheduled but never opened, or (rarely, from stale test data)
// opened for sections no longer on the current schedule — so the total shown always trusts
// whichever number is higher rather than silently going blank for unopened subjects.
function classMetaText(o, isPublished) {
  const sectionWord = n => `${n} ${n === 1 ? 'section' : 'sections'}`
  const studentWord = n => `${n} ${n === 1 ? 'student' : 'students'}`

  if (!isPublished) return o.sectionCount === 0 ? 'Schedule not yet published' : `${sectionWord(o.sectionCount)} · ${studentWord(o.studentCount)}`

  const total = Math.max(o.scheduledSectionCount, o.sectionCount)
  if (total === 0) return 'Not opened yet'
  if (o.sectionCount === 0) return `${sectionWord(total)} scheduled · Not opened yet`
  if (o.sectionCount < total) return `${o.sectionCount} of ${total} sections opened · ${studentWord(o.studentCount)}`
  return `${sectionWord(o.sectionCount)} · ${studentWord(o.studentCount)}`
}

function SkeletonRows({ count = 3 }) {
  return (
    <div className={styles.loadingRow}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeleton} style={{ height: 62, opacity: 1 - i * 0.25 }} />
      ))}
    </div>
  )
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const { session, profile } = useAuthSession()
  const userId = session?.user?.id

  const [term, setTerm]           = useState(null)
  const [offerings, setOfferings] = useState([])
  const [notifs, setNotifs]       = useState([])
  const [loading, setLoading]     = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      const [termRes, teacherRes] = await Promise.allSettled([
        fetchActiveTerm(),
        fetchTeacherRecord(userId),
      ])
      const activeTerm = termRes.status    === 'fulfilled' ? termRes.value    : null
      const teacherRec = teacherRes.status === 'fulfilled' ? teacherRes.value : null
      setTerm(activeTerm)

      if (activeTerm && teacherRec) {
        const [offsR, nsR] = await Promise.allSettled([
          fetchDashboardClasses(teacherRec.id, activeTerm.id),
          fetchRecentNotifications(userId),
        ])
        if (offsR.status === 'fulfilled') setOfferings(offsR.value)
        if (nsR.status  === 'fulfilled') setNotifs(nsR.value)
      }
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  const totalStudents      = offerings.reduce((s, o) => s + o.studentCount, 0)
  const settingsConfigured = offerings.filter(o => o.opened && !o.needsSettings).length
  const lockedClasses      = offerings.filter(o => o.allLocked).length
  const firstName          = profile?.first_name ?? 'Teacher'
  const isPublished        = !!term?.is_locked

  return (
    <div className={styles.page}>
      <div className={styles.body}>

        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.headerGreeting}>{greeting()}, {firstName}.</div>
            <div className={styles.headerSub}>
              {loading ? 'Loading term…' : term
                ? <><span className={styles.headerCalIcon}><IconCalendar /></span>{term.school_year} — {term.semester === 1 ? '1st Semester' : '2nd Semester'} &nbsp;·&nbsp; {formatDate(term.start_date)} – {formatDate(term.end_date)}</>
                : 'No active term configured.'}
            </div>
          </div>
          <div className={styles.activeBadge}>
            <span className={styles.activeDot} />
            Active Term
          </div>
        </div>

        {/* ── Stats ── */}
        <div className={styles.statsRow}>
          <StatCard icon={<IconClasses />}  value={loading ? '—' : offerings.length}  label="My Classes"           sub="This term" />
          <StatCard icon={<IconStudents />} value={loading ? '—' : totalStudents}      label="Total Students"       sub="Across all sections" />
          <StatCard icon={<IconCheck />}    value={loading ? '—' : settingsConfigured} label="Settings Done"        sub={`of ${offerings.length} classes`} highlight={settingsConfigured === offerings.length && offerings.length > 0} />
          <StatCard icon={<IconLock />}     value={loading ? '—' : lockedClasses}      label="Locked Classes"       sub="Grades finalized" />
        </div>

        {/* ── Two columns ── */}
        <div className={styles.columns}>

          {/* Classes card */}
          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>
                <IconClasses />
                My Classes This Term
              </span>
              {!loading && (
                <span className={styles.sectionCount}>
                  {offerings.length} {offerings.length === 1 ? 'subject' : 'subjects'}
                </span>
              )}
            </div>
            <div className={styles.sectionBody}>
              {loading ? (
                <SkeletonRows count={4} />
              ) : !term ? (
                <div className={styles.emptyState}>
                  <span className={styles.emptyIcon}><IconClasses /></span>
                  <span className={styles.emptyMsg}>No active term configured.</span>
                </div>
              ) : offerings.length === 0 ? (
                <div className={styles.emptyState}>
                  <span className={styles.emptyIcon}><IconClasses /></span>
                  <span className={styles.emptyMsg}>No subjects assigned for this term.</span>
                </div>
              ) : (
                offerings.map((o, i) => (
                  <div key={o.id} className={styles.classItem}>
                    <span className={styles.classIndex}>{i + 1}</span>
                    <div className={styles.classInfo}>
                      <div className={styles.classTopRow}>
                        <span className={styles.classCode}>{o.subjectCode}</span>
                        {o.allLocked && <span className={styles.tagLocked}>Locked</span>}
                        {o.someLocked && (
                          <span className={styles.tagLocked}>{o.lockedCount}/{o.sectionCount} Locked</span>
                        )}
                        {o.opened && o.needsSettings && o.studentCount > 0 && (
                          <span className={styles.tagWarn}>No settings</span>
                        )}
                        {!o.opened && <span className={styles.tagWarn}>Not opened</span>}
                      </div>
                      <div className={styles.classDesc}>{o.subjectTitle}</div>
                      <div className={styles.classMeta}>
                        {classMetaText(o, isPublished)}
                        {o.creditUnits != null && ` · ${o.creditUnits} units`}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Notifications card */}
          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>
                <IconBell />
                Notifications
              </span>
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
                    <span className={`${styles.notifDot} ${!n.is_read ? styles.unread : ''}`} />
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
function StatCard({ icon, value, label, sub, highlight }) {
  return (
    <div className={`${styles.statCard} ${highlight ? styles.statCardHighlight : ''}`}>
      <div className={styles.statIconWrap}>{icon}</div>
      <div className={styles.statBody}>
        <span className={styles.statLabel}>{label}</span>
        <span className={styles.statValue}>{value}</span>
        {sub && <span className={styles.statSub}>{sub}</span>}
      </div>
    </div>
  )
}
