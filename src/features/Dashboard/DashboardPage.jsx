import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchActiveTerm,
  fetchTeacherRecord,
  fetchClassOfferings,
  fetchGradeStatusCounts,
  fetchStudentCount,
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
const IconDraft = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>
)
const IconPosted = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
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

function timeAgo(d) {
  const s = Math.floor((Date.now() - new Date(d)) / 1000)
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function SkeletonRows({ count = 3 }) {
  return (
    <div className={styles.loadingRow}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeleton} style={{ height: 52, opacity: 1 - i * 0.25 }} />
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
  const [gradeStatus, setGradeStatus] = useState({ draft: 0, posted: 0, noGrades: 0 })
  const [studentCount, setStudentCount] = useState(0)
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
        const [offsR, gsR, scR, nsR] = await Promise.allSettled([
          fetchClassOfferings(teacherRec.id, activeTerm.id),
          fetchGradeStatusCounts(teacherRec.id, activeTerm.id),
          fetchStudentCount(teacherRec.id, activeTerm.id),
          fetchRecentNotifications(userId),
        ])
        if (offsR.status === 'fulfilled') setOfferings(offsR.value)
        if (gsR.status === 'fulfilled')   setGradeStatus(gsR.value)
        if (scR.status === 'fulfilled')   setStudentCount(scR.value)
        if (nsR.status === 'fulfilled')   setNotifs(nsR.value)
      }
    } catch (e) {
      console.error('Dashboard load error:', e)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  return (
    <div className={styles.page}>
      <div className={styles.body}>

        {/* ── Term card ── */}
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
          <StatCard icon={<IconClasses />}  value={loading ? '—' : offerings.length}  label="Assigned Subjects" sub="Subjects this term" />
          <StatCard icon={<IconDraft />}    value={loading ? '—' : gradeStatus.draft}  label="Draft Grades"      sub="Pending submission" />
          <StatCard icon={<IconPosted />}   value={loading ? '—' : gradeStatus.posted} label="Posted Grades"     sub="Successfully posted" />
          <StatCard icon={<IconStudents />} value={loading ? '—' : studentCount}       label="Total Students"    sub="Enrolled this term" />
        </div>

        {/* ── Two columns ── */}
        <div className={styles.columns}>

          {/* Class list */}
          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>My Classes This Term</span>
              {!loading && (
                <span className={styles.sectionCount}>
                  {offerings.length} {offerings.length === 1 ? 'subject' : 'subjects'}
                </span>
              )}
            </div>
            <div className={styles.sectionBody}>
              {loading ? (
                <SkeletonRows count={4} />
              ) : offerings.length === 0 ? (
                <div className={styles.emptyState}>
                  <span className={styles.emptyIcon}><IconClasses /></span>
                  <span className={styles.emptyMsg}>No subjects assigned for this term.</span>
                </div>
              ) : (
                offerings.map((o, i) => {
                  const yearLabel = o.subjects?.year_level ? `Year ${o.subjects.year_level}` : ''
                  const semLabel  = o.subjects?.semester === 1 ? '1st Sem' : o.subjects?.semester === 2 ? '2nd Sem' : ''
                  return (
                    <div key={o.id} className={styles.classItem}>
                      <span className={styles.classIndex}>{i + 1}</span>
                      <div className={styles.classInfo}>
                        <div className={styles.classCode}>{o.subjects?.subject_code ?? '—'}</div>
                        <div className={styles.classDesc}>{o.subjects?.title ?? ''}</div>
                        <div className={styles.classMeta}>
                          {[o.programs?.code, yearLabel, semLabel].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      {o.subjects?.credit_units != null && (
                        <span className={styles.classUnits}>{o.subjects.credit_units} units</span>
                      )}
                    </div>
                  )
                })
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
                      <div className={styles.notifTime}>{timeAgo(n.created_at)}</div>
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
function StatCard({ icon, value, label, sub }) {
  return (
    <div className={styles.statCard}>
      <div className={styles.statIconWrap}>{icon}</div>
      <div className={styles.statBody}>
        <span className={styles.statLabel}>{label}</span>
        <span className={styles.statValue}>{value}</span>
        {sub && <span className={styles.statSub}>{sub}</span>}
      </div>
    </div>
  )
}
