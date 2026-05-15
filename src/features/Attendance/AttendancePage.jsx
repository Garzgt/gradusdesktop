import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { fetchClassOffering } from '../ClassRoster/services/classRosterService'
import AttendanceEncoderGrid from './components/AttendanceEncoderGrid'
import AttendanceSummaryPanel from './components/AttendanceSummaryPanel'
import styles from './AttendancePage.module.css'

const IconCalendar = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
    <path d="M9 16l2 2 4-4"/>
  </svg>
)

const IconSelect = () => (
  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
  </svg>
)

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

const SUB_TABS = [
  { key: 'encoder',        label: 'Encoder' },
  { key: 'midterm-summary', label: 'Midterm Summary' },
  { key: 'final-summary',   label: 'Final Summary' },
]

export default function AttendancePage({ selectedAssignment }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [offerings, setOfferings]               = useState([])
  const [activeOfferingId, setActiveOfferingId] = useState(null)
  const [subTab, setSubTab]                     = useState('encoder')
  const [loadingOfferings, setLoadingOfferings] = useState(false)
  const [error, setError]                       = useState(null)

  useEffect(() => {
    if (!selectedAssignment || !userId) return
    let cancelled = false
    setLoadingOfferings(true)
    setError(null)
    fetchClassOffering(
      selectedAssignment.teacher_id,
      selectedAssignment.subject_id,
      selectedAssignment.term_id,
    )
      .then(data => {
        if (cancelled) return
        setOfferings(data)
        setActiveOfferingId(prev => {
          const stillExists = data.some(o => o.id === prev)
          return stillExists ? prev : (data[0]?.id ?? null)
        })
      })
      .catch(() => { if (!cancelled) setError('Failed to load class sections.') })
      .finally(() => { if (!cancelled) setLoadingOfferings(false) })
    return () => { cancelled = true }
  }, [selectedAssignment, userId])

  if (!selectedAssignment) {
    return (
      <div className={styles.page}>
        <div className={styles.unselectedState}>
          <span className={styles.unselectedIcon}><IconSelect /></span>
          <span className={styles.unselectedTitle}>No class selected</span>
          <span className={styles.unselectedMsg}>
            Go to My Classes → Active Term Classes and select a class.
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>

      {/* ── Attendance card ── */}
      <div className={styles.card}>

        {/* ── Card header ── */}
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <span className={styles.cardIcon}><IconCalendar /></span>
            <span className={styles.cardTitle}>Attendance</span>
          </div>
          <div className={styles.headerRight}>
            {!loadingOfferings && offerings.length > 1 && (
              <div className={styles.sectionTabBar}>
                {offerings.map(o => (
                  <button
                    key={o.id}
                    className={`${styles.sectionTab} ${o.id === activeOfferingId ? styles.sectionTabActive : ''}`}
                    onClick={() => setActiveOfferingId(o.id)}
                  >
                    {o.sections?.section_code ?? 'Unknown'}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Sub-tab bar ── */}
        <div className={styles.subTabBar}>
          {SUB_TABS.map(t => (
            <button
              key={t.key}
              className={`${styles.subTab} ${subTab === t.key ? styles.subTabActive : ''}`}
              onClick={() => setSubTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* ── Card body ── */}
        <div className={styles.cardBody}>
          {loadingOfferings ? (
            <SkeletonRows count={5} />
          ) : error ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyMsg}>{error}</span>
            </div>
          ) : !activeOfferingId ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyTitle}>No sections found</span>
              <span className={styles.emptyMsg}>
                Import a classlist first to create a class offering for this subject.
              </span>
            </div>
          ) : (
            <>
              {subTab === 'encoder' && (
                <AttendanceEncoderGrid
                  classOfferingId={activeOfferingId}
                  userId={userId}
                />
              )}
              {(subTab === 'midterm-summary' || subTab === 'final-summary') && (
                <AttendanceSummaryPanel
                  key={`${activeOfferingId}-${subTab}`}
                  classOfferingId={activeOfferingId}
                  defaultPeriod={subTab === 'midterm-summary' ? 'midterm' : 'final'}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
