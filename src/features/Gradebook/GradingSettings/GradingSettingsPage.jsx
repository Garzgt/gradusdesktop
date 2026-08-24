import { useState, useEffect, useRef, useCallback } from 'react'
import { fetchGradingSettings, saveGradingSettings, saveLockState, fetchIsFinalized } from './services/gradingSettingsService'
import { getAutoSaveDelay } from '@/services/autoSaveDelay'
import styles from './GradingSettingsPage.module.css'

function noArrows(e) {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault()
}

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

const COLORS = {
  attendance: '#3b82f6',
  quizzes:    '#8b5cf6',
  activities: '#f59e0b',
  recitation: '#10b981',
  laboratory: '#06b6d4',
  majorExam:  '#ef4444',
}

const DEFAULT_MAX = {
  q1:0, q2:0, q3:0, q4:0, q5:0,
  a1:0, a2:0, a3:0, a4:0, a5:0,
  recitation:100, lab:30, exam:100,
}

function ProgressBar({ value }) {
  const pct  = Math.min(100, Math.max(0, value))
  const color = value === 100 ? '#15803d' : value > 100 ? '#b91c1c' : '#1e3a8a'
  return (
    <div className={styles.progressTrack}>
      <div className={styles.progressFill} style={{ width: `${pct}%`, background: color }} />
    </div>
  )
}

export default function GradingSettingsPage({ classOfferingId, onSaved, readOnly = false }) {
  const [classType, setClassType] = useState('non_lab')
  const [weights, setWeights]     = useState({ attendance:0, quizzes:0, activities:0, recitation:0, laboratory:0, majorExam:0 })
  const [maxScores, setMaxScores] = useState(DEFAULT_MAX)
  const [hasMigration, setHasMigration] = useState(true)

  const [transmutationBase, setTransmutationBase] = useState(50)
  const [baseInput, setBaseInput] = useState('50')

  const [loading, setLoading]       = useState(false)
  const [autoSaving, setAutoSaving] = useState(false)
  const [saved, setSaved]           = useState(false)
  const [error, setError]           = useState(null)
  const [isLocked, setIsLocked]     = useState(false)
  const [isFinalized, setIsFinalized] = useState(false)
  const [lockSaving, setLockSaving] = useState(false)

  const autoSaveTimer            = useRef(null)
  const latestWeights            = useRef(weights)
  const latestClassType          = useRef(classType)
  const latestTransmutationBase  = useRef(transmutationBase)
  const latestMaxScores          = useRef(maxScores)
  const latestHasMigration       = useRef(hasMigration)
  const latestIsLocked           = useRef(isLocked)

  useEffect(() => { latestWeights.current           = weights           }, [weights])
  useEffect(() => { latestClassType.current         = classType         }, [classType])
  useEffect(() => { latestTransmutationBase.current = transmutationBase }, [transmutationBase])
  useEffect(() => { latestMaxScores.current         = maxScores         }, [maxScores])
  useEffect(() => { latestHasMigration.current      = hasMigration      }, [hasMigration])
  useEffect(() => { latestIsLocked.current          = isLocked          }, [isLocked])

  useEffect(() => () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current) }, [])

  useEffect(() => {
    if (!classOfferingId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all([fetchGradingSettings(classOfferingId), fetchIsFinalized(classOfferingId)])
      .then(([data, finalized]) => {
        if (cancelled) return
        setIsFinalized(finalized)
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
          const b = Number(data.transmutation_base) || 50
          setTransmutationBase(b)
          setBaseInput(String(b))
          setIsLocked(data.is_locked ?? false)
        }
      })
      .catch(e => { if (!cancelled) setError(e.message ?? 'Failed to load settings.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  const doAutoSave = useCallback(async () => {
    if (latestIsLocked.current || readOnly) return
    const ct  = latestClassType.current
    const w   = latestWeights.current
    const tb  = latestTransmutationBase.current
    const ms  = latestMaxScores.current
    const hm  = latestHasMigration.current
    const keys  = ct === 'lab' ? LAB_KEYS : NON_LAB_KEYS
    const total = keys.reduce((s, k) => s + (Number(w[k]) || 0), 0)
    if (Math.round(total) !== 100) {
      setError(`Weights total ${total}% — must equal 100% to save.`)
      return
    }
    setAutoSaving(true)
    setError(null)
    try {
      await saveGradingSettings(classOfferingId, { classType: ct, weights: w, maxScores: ms, hasMigration: hm, transmutationBase: tb })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
      onSaved?.()
    } catch (e) {
      setError(e.message ?? 'Save failed.')
    } finally {
      setAutoSaving(false)
    }
  }, [classOfferingId, readOnly])

  function scheduleAutoSave() {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(doAutoSave, getAutoSaveDelay(800))
  }

  async function handleToggleLock() {
    if (lockSaving || isFinalized || readOnly) return
    setLockSaving(true)
    setError(null)
    try {
      const next = !isLocked
      await saveLockState(classOfferingId, next)
      setIsLocked(next)
      onSaved?.()
    } catch (e) {
      setError(e.message ?? 'Failed to update lock state.')
    } finally {
      setLockSaving(false)
    }
  }

  const activeKeys     = classType === 'lab' ? LAB_KEYS : NON_LAB_KEYS
  const total          = activeKeys.reduce((s, k) => s + (Number(weights[k]) || 0), 0)
  const isValid         = Math.round(total) === 100
  const effectiveLocked = isLocked || readOnly

  function handleClassTypeChange(type) {
    if (readOnly) return
    setClassType(type)
    if (type === 'non_lab') setWeights(prev => ({ ...prev, laboratory: 0 }))
    scheduleAutoSave()
  }

  function handleWeightChange(key, val) {
    if (readOnly) return
    setWeights(prev => ({ ...prev, [key]: val === '' ? '' : Math.min(100, Math.max(0, Number(val) || 0)) }))
    setSaved(false)
    setError(null)
    scheduleAutoSave()
  }

  function handleBaseBlur() {
    if (readOnly) return
    const v = Math.min(75, Math.max(50, parseInt(baseInput) || 50))
    setTransmutationBase(v)
    setBaseInput(String(v))
    scheduleAutoSave()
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

      {/* ── Top bar ── */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <span className={styles.topBarLabel}>Class Type</span>
          <div className={styles.typeToggle}>
            {[['non_lab','Non-Lab'],['lab','Lab']].map(([val, label]) => (
              <button
                key={val}
                className={`${styles.typeBtn} ${classType === val ? styles.typeBtnActive : ''}`}
                onClick={() => !effectiveLocked && handleClassTypeChange(val)}
                disabled={effectiveLocked}
              >
                {label}
              </button>
            ))}
          </div>
          {isLocked && !isFinalized && !readOnly && <span className={styles.lockedBadge}>🔒 Locked</span>}
          {isFinalized && <span className={styles.lockedBadge}>🔒 Finalized</span>}
        </div>
        <div className={styles.topBarRight}>
          {error      && <span className={styles.errorChip}>{error}</span>}
          {autoSaving && <span className={styles.autoSavingChip}>Saving…</span>}
          {saved      && !autoSaving && <span className={styles.savedChip}>✓ Saved</span>}
          {readOnly ? (
            <span className={styles.lockedBadge} title="Archived class — read-only">
              🔒 Read-only
            </span>
          ) : isFinalized ? (
            <span className={styles.lockedBadge} title="Unfinalize in Finalize Grades to unlock">
              Unfinalize in Finalize Grades to unlock
            </span>
          ) : (
            <button
              className={isLocked ? styles.unlockBtn : styles.lockBtn}
              disabled={lockSaving}
              onClick={handleToggleLock}
            >
              {lockSaving ? '…' : isLocked ? 'Unlock Grades' : 'Lock Grades'}
            </button>
          )}
        </div>
      </div>

      {!hasMigration && (
        <div className={styles.migrationBanner}>
          <strong>DB migration required</strong> — Run the SQL migration in Supabase to enable max score inputs. Weights can still be saved.
        </div>
      )}

      <div className={styles.body}>

        {/* ── Panel 1: Component Weights ── */}
        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <div className={styles.panelTitle}>Component Weights</div>
              <div className={styles.panelSubtitle}>Must total exactly 100%</div>
            </div>
            <span className={`${styles.totalChip} ${isValid ? styles.totalChipOk : total > 100 ? styles.totalChipOver : styles.totalChipUnder}`}>
              {total}% {isValid ? '✓' : total > 100 ? '▲ over' : '▼ under'}
            </span>
          </div>

          <div className={styles.weightList}>
            {activeKeys.map(key => {
              const pct = Math.min(100, Number(weights[key]) || 0)
              return (
                <div key={key} className={styles.weightRow}>
                  <div className={styles.weightDot} style={{ background: COLORS[key] }} />
                  <span className={styles.compLabel}>{LABELS[key]}</span>
                  <div className={styles.weightBarWrap}>
                    <div className={styles.weightBar} style={{ width: `${pct}%`, background: COLORS[key] }} />
                  </div>
                  <div className={styles.weightInputWrap}>
                    <input
                      type="number"
                      className={`${styles.weightInput} ${effectiveLocked ? styles.inputLocked : ''}`}
                      min="0" max="100" step="1"
                      value={weights[key]}
                      readOnly={effectiveLocked}
                      onChange={e => handleWeightChange(key, e.target.value)}
                      onKeyDown={noArrows}
                    />
                    <span className={styles.pctSign}>%</span>
                  </div>
                </div>
              )
            })}
          </div>

          <div className={styles.progressWrap}>
            <ProgressBar value={total} />
            <span className={`${styles.progressLabel} ${isValid ? styles.progressOk : total > 100 ? styles.progressOver : styles.progressUnder}`}>
              {isValid ? 'All weights are correct' : `${Math.abs(100 - total)}% ${total > 100 ? 'over limit' : 'remaining'}`}
            </span>
          </div>
        </div>

        {/* ── Panel 2: Transmutation Base ── */}
        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <div className={styles.panelTitle}>Transmutation Base</div>
              <div className={styles.panelSubtitle}>Applies to Quizzes, Activities, Lab, and Major Exam</div>
            </div>
          </div>

          <div className={styles.weightRow}>
            <span className={styles.compLabel}>Base Score</span>
            <span className={styles.baseHint}>min 50 · max 75</span>
            <div className={styles.weightInputWrap}>
              <input
                type="number"
                className={`${styles.weightInput} ${effectiveLocked ? styles.inputLocked : ''}`}
                min="50" max="75" step="1"
                value={baseInput}
                readOnly={effectiveLocked}
                onChange={e => { if (!readOnly) { setBaseInput(e.target.value); setSaved(false); setError(null) } }}
                onBlur={handleBaseBlur}
                onKeyDown={e => { noArrows(e); if (e.key === 'Enter') handleBaseBlur() }}
              />
            </div>
          </div>

          <div className={styles.baseScaleBar}>
            {[50, 55, 60, 65, 70, 75].map(v => (
              <button
                key={v}
                className={`${styles.baseScaleBtn} ${transmutationBase === v ? styles.baseScaleBtnActive : ''}`}
                onClick={() => {
                  if (effectiveLocked) return
                  setTransmutationBase(v)
                  setBaseInput(String(v))
                  setSaved(false)
                  scheduleAutoSave()
                }}
                disabled={effectiveLocked}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

      </div>
    </div>
  )
}
