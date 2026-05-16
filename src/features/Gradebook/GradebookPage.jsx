import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { fetchClassOffering } from '../ClassRoster/services/classRosterService'
import { fetchGradingSettings } from './GradingSettings/services/gradingSettingsService'
import GradingSettingsPage from './GradingSettings/GradingSettingsPage'
import ComponentScoresPage from './ComponentScores/ComponentScoresPage'
import MidtermComputationPage from './MidtermComputation/MidtermComputationPage'
import FinalTermComputationPage from './FinalTermComputation/FinalTermComputationPage'
import FinalGradeViewPage from './FinalGradeView/FinalGradeViewPage'
import SogPage from './Sog/SogPage'
import styles from './GradebookPage.module.css'

const IconGradebook = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="20" x2="18" y2="10"/>
    <line x1="12" y1="20" x2="12" y2="4"/>
    <line x1="6" y1="20" x2="6" y2="14"/>
  </svg>
)

const SUB_TABS = [
  { key: 'settings',    label: 'Settings'    },
  { key: 'scores',      label: 'Scores'      },
  { key: 'midterm',     label: 'Midterm'     },
  { key: 'final-term',  label: 'Final Term'  },
  { key: 'final-grade', label: 'Final Grade' },
  { key: 'sog',         label: 'SOG'         },
]

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

function normalizeSettings(data) {
  if (!data) return null
  return {
    classType:        data.class_type,
    weightAttendance: Number(data.weight_attendance)  || 0,
    weightQuizzes:    Number(data.weight_quizzes)     || 0,
    weightActivities: Number(data.weight_activities)  || 0,
    weightRecitation: Number(data.weight_recitation)  || 0,
    weightLaboratory: Number(data.weight_laboratory)  || 0,
    weightMajorExam:  Number(data.weight_major_exam)  || 0,
    q1Max: Number(data.q1_max) || 0, q2Max: Number(data.q2_max) || 0,
    q3Max: Number(data.q3_max) || 0, q4Max: Number(data.q4_max) || 0,
    q5Max: Number(data.q5_max) || 0,
    a1Max: Number(data.a1_max) || 0, a2Max: Number(data.a2_max) || 0,
    a3Max: Number(data.a3_max) || 0, a4Max: Number(data.a4_max) || 0,
    a5Max: Number(data.a5_max) || 0,
    recitationMax:     Number(data.recitation_max)    || 100,
    labMax:            Number(data.lab_max)            || 30,
    examMax:           Number(data.exam_max)           || 100,
    transmutationBase: Number(data.transmutation_base) || 50,
    isLocked:          data.is_locked                  ?? false,
  }
}

export default function GradebookPage({ selectedAssignment }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [offerings, setOfferings]             = useState([])
  const [activeOfferingId, setActiveOfferingId] = useState(null)
  const [subTab, setSubTab]                   = useState('settings')
  const [loadingOfferings, setLoadingOfferings] = useState(false)
  const [settings, setSettings]               = useState(null)
  const [settingsKey, setSettingsKey]         = useState(0)
  const [error, setError]                     = useState(null)

  // Load class offerings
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

  // Load grading settings whenever offering or key changes
  useEffect(() => {
    if (!activeOfferingId) { setSettings(null); return }
    let cancelled = false
    fetchGradingSettings(activeOfferingId)
      .then(data => { if (!cancelled) setSettings(normalizeSettings(data)) })
      .catch(() => { if (!cancelled) setSettings(null) })
    return () => { cancelled = true }
  }, [activeOfferingId, settingsKey])

  if (!selectedAssignment) {
    return (
      <div className={styles.page}>
        <div className={styles.unselectedState}>
          <span className={styles.unselectedIcon}><IconGradebook /></span>
          <span className={styles.unselectedTitle}>No class selected</span>
          <span className={styles.unselectedMsg}>
            Go to My Classes → Active Term and select a class to open the gradebook.
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>

        {/* ── Card header ── */}
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <span className={styles.cardIcon}><IconGradebook /></span>
            <span className={styles.cardTitle}>Gradebook</span>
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
              <span className={styles.emptyTitle}>Error</span>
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
              {subTab === 'settings' && (
                <GradingSettingsPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                  onSaved={() => setSettingsKey(k => k + 1)}
                />
              )}
              {subTab === 'scores' && (
                <ComponentScoresPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                  settings={settings}
                  onMaxesSaved={() => setSettingsKey(k => k + 1)}
                />
              )}
              {subTab === 'midterm' && (
                <MidtermComputationPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                  settings={settings}
                />
              )}
              {subTab === 'final-term' && (
                <FinalTermComputationPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                  settings={settings}
                />
              )}
              {subTab === 'final-grade' && (
                <FinalGradeViewPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                />
              )}
              {subTab === 'sog' && (
                <SogPage
                  key={activeOfferingId}
                  classOfferingId={activeOfferingId}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
