import { useState, useEffect, useRef, useCallback, Fragment } from 'react'
import { computeItemEquiv, transmuteWithMax, computeWeighted, roundTo4 } from '../utils/gradeCompute'
import {
  fetchActiveStudents,
  fetchComponentScores,
  fetchAttendancePcts,
  saveComponentScores,
  notifyScoresForPeriod,
} from './services/componentScoresService'
import { fetchPeriodSettings, savePeriodSettings } from '../GradingSettings/services/gradingSettingsService'
import { getAutoSaveDelay } from '@/services/autoSaveDelay'
import { getCurrentUserId } from '@/services/currentUser'
import { useCompactGrid } from '@/hooks/useCompactGrid'
import styles from './ComponentScoresPage.module.css'

const QUIZ_KEYS = ['q1','q2','q3','q4','q5']
const ACT_KEYS  = ['a1','a2','a3','a4','a5']

function noArrows(e) {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault()
}

function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function gradeColor(g) {
  if (g >= 85) return '#15803d'
  if (g >= 74) return '#d97706'
  return '#b91c1c'
}

function gradeBg(g) {
  if (g >= 85) return { bg: '#dcfce7', border: '#86efac' }
  if (g >= 74) return { bg: '#fef3c7', border: '#fde68a' }
  return { bg: '#fee2e2', border: '#fca5a5' }
}

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

function clampTo(v, max) {
  if (v === null || v === undefined || v === '') return null
  return Math.min(Number(max) || 100, Math.max(0, Number(v) || 0))
}

function getQMaxes(settings) {
  return QUIZ_KEYS.map((_, i) => Number(settings?.[`q${i+1}Max`]) || 0)
}
function getAMaxes(settings) {
  return ACT_KEYS.map((_, i) => Number(settings?.[`a${i+1}Max`]) || 0)
}

function liveGrade(s, scoreMap, attPcts, settings) {
  if (!settings) return null
  const sc   = scoreMap[s.studentId] ?? {}
  const att  = attPcts[s.studentId] ?? 0
  const base = settings.transmutationBase ?? 50

  const qMaxes  = getQMaxes(settings)
  const aMaxes  = getAMaxes(settings)
  const qScores = QUIZ_KEYS.map(k => Number(sc[k]) || 0)
  const aScores = ACT_KEYS.map(k  => Number(sc[k]) || 0)

  const qEquiv = computeItemEquiv(qScores, qMaxes, base)
  const aEquiv = computeItemEquiv(aScores, aMaxes, base)
  const lEquiv = settings.classType === 'lab'
    ? transmuteWithMax(sc.laboratory, settings.labMax, base)
    : null
  const eEquiv = transmuteWithMax(sc.majorExam, settings.examMax, base)

  let total = computeWeighted(att, settings.weightAttendance)
  if (qEquiv !== null) total += computeWeighted(qEquiv, settings.weightQuizzes)
  if (aEquiv !== null) total += computeWeighted(aEquiv, settings.weightActivities)
  total += computeWeighted(Number(sc.recitation) || 0, settings.weightRecitation)
  if (settings.classType === 'lab' && lEquiv !== null) total += computeWeighted(lEquiv, settings.weightLaboratory)
  if (eEquiv !== null) total += computeWeighted(eEquiv, settings.weightMajorExam)
  return total
}

function buildSaveRow(s, scoreMap, attPcts, settings, classOfferingId, period) {
  const sc   = scoreMap[s.studentId] ?? {}
  const att  = attPcts[s.studentId] ?? 0
  const base = settings.transmutationBase ?? 50

  const qMaxes  = getQMaxes(settings)
  const aMaxes  = getAMaxes(settings)

  const qScores = QUIZ_KEYS.map((k, i) => qMaxes[i] > 0 ? clampTo(sc[k], qMaxes[i]) : null)
  const aScores = ACT_KEYS.map((k,  i) => aMaxes[i] > 0 ? clampTo(sc[k], aMaxes[i]) : null)

  const qEquiv = computeItemEquiv(qScores.map(v => v ?? 0), qMaxes, base)
  const aEquiv = computeItemEquiv(aScores.map(v => v ?? 0), aMaxes, base)

  const qTotalMax   = qMaxes.reduce((s, m) => s + m, 0)
  const qTotalScore = qScores.reduce((s, v) => s + (v ?? 0), 0)
  const qRawPct     = qTotalMax > 0 ? (qTotalScore / qTotalMax) * 100 : null

  const aTotalMax   = aMaxes.reduce((s, m) => s + m, 0)
  const aTotalScore = aScores.reduce((s, v) => s + (v ?? 0), 0)
  const aRawPct     = aTotalMax > 0 ? (aTotalScore / aTotalMax) * 100 : null

  const rRaw = clampTo(sc.recitation, settings.recitationMax ?? 100)
  const lRaw = settings.classType === 'lab' ? clampTo(sc.laboratory, settings.labMax ?? 30) : null
  const eRaw = clampTo(sc.majorExam, settings.examMax ?? 100)

  const lEquiv = settings.classType === 'lab' ? transmuteWithMax(lRaw, settings.labMax ?? 30, base) : null
  const eEquiv = transmuteWithMax(eRaw, settings.examMax ?? 100, base)

  const attWt = computeWeighted(att, settings.weightAttendance)
  const qWt   = qEquiv !== null ? computeWeighted(qEquiv, settings.weightQuizzes)   : 0
  const aWt   = aEquiv !== null ? computeWeighted(aEquiv, settings.weightActivities) : 0
  const rWt   = computeWeighted(rRaw ?? 0, settings.weightRecitation)
  const lWt   = lEquiv !== null ? computeWeighted(lEquiv, settings.weightLaboratory) : 0
  const eWt   = eEquiv !== null ? computeWeighted(eEquiv, settings.weightMajorExam)  : 0

  let termGrade = attWt + qWt + aWt + rWt + eWt
  if (settings.classType === 'lab') termGrade += lWt
  termGrade = roundTo4(termGrade)

  return {
    class_offering_id: classOfferingId,
    student_id:        s.studentId,
    period,
    q1_score: qScores[0], q2_score: qScores[1], q3_score: qScores[2],
    q4_score: qScores[3], q5_score: qScores[4],
    a1_score: aScores[0], a2_score: aScores[1], a3_score: aScores[2],
    a4_score: aScores[3], a5_score: aScores[4],
    quizzes_raw:           qRawPct,
    quizzes_transmuted:    qEquiv,
    quizzes_weighted:      qWt,
    activities_raw:        aRawPct,
    activities_transmuted: aEquiv,
    activities_weighted:   aWt,
    attendance_raw:        att,
    attendance_computed:   att,
    attendance_weighted:   attWt,
    recitation_raw:        rRaw,
    recitation_transmuted: null,
    recitation_weighted:   rWt,
    laboratory_raw:        lRaw,
    laboratory_transmuted: lEquiv,
    laboratory_weighted:   settings.classType === 'lab' ? lWt : null,
    major_exam_raw:        eRaw,
    major_exam_transmuted: eEquiv,
    major_exam_weighted:   eWt,
    term_grade_numeric:    termGrade,
    term_grade_label:      att <= 40 ? (period === 'midterm' ? 'DRP' : 'FA') : 'NORMAL',
    status: 'draft',
    incentive_points:      sc.incentivePoints ?? 0,
  }
}

export default function ComponentScoresPage({ classOfferingId, settings, onMaxesSaved, readOnly = false }) {
  const [period, setPeriod]       = useState('midterm')
  const [students, setStudents]   = useState([])
  const [scoreMap, setScoreMap]   = useState({})
  const [attPcts, setAttPcts]     = useState({})
  const [loading, setLoading]     = useState(false)
  const [autoSaving, setAutoSaving] = useState(false)
  const [saved, setSaved]           = useState(false)
  const [error, setError]           = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [notifyConfirm, setNotifyConfirm] = useState(false)
  const [notifying, setNotifying]         = useState(false)
  const [notifyNote, setNotifyNote]       = useState('')

  const [localMaxes, setLocalMaxes] = useState({
    q1:0, q2:0, q3:0, q4:0, q5:0,
    a1:0, a2:0, a3:0, a4:0, a5:0,
    recitation:0, lab:0, exam:0,
  })
  const [maxSaved, setMaxSaved]   = useState(false)
  const [maxSaving, setMaxSaving] = useState(false)

  const [gridRef, compact] = useCompactGrid(1130)
  const rowRefs    = useRef([])
  const filteredRef = useRef([])
  const autoSaveTimer          = useRef(null)
  const maxSaveInFlight        = useRef(null)
  const latestScoreMap         = useRef({})
  const latestStudents         = useRef([])
  const latestAttPcts          = useRef({})
  const latestEffectiveSettings = useRef(null)

  // Load students
  useEffect(() => {
    if (!classOfferingId) { setStudents([]); setScoreMap({}); setAttPcts({}); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchActiveStudents(classOfferingId)
      .then(data => { if (!cancelled) { setStudents(data); setSelectedIdx(null) } })
      .catch(() => { if (!cancelled) setError('Failed to load students.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  // Load attendance + saved scores when period/students change
  useEffect(() => {
    if (!classOfferingId || students.length === 0) return
    let cancelled = false
    Promise.allSettled([
      fetchAttendancePcts(classOfferingId, period),
      fetchComponentScores(classOfferingId, period),
    ])
      .then(([attResult, scoresResult]) => {
        if (cancelled) return

        // Graceful fallback: use empty data when a piece isn't cached offline
        const { pcts } = attResult.status === 'fulfilled' ? attResult.value : { pcts: {} }
        const rows     = scoresResult.status === 'fulfilled' ? scoresResult.value : []

        setAttPcts(pcts)
        const map = {}
        students.forEach(s => {
          map[s.studentId] = { q1:null,q2:null,q3:null,q4:null,q5:null, a1:null,a2:null,a3:null,a4:null,a5:null, recitation:null, laboratory:null, majorExam:null, incentivePoints:0 }
        })
        rows.forEach(r => {
          map[r.student_id] = {
            q1: r.q1_score, q2: r.q2_score, q3: r.q3_score, q4: r.q4_score, q5: r.q5_score,
            a1: r.a1_score, a2: r.a2_score, a3: r.a3_score, a4: r.a4_score, a5: r.a5_score,
            recitation: r.recitation_raw,
            laboratory: r.laboratory_raw,
            majorExam:  r.major_exam_raw,
            // Not editable on this page (set via SOG) — carried through so re-saving scores
            // here doesn't wipe it back to 0 via the delete-then-insert in saveComponentScores.
            incentivePoints: Number(r.incentive_points) || 0,
          }
        })
        setScoreMap(map)
        setSaved(false)
        setSelectedIdx(null)
        setError(null)
      })
    return () => { cancelled = true }
  }, [classOfferingId, period, students])

  // Load period-specific max scores whenever period or class changes
  useEffect(() => {
    if (!classOfferingId) return
    fetchPeriodSettings(classOfferingId, period)
      .then(data => {
        if (data) {
          setLocalMaxes({
            q1: data.q1_max ?? 0, q2: data.q2_max ?? 0,
            q3: data.q3_max ?? 0, q4: data.q4_max ?? 0, q5: data.q5_max ?? 0,
            a1: data.a1_max ?? 0, a2: data.a2_max ?? 0,
            a3: data.a3_max ?? 0, a4: data.a4_max ?? 0, a5: data.a5_max ?? 0,
            recitation: data.recitation_max ?? 0,
            lab:        data.lab_max        ?? 0,
            exam:       data.exam_max       ?? 0,
          })
        } else {
          setLocalMaxes({ q1:0,q2:0,q3:0,q4:0,q5:0, a1:0,a2:0,a3:0,a4:0,a5:0, recitation:0, lab:0, exam:0 })
        }
      })
      .catch(() => { /* offline with no cache — keep current values */ })
  }, [classOfferingId, period])

  // Keep refs in sync with latest state for use inside setTimeout
  useEffect(() => { latestScoreMap.current = scoreMap }, [scoreMap])
  useEffect(() => { latestStudents.current = students }, [students])
  useEffect(() => { latestAttPcts.current = attPcts }, [attPcts])

  // Clear pending auto-save and confirms when period changes
  useEffect(() => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    setNotifyConfirm(false)
    setNotifyNote('')
  }, [period])

  // Cleanup on unmount
  useEffect(() => () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current) }, [])

  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const _q = searchQuery.trim().toLowerCase()
  const filteredStudents = _q
    ? students.filter(s => {
        const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
        return name.includes(_q) || (s.studentNumber ?? '').toLowerCase().includes(_q)
      })
    : students
  filteredRef.current = filteredStudents

  const handleKeyDown = useCallback((e) => {
    const list = filteredRef.current
    if (list.length === 0) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0)) }
  }, [])

  function updateScore(studentId, field, raw) {
    const val = raw === '' ? null : Number(raw)
    setScoreMap(prev => ({ ...prev, [studentId]: { ...(prev[studentId] ?? {}), [field]: val } }))
    setSaved(false)
  }

  function blurScore(studentId, field, raw, max) {
    if (raw !== '' && raw !== null) {
      const clamped = Math.min(Number(max) || 100, Math.max(0, parseFloat(raw) || 0))
      setScoreMap(prev => ({ ...prev, [studentId]: { ...(prev[studentId] ?? {}), [field]: clamped } }))
    }
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(doAutoSave, getAutoSaveDelay(600))
  }

  const doAutoSave = useCallback(async () => {
    const sts     = latestStudents.current
    const map     = latestScoreMap.current
    const pcts    = latestAttPcts.current
    const effSett = latestEffectiveSettings.current
    if (sts.length === 0 || !effSett || !classOfferingId) return
    setAutoSaving(true)
    setError(null)
    try {
      const rows = sts.map(s => buildSaveRow(s, map, pcts, effSett, classOfferingId, period))
      await saveComponentScores(classOfferingId, period, rows)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setAutoSaving(false)
    }
  }, [classOfferingId, period])

  async function handleMaxSave() {
    if (maxSaving || !classOfferingId || readOnly || settings?.isLocked) return
    setMaxSaving(true)
    // Tracked in a ref (not just the `maxSaving` state) so handleNotifyScores can await this
    // exact in-flight write — state updates aren't visible synchronously to a click that lands
    // right after this blur fires.
    const task = (async () => {
      try {
        await savePeriodSettings(classOfferingId, period, localMaxes)
        setMaxSaved(true)
        setTimeout(() => setMaxSaved(false), 2000)
        onMaxesSaved?.()
      } catch (e) {
        setError(`Max save failed: ${e.message}`)
      } finally {
        setMaxSaving(false)
        maxSaveInFlight.current = null
      }
    })()
    maxSaveInFlight.current = task
    await task
  }

  async function handleNotifyScores() {
    if (!classOfferingId || notifying) return
    setNotifying(true)
    setError(null)
    try {
      // A just-changed max score saves on blur (handleMaxSave) — if that write is still in flight,
      // notifyScoresForPeriod's fresh read of period settings can land first and see the old max
      // (0/unset), which skips the item's candidate entirely rather than just showing a stale value.
      if (maxSaveInFlight.current) await maxSaveInFlight.current
      // A score edit's autosave is debounced (see blurScore/autoSaveTimer) — if the teacher clicks
      // Notify right after typing, the timer may not have fired yet, so grade_components in the DB
      // still holds the old value and the diff below would wrongly see "no changes." Flush it first.
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = null
        await doAutoSave()
      }
      const result = await notifyScoresForPeriod(classOfferingId, period, getCurrentUserId())
      setNotifyConfirm(false)
      if (result?.queued) {
        setNotifyNote('Queued — students will be notified once back online.')
      } else {
        const changed = result?.changedCount ?? 0
        const notified = result?.notifiedCount ?? 0
        if (changed === 0) {
          setNotifyNote('No score changes to notify.')
        } else if (notified === 0) {
          setNotifyNote('Scores recorded, but 0 students have a linked Mobile account yet.')
        } else if (notified < changed) {
          setNotifyNote(`Notified ${notified} of ${changed} items (others have no linked Mobile account yet).`)
        } else {
          setNotifyNote(`Notified students of ${notified} score item${notified === 1 ? '' : 's'}.`)
        }
      }
      setTimeout(() => setNotifyNote(''), 6000)
    } catch (e) {
      setError(`Notify failed: ${e.message}`)
    } finally {
      setNotifying(false)
    }
  }

  const isLab    = settings?.classType === 'lab'
  const isLocked = !!settings?.isLocked || readOnly

  const effectiveSettings = settings ? {
    ...settings,
    q1Max: localMaxes.q1, q2Max: localMaxes.q2, q3Max: localMaxes.q3,
    q4Max: localMaxes.q4, q5Max: localMaxes.q5,
    a1Max: localMaxes.a1, a2Max: localMaxes.a2, a3Max: localMaxes.a3,
    a4Max: localMaxes.a4, a5Max: localMaxes.a5,
    recitationMax: localMaxes.recitation || 100,
    labMax:        localMaxes.lab        || 30,
    examMax:       localMaxes.exam       || 100,
  } : null
  latestEffectiveSettings.current = effectiveSettings

  const qMaxes = QUIZ_KEYS.map((_, i) => Number(localMaxes[`q${i+1}`]) || 0)
  const aMaxes = ACT_KEYS.map((_, i)  => Number(localMaxes[`a${i+1}`]) || 0)

  // Grid: # | StudentNo | [Name] | Q1..Q5 | A1..A5 | Att | Rec | [Lab] | Exam | Grade
  //
  // In compact (narrow-window) mode every column stays a fixed pixel width — there's no room
  // to spare. Otherwise, only Full Name used to be flexible (1fr), so on a wide/full-screen
  // window ALL the extra space piled up in that one column while every score cell stayed
  // pinned at its tiny minimum — the exact "squeezed" look this fixes. Making every score
  // column minmax(min, 1fr) instead lets them share that leftover space too, so the whole
  // grading area gains breathing room on a wide screen instead of just the name column.
  //
  // Q1..Q5/A1..A5 are the one exception, in BOTH modes: always a plain fixed 48px, never
  // dependent on qMaxes[i]/aMaxes[i]. Those come from localMaxes, which updates on every
  // keystroke in the max-score row — so a width that depended on "is this slot configured yet"
  // would visibly jump the instant you typed a non-zero digit into a previously-empty slot, mid
  // keystroke. They only ever hold 1-3 digits or a dash either way, so there's nothing to gain
  // by varying their width, unlike Name/Att/Rec/Exam/Grade where extra room is actually useful.
  const fixedLeft  = compact
    ? '28px 1fr'
    : '28px 92px minmax(170px, 340px)'
  const quizCols   = QUIZ_KEYS.map(() => '48px').join(' ')
  const actCols    = ACT_KEYS.map(()  => '48px').join(' ')
  const rightCols  = compact
    ? (isLab ? '62px 62px 62px 62px 76px' : '62px 62px 62px 76px')
    : (isLab
        ? 'minmax(70px, 1fr) minmax(70px, 1fr) minmax(70px, 1fr) minmax(70px, 1fr) minmax(84px, 1.3fr)'
        : 'minmax(70px, 1fr) minmax(70px, 1fr) minmax(70px, 1fr) minmax(84px, 1.3fr)')
  const gridCols   = `${fixedLeft} ${quizCols} ${actCols} ${rightCols}`

  const classAvg = students.length > 0
    ? students.reduce((s, st) => s + (liveGrade(st, scoreMap, attPcts, effectiveSettings) ?? 0), 0) / students.length
    : null

  if (!classOfferingId) return null

  return (
    <div className={styles.encoder}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <div className={styles.searchWrap}>
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Search student…"
            value={searchQuery}
            onChange={e => { setSearchQuery(e.target.value); setSelectedIdx(null) }}
          />
          {searchQuery && (
            <button className={styles.searchClear} onClick={() => { setSearchQuery(''); setSelectedIdx(null) }}>×</button>
          )}
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.controlLabel}>Period</label>
          <div className={styles.periodToggle}>
            {[['midterm','Midterm'],['final','Final']].map(([p, label]) => (
              <button
                key={p}
                className={`${styles.periodBtn} ${period === p ? styles.periodBtnActive : ''}`}
                onClick={() => { setPeriod(p); setSaved(false) }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {settings ? (
          <span className={styles.settingsBadge}>
            {isLab ? 'Lab' : 'Non-Lab'} · Att {settings.weightAttendance}% · Qz {settings.weightQuizzes}% · Act {settings.weightActivities}% · Rec {settings.weightRecitation}%{isLab ? ` · Lab ${settings.weightLaboratory}%` : ''} · Exam {settings.weightMajorExam}%
          </span>
        ) : (
          <span className={styles.noSettingsBadge}>Configure Grading Settings first</span>
        )}

        {notifyNote && <span className={styles.notifyResultNote}>{notifyNote}</span>}

        {!readOnly && settings && !notifyConfirm && (
          <button
            className={styles.notifyBtn}
            onClick={() => setNotifyConfirm(true)}
            disabled={notifying || autoSaving}
            title={`Notify students of their ${period === 'midterm' ? 'Midterm' : 'Final Term'} scores`}
          >
            Notify Students
          </button>
        )}
        {!readOnly && settings && notifyConfirm && (
          <div className={styles.notifyConfirmGroup}>
            <span className={styles.notifyConfirmLabel}>
              Notify students of their {period === 'midterm' ? 'Midterm' : 'Final Term'} scores?
            </span>
            <button className={styles.notifyCancelBtn} onClick={() => setNotifyConfirm(false)} disabled={notifying}>
              Cancel
            </button>
            <button className={styles.notifyConfirmBtn} onClick={handleNotifyScores} disabled={notifying}>
              {notifying ? 'Notifying…' : 'Confirm'}
            </button>
          </div>
        )}

        {readOnly && <span className={styles.lockedBanner}>Archived class — read-only</span>}
        {!readOnly && isLocked && <span className={styles.lockedBanner}>Grades are locked — go to Settings to unlock</span>}
        {error && <span className={styles.errorChip}>{error}</span>}
      </div>

      {/* ── Grid ── */}
      <div
        ref={gridRef}
        className={styles.gridWrap}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => gridRef.current?.focus()}
      >
        {loading ? (
          <SkeletonRows count={6} />
        ) : students.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No students enrolled</span>
            <span className={styles.emptyMsg}>Import or add students in the Class Roster first.</span>
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No results</span>
            <span className={styles.emptyMsg}>No students match "{searchQuery}".</span>
          </div>
        ) : (
          <>
            {/* ── Header + Max Score row, pinned together while scrolling ── */}
            <div className={styles.stickyHeaderGroup}>
            {/* ── Header ── */}
            <div className={styles.tableHead} style={{ gridTemplateColumns: gridCols }}>
              <span className={styles.colIdx}>#</span>
              {!compact && <span>Student No.</span>}
              <span>Full Name</span>
              {QUIZ_KEYS.map((_, i) => (
                <span key={i} className={`${styles.centerHead} ${i === 0 ? styles.groupStart : ''}`}>
                  Q{i+1}
                  {qMaxes[i] > 0 && <small>/{qMaxes[i]}</small>}
                </span>
              ))}
              {ACT_KEYS.map((_, i) => (
                <span key={i} className={`${styles.centerHead} ${i === 0 ? styles.groupStart : ''}`}>
                  A{i+1}
                  {aMaxes[i] > 0 && <small>/{aMaxes[i]}</small>}
                </span>
              ))}
              <span className={`${styles.centerHead} ${styles.groupStart}`}>
                Att.<small>({settings?.weightAttendance ?? 0}%)</small>
              </span>
              <span className={styles.centerHead}>
                Rec.<small>/{localMaxes.recitation || 100}</small>
              </span>
              {isLab && (
                <span className={styles.centerHead}>
                  Lab<small>/{localMaxes.lab || 30}</small>
                </span>
              )}
              <span className={styles.centerHead}>
                Exam<small>/{localMaxes.exam || 100}</small>
              </span>
              <span className={`${styles.centerHead} ${styles.gradeHeadSticky}`}>Grade</span>
            </div>

            {/* ── Max Score Row ── */}
            <div className={styles.maxRow} style={{ gridTemplateColumns: gridCols }}>
              {/* Label spans # + Full Name [+ Student No.] columns */}
              <span className={styles.maxRowLabel} style={{ gridColumn: compact ? '1 / 3' : '1 / 4' }}>
                {maxSaved && <span className={styles.maxSavedChip}>✓ Saved</span>}
              </span>

              {QUIZ_KEYS.map((_, i) => (
                <div key={i} className={`${styles.maxCell} ${i === 0 ? styles.groupStartCell : ''}`}>
                  <input
                    type="number"
                    className={styles.maxCellInput}
                    min="0" step="1"
                    value={localMaxes[`q${i+1}`] || ''}
                    placeholder="—"
                    disabled={!settings}
                    readOnly={isLocked}
                    onChange={e => setLocalMaxes(prev => ({ ...prev, [`q${i+1}`]: e.target.value === '' ? 0 : Number(e.target.value) }))}
                    onBlur={handleMaxSave}
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); handleMaxSave() } }}
                  />
                </div>
              ))}

              {ACT_KEYS.map((_, i) => (
                <div key={i} className={`${styles.maxCell} ${i === 0 ? styles.groupStartCell : ''}`}>
                  <input
                    type="number"
                    className={styles.maxCellInput}
                    min="0" step="1"
                    value={localMaxes[`a${i+1}`] || ''}
                    placeholder="—"
                    disabled={!settings}
                    readOnly={isLocked}
                    onChange={e => setLocalMaxes(prev => ({ ...prev, [`a${i+1}`]: e.target.value === '' ? 0 : Number(e.target.value) }))}
                    onBlur={handleMaxSave}
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); handleMaxSave() } }}
                  />
                </div>
              ))}

              {/* Attendance — no max */}
              <div className={`${styles.maxCell} ${styles.groupStartCell}`} />

              {/* Recitation max */}
              <div className={styles.maxCell}>
                <input
                  type="number"
                  className={styles.maxCellInput}
                  min="1" step="1"
                  value={localMaxes.recitation || ''}
                  placeholder="100"
                  disabled={!settings}
                  readOnly={isLocked}
                  onChange={e => setLocalMaxes(prev => ({ ...prev, recitation: e.target.value === '' ? 0 : Number(e.target.value) }))}
                  onBlur={handleMaxSave}
                  onClick={e => e.stopPropagation()}
                  onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); handleMaxSave() } }}
                />
              </div>

              {/* Lab max (lab only) */}
              {isLab && (
                <div className={styles.maxCell}>
                  <input
                    type="number"
                    className={styles.maxCellInput}
                    min="1" step="1"
                    value={localMaxes.lab || ''}
                    placeholder="30"
                    disabled={!settings}
                    readOnly={isLocked}
                    onChange={e => setLocalMaxes(prev => ({ ...prev, lab: e.target.value === '' ? 0 : Number(e.target.value) }))}
                    onBlur={handleMaxSave}
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); handleMaxSave() } }}
                  />
                </div>
              )}

              {/* Exam max */}
              <div className={styles.maxCell}>
                <input
                  type="number"
                  className={styles.maxCellInput}
                  min="1" step="1"
                  value={localMaxes.exam || ''}
                  placeholder="100"
                  disabled={!settings}
                  readOnly={isLocked}
                  onChange={e => setLocalMaxes(prev => ({ ...prev, exam: e.target.value === '' ? 0 : Number(e.target.value) }))}
                  onBlur={handleMaxSave}
                  onClick={e => e.stopPropagation()}
                  onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); handleMaxSave() } }}
                />
              </div>

              {/* Grade column — blank */}
              <span className={styles.gradeMaxSticky} />
            </div>
            </div>

            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const sc  = scoreMap[s.studentId] ?? {}
              const att = attPcts[s.studentId]
              const grade = liveGrade(s, scoreMap, attPcts, effectiveSettings)
              const attWt = effectiveSettings ? computeWeighted(att ?? 0, effectiveSettings.weightAttendance) : null

              const itemInput = (field, max, isGroupStart = false) => {
                const raw = sc[field]
                return (
                  <div className={`${styles.scoreCell} ${isGroupStart ? styles.groupStartCell : ''}`}>
                    {max > 0 ? (
                      <input
                        type="number"
                        className={`${styles.scoreInput} ${isSelected ? styles.scoreInputSelected : ''} ${isLocked ? styles.scoreInputLocked : ''}`}
                        min="0" max={max} step="0.01"
                        value={raw !== null && raw !== undefined ? raw : ''}
                        placeholder="—"
                        readOnly={isLocked}
                        data-rowidx={i}
                        data-field={field}
                        onChange={isLocked ? undefined : e => updateScore(s.studentId, field, e.target.value)}
                        onBlur={isLocked ? undefined : e => blurScore(s.studentId, field, e.target.value, max)}
                        onClick={e => { e.stopPropagation(); setSelectedIdx(i) }}
                        onKeyDown={e => {
                          noArrows(e)
                          if (!isLocked && e.key === 'Enter') {
                            e.preventDefault()
                            const next = gridRef.current?.querySelector(`input[data-rowidx="${i+1}"][data-field="${field}"]`)
                            if (next) { next.focus(); setSelectedIdx(i + 1) }
                          }
                        }}
                      />
                    ) : (
                      <span className={styles.scoreNa}>—</span>
                    )}
                  </div>
                )
              }

              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                  style={{ gridTemplateColumns: gridCols }}
                  onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                >
                  <span className={styles.colIdx}>
                    <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>{i + 1}</span>
                  </span>
                  {!compact && <span className={styles.studentNo}>{s.studentNumber}</span>}
                  <span className={styles.studentName} title={compact ? s.studentNumber : undefined}>{fullName(s)}</span>

                  {QUIZ_KEYS.map((k, qi) => <Fragment key={k}>{itemInput(k, qMaxes[qi], qi === 0)}</Fragment>)}
                  {ACT_KEYS.map((k,  ai) => <Fragment key={k}>{itemInput(k, aMaxes[ai], ai === 0)}</Fragment>)}

                  {/* Attendance — read-only */}
                  <div className={`${styles.scoreCell} ${styles.groupStartCell}`}>
                    <span className={`${styles.attPill} ${att !== undefined && att <= 40 ? styles.attPillDanger : att !== undefined && att < 70 ? styles.attPillWarn : ''}`}>
                      {att !== undefined ? att.toFixed(1) : '—'}
                    </span>
                    {attWt !== null && <span className={styles.scoreWt}>{attWt.toFixed(1)}</span>}
                  </div>

                  {itemInput('recitation', localMaxes.recitation || 100)}
                  {isLab && itemInput('laboratory', localMaxes.lab || 30)}
                  {itemInput('majorExam', localMaxes.exam || 100)}

                  <div
                    className={`${styles.gradeCell} ${styles.gradeCellSticky}`}
                    style={grade !== null ? { background: gradeBg(grade).bg } : undefined}
                  >
                    {grade !== null ? (
                      <span className={styles.gradeValue} style={{ color: gradeColor(grade) }}>
                        {grade.toFixed(2)}
                      </span>
                    ) : (
                      <span className={styles.gradeNa}>—</span>
                    )}
                  </div>
                </div>
              )
            })}

            {/* ── Summary footer ── */}
            <div className={styles.summaryFooter}>
              <span className={styles.summaryItem}>
                <span className={styles.summaryLabel}>Class Average</span>
                {classAvg !== null && settings ? (
                  <span className={styles.summaryGrade} style={{ color: gradeColor(classAvg) }}>
                    {classAvg.toFixed(2)}
                  </span>
                ) : <span className={styles.summaryNa}>—</span>}
              </span>
              <span className={styles.summaryTotal}>
                {searchQuery ? `${filteredStudents.length} of ${students.length} students` : `${students.length} students`}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
