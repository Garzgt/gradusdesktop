import { useState, useEffect } from 'react'
import { fetchGradingSettings } from './GradingSettings/services/gradingSettingsService'
import GradingSettingsPage from './GradingSettings/GradingSettingsPage'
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
  { key: 'scores',      label: 'Scores ↗',   fullScreen: true },
  { key: 'midterm',     label: 'Midterm'     },
  { key: 'final-term',  label: 'Final Term'  },
  { key: 'final-grade', label: 'Final Grade' },
  { key: 'sog',         label: 'SOG'         },
]

// Reused by TeacherDesktopNavigator, which fetches grading settings independently for the
// full-screen Scores sheet (that page renders outside GradebookPage's own tree entirely, so it
// can't share this component's state) — kept here as the one place the raw grade_sheet_settings
// row shape gets normalized into camelCase.
export function normalizeSettings(data) {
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
    recitationMax:     Number(data.recitation_max)    || 0,
    labMax:            Number(data.lab_max)            || 0,
    examMax:           Number(data.exam_max)           || 0,
    transmutationBase: Number(data.transmutation_base) || 50,
    isLocked:          data.is_locked                  ?? false,
  }
}

// Weights must sum to 100 before any grade can mean anything — shared with
// TeacherDesktopNavigator's full-screen Scores sheet so it blocks entry on the same condition.
export function isSettingsConfigured(settings) {
  if (!settings) return false
  return Math.round(
    settings.weightAttendance + settings.weightQuizzes + settings.weightActivities +
    settings.weightRecitation + settings.weightLaboratory + settings.weightMajorExam
  ) === 100
}

export default function GradebookPage({ classOfferingId, readOnly = false, onOpenScores }) {
  const [subTab, setSubTab]     = useState('settings')
  const [settings, setSettings] = useState(null)
  const [settingsKey, setSettingsKey] = useState(0)

  // Load grading settings whenever offering or key changes
  useEffect(() => {
    if (!classOfferingId) { setSettings(null); return }
    let cancelled = false
    fetchGradingSettings(classOfferingId)
      .then(data => { if (!cancelled) setSettings(normalizeSettings(data)) })
      .catch(() => { if (!cancelled) setSettings(null) })
    return () => { cancelled = true }
  }, [classOfferingId, settingsKey])

  // Weights must sum to 100 before any grade can mean anything — entering scores against an
  // unconfigured (or partially configured) weight split would just get silently discarded the
  // moment the teacher finishes Settings, so block entry until then. Settings itself stays
  // editable regardless — it's the only way out of this state.
  const isConfigured = isSettingsConfigured(settings)
  const gradingReadOnly = readOnly || !isConfigured

  if (!classOfferingId) {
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
        </div>

        {/* ── Sub-tab bar ── */}
        <div className={styles.subTabBar}>
          {SUB_TABS.map(t => (
            <button
              key={t.key}
              className={`${styles.subTab} ${subTab === t.key ? styles.subTabActive : ''}`}
              onClick={() => t.fullScreen ? onOpenScores?.() : setSubTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* ── Not-configured banner ── */}
        {subTab !== 'settings' && settings && !isConfigured && (
          <div className={styles.notConfiguredBanner}>
            Grading weights don't total 100% yet — go to Settings and finish configuring them before entering attendance or grades here.
          </div>
        )}

        {/* ── Card body ── */}
        <div className={styles.cardBody}>
          {subTab === 'settings' && (
            <GradingSettingsPage
              key={classOfferingId}
              classOfferingId={classOfferingId}
              onSaved={() => setSettingsKey(k => k + 1)}
              readOnly={readOnly}
            />
          )}
          {subTab === 'midterm' && (
            <MidtermComputationPage
              key={classOfferingId}
              classOfferingId={classOfferingId}
              settings={settings}
            />
          )}
          {subTab === 'final-term' && (
            <FinalTermComputationPage
              key={classOfferingId}
              classOfferingId={classOfferingId}
              settings={settings}
            />
          )}
          {subTab === 'final-grade' && (
            <FinalGradeViewPage
              key={classOfferingId}
              classOfferingId={classOfferingId}
              readOnly={gradingReadOnly}
            />
          )}
          {subTab === 'sog' && (
            <SogPage
              key={classOfferingId}
              classOfferingId={classOfferingId}
              readOnly={gradingReadOnly}
            />
          )}
        </div>
      </div>
    </div>
  )
}
