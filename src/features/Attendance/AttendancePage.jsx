import { useState } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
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

const SUB_TABS = [
  { key: 'encoder',        label: 'Encoder' },
  { key: 'midterm-summary', label: 'Midterm Summary' },
  { key: 'final-summary',   label: 'Final Summary' },
]

export default function AttendancePage({ classOfferingId, readOnly = false, readOnlyReason = null }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [subTab, setSubTab] = useState('encoder')

  if (!classOfferingId) {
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
          {subTab === 'encoder' && (
            <AttendanceEncoderGrid
              classOfferingId={classOfferingId}
              userId={userId}
              readOnly={readOnly}
              readOnlyReason={readOnlyReason}
            />
          )}
          {(subTab === 'midterm-summary' || subTab === 'final-summary') && (
            <AttendanceSummaryPanel
              key={`${classOfferingId}-${subTab}`}
              classOfferingId={classOfferingId}
              defaultPeriod={subTab === 'midterm-summary' ? 'midterm' : 'final'}
            />
          )}
        </div>
      </div>
    </div>
  )
}
