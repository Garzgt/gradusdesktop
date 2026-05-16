import { useState, useEffect } from 'react'
import { fetchGradingSettings, saveGradingSettings } from './services/gradingSettingsService'
import styles from './GradingSettingsPage.module.css'

const NON_LAB_KEYS = ['attendance', 'quizzes', 'activities', 'recitation', 'majorExam']
const LAB_KEYS     = ['attendance', 'quizzes', 'activities', 'recitation', 'laboratory', 'majorExam']

const LABELS = {
  attendance: 'Attendance',
  quizzes:    'Quizzes',
  activities: 'Activities',
  recitation: 'Recitation',
  laboratory: 'Laboratory',
  majorExam:  'Major Exam',
}

const DEFAULT_MAX = {
  q1:0, q2:0, q3:0, q4:0, q5:0,
  a1:0, a2:0, a3:0, a4:0, a5:0,
  recitation:100, lab:30, exam:100,
}

function ProgressBar({ value }) {
  const pct   = Math.min(100, Math.max(0, value))
  const color  = value === 100 ? '#15803d' : value > 100 ? '#b91c1c' : '#1e3a8a'
  return (
    <div className={styles.progressTrack}>
      <div className={styles.progressFill} style={{ width: `${pct}%`, background: color }} />
    </div>
  )
}

export default function GradingSettingsPage({ classOfferingId, onSaved }) {
  const [classType, setClassType]       = useState('non_lab')
  const [weights, setWeights]           = useState({ attendance:0, quizzes:0, activities:0, recitation:0, laboratory:0, majorExam:0 })
  const [maxScores, setMaxScores]       = useState(DEFAULT_MAX)
  const [hasMigration, setHasMigration] = useState(true)
  const [loading, setLoading]           = useState(false)
  const [saving, setSaving]             = useState(false)
  const [saved, setSaved]               = useState(false)
  const [error, setError]               = useState(null)
  const [isLocked, setIsLocked]         = useState(false)

  useEffect(() => {
    if (!classOfferingId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchGradingSettings(classOfferingId)
      .then(data => {
        if (cancelled) return
        if (data) {
          setClassType(data.class_type ?? 'non_lab')
          setWeights({
            attendance: Number(data.weight_attendance) || 0,
            quizzes:    Number(data.weight_quizzes)    || 0,
            activities: Number(data.weight_activities) || 0,
            recitation: Number(data.weight_recitation) || 0,
            laboratory: Number(data.weight_laboratory) || 0,
            majorExam:  Number(data.weight_major_exam) || 0,
          })
          const migrated = !data._migrationNeeded
          setHasMigration(migrated)
          if (migrated) {
            setMaxScores({
              q1: Number(data.q1_max) || 0, q2: Number(data.q2_max) || 0,
              q3: Number(data.q3_max) || 0, q4: Number(data.q4_max) || 0,
              q5: Number(data.q5_max) || 0,
              a1: Number(data.a1_max) || 0, a2: Number(data.a2_max) || 0,
              a3: Number(data.a3_max) || 0, a4: Number(data.a4_max) || 0,
              a5: Number(data.a5_max) || 0,
              recitation: Number(data.recitation_max) || 100,
              lab:        Number(data.lab_max)        || 30,
              exam:       Number(data.exam_max)       || 100,
            })
          }
          setIsLocked(data.is_locked ?? false)
        }
      })
      .catch(e => { if (!cancelled) setError(e.message ?? 'Failed to load settings.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  const activeKeys = classType === 'lab' ? LAB_KEYS : NON_LAB_KEYS
  const total      = activeKeys.reduce((s, k) => s + (Number(weights[k]) || 0), 0)
  const isValid    = Math.round(total) === 100

  function handleClassTypeChange(type) {
    setClassType(type)
    if (type === 'non_lab') setWeights(prev => ({ ...prev, laboratory: 0 }))
    setSaved(false)
  }

  function handleWeightChange(key, val) {
    setWeights(prev => ({ ...prev, [key]: val === '' ? '' : Math.min(100, Math.max(0, Number(val) || 0)) }))
    setSaved(false)
  }

  function handleMaxChange(key, val) {
    setMaxScores(prev => ({ ...prev, [key]: val === '' ? '' : Math.max(0, Number(val) || 0) }))
    setSaved(false)
  }

  async function handleSave() {
    if (saving || isLocked) return
    if (!isValid) {
      setError(`Weights total ${total}% — must equal exactly 100% before saving.`)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await saveGradingSettings(classOfferingId, { classType, weights, maxScores, hasMigration })
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
      onSaved?.()
    } catch (e) {
      setError(e.message ?? 'Save failed.')
    } finally {
      setSaving(false)
    }
  }

  if (!classOfferingId) return null

  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.loadingWrap}>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.15 }} />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>

      {/* ── Top bar: class type + save ── */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <span className={styles.topBarLabel}>Class Type</span>
          <div className={styles.typeToggle}>
            {[['non_lab','Non-Lab'],['lab','Lab']].map(([val, label]) => (
              <button
                key={val}
                className={`${styles.typeBtn} ${classType === val ? styles.typeBtnActive : ''}`}
                onClick={() => !isLocked && handleClassTypeChange(val)}
                disabled={isLocked}
              >
                {label}
              </button>
            ))}
          </div>
          {isLocked && <span className={styles.lockedBadge}>Locked</span>}
        </div>
        <div className={styles.topBarRight}>
          {error  && <span className={styles.errorChip}>{error}</span>}
          {saved  && <span className={styles.savedChip}>Saved</span>}
          {!isLocked && (
            <button className={styles.saveBtn} onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          )}
        </div>
      </div>

      {!hasMigration && (
        <div className={styles.migrationBanner}>
          <strong>DB migration required</strong> — Run the SQL migration in Supabase to enable max score inputs. Weights can still be saved.
        </div>
      )}

      {/* ── Two-column body ── */}
      <div className={styles.body}>

        {/* ── LEFT: Weights ── */}
        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>Component Weights</span>
            <span className={`${styles.totalChip} ${isValid ? styles.totalChipOk : total > 100 ? styles.totalChipOver : styles.totalChipUnder}`}>
              {total}% {isValid ? '✓' : total > 100 ? '↑ over' : '↓ under'}
            </span>
          </div>

          <div className={styles.weightList}>
            {activeKeys.map(key => (
              <div key={key} className={styles.weightRow}>
                <span className={styles.compLabel}>{LABELS[key]}</span>
                <div className={styles.weightInputWrap}>
                  <input
                    type="number"
                    className={`${styles.weightInput} ${isLocked ? styles.inputLocked : ''}`}
                    min="0" max="100" step="1"
                    value={weights[key]}
                    readOnly={isLocked}
                    onChange={e => handleWeightChange(key, e.target.value)}
                  />
                  <span className={styles.pctSign}>%</span>
                </div>
              </div>
            ))}
          </div>

          <div className={styles.progressWrap}>
            <ProgressBar value={total} />
            <span className={`${styles.progressLabel} ${isValid ? styles.progressOk : total > 100 ? styles.progressOver : styles.progressUnder}`}>
              {isValid ? 'Weights are correct' : `${Math.abs(100 - total)}% ${total > 100 ? 'over' : 'remaining'}`}
            </span>
          </div>
        </div>

        {/* ── RIGHT: Max Scores ── */}
        <div className={`${styles.panel} ${!hasMigration ? styles.panelDisabled : ''}`}>
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>Max Scores per Item</span>
            {!hasMigration && <span className={styles.migrationChip}>Requires migration</span>}
          </div>

          {/* Quizzes */}
          <div className={styles.maxGroup}>
            <span className={styles.maxGroupLabel}>Quizzes (Q1 – Q5)</span>
            <div className={styles.maxRow}>
              {[1,2,3,4,5].map(n => (
                <div key={n} className={styles.maxItem}>
                  <span className={styles.maxItemLabel}>Q{n}</span>
                  <input
                    type="number"
                    className={`${styles.maxInput} ${isLocked || !hasMigration ? styles.inputLocked : ''}`}
                    min="0" step="1"
                    value={maxScores[`q${n}`]}
                    readOnly={isLocked || !hasMigration}
                    onChange={e => handleMaxChange(`q${n}`, e.target.value)}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Activities */}
          <div className={styles.maxGroup}>
            <span className={styles.maxGroupLabel}>Activities (A1 – A5)</span>
            <div className={styles.maxRow}>
              {[1,2,3,4,5].map(n => (
                <div key={n} className={styles.maxItem}>
                  <span className={styles.maxItemLabel}>A{n}</span>
                  <input
                    type="number"
                    className={`${styles.maxInput} ${isLocked || !hasMigration ? styles.inputLocked : ''}`}
                    min="0" step="1"
                    value={maxScores[`a${n}`]}
                    readOnly={isLocked || !hasMigration}
                    onChange={e => handleMaxChange(`a${n}`, e.target.value)}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Single components */}
          <div className={styles.maxGroup}>
            <span className={styles.maxGroupLabel}>Single Components</span>
            <div className={styles.singleList}>
              {[
                ['recitation', 'Recitation', true],
                ['lab',        'Laboratory', classType === 'lab'],
                ['exam',       'Major Exam', true],
              ].filter(([,,show]) => show).map(([key, label]) => (
                <div key={key} className={styles.singleRow}>
                  <span className={styles.compLabel}>{label}</span>
                  <input
                    type="number"
                    className={`${styles.maxInput} ${isLocked || !hasMigration ? styles.inputLocked : ''}`}
                    min="1" step="1"
                    value={maxScores[key]}
                    readOnly={isLocked || !hasMigration}
                    onChange={e => handleMaxChange(key, e.target.value)}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
