import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchComponentScores,
  fetchAttendancePcts,
  saveComponentScores,
  notifyScoresForPeriod,
} from '../services/componentScoresService'
import { fetchPeriodSettings, savePeriodSettings } from '../../GradingSettings/services/gradingSettingsService'
import { computeComponentBreakdown } from '../../services/scoreBreakdownHelpers'
import { getAutoSaveDelay } from '@/services/autoSaveDelay'
import { getCurrentUserId } from '@/services/currentUser'

const EMPTY_MAXES = { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0, a1: 0, a2: 0, a3: 0, a4: 0, a5: 0, recitation: 0, lab: 0, exam: 0 }
const EMPTY_DATES = { q1: '', q2: '', q3: '', q4: '', q5: '', a1: '', a2: '', a3: '', a4: '', a5: '', lab: '', exam: '' }

function emptyScoreRow() {
  return { q1: null, q2: null, q3: null, q4: null, q5: null, a1: null, a2: null, a3: null, a4: null, a5: null, recitation: null, laboratory: null, majorExam: null, incentivePoints: 0 }
}

// One instance of this hook owns everything for a single period's (midterm OR final) slice of
// the Scores sheet: loading scores/attendance/maxes/dates, per-cell debounced autosave, the
// automatic post-save notify, and the max-score/date header row's own immediate save. It's the
// exact same logic ComponentScoresPage used to own for whichever period was currently selected —
// factored out so the full-screen sheet can run two independent, side-by-side instances (one per
// period) instead of one instance behind a switcher. Editing a Midterm cell only ever touches
// this hook's own `period`'s save/notify calls, never the other instance's.
export function usePeriodScoreSheet({ classOfferingId, period, students, settings, readOnly, onMaxesSaved }) {
  const [scoreMap, setScoreMap]     = useState({})
  const [attPcts, setAttPcts]       = useState({})
  const [localMaxes, setLocalMaxes] = useState(EMPTY_MAXES)
  const [dates, setDates]           = useState(EMPTY_DATES)
  const [autoSaving, setAutoSaving] = useState(false)
  const [saved, setSaved]           = useState(false)
  const [maxSaving, setMaxSaving]   = useState(false)
  const [maxSaved, setMaxSaved]     = useState(false)
  const [notifyNote, setNotifyNote] = useState('')
  const [error, setError]           = useState(null)

  const autoSaveTimer   = useRef(null)
  const maxSaveInFlight = useRef(null)
  const latestScoreMap  = useRef({})
  const latestStudents  = useRef([])
  const latestAttPcts   = useRef({})
  const latestSettings  = useRef(null)

  // Load this period's saved scores + attendance whenever the roster or class changes
  useEffect(() => {
    if (!classOfferingId || students.length === 0) { setScoreMap({}); return }
    let cancelled = false
    Promise.allSettled([
      fetchAttendancePcts(classOfferingId, period),
      fetchComponentScores(classOfferingId, period),
    ]).then(([attResult, scoresResult]) => {
      if (cancelled) return
      const { pcts } = attResult.status === 'fulfilled' ? attResult.value : { pcts: {} }
      const rows     = scoresResult.status === 'fulfilled' ? scoresResult.value : []
      setAttPcts(pcts)
      const map = {}
      students.forEach(s => { map[s.studentId] = emptyScoreRow() })
      rows.forEach(r => {
        map[r.student_id] = {
          q1: r.q1_score, q2: r.q2_score, q3: r.q3_score, q4: r.q4_score, q5: r.q5_score,
          a1: r.a1_score, a2: r.a2_score, a3: r.a3_score, a4: r.a4_score, a5: r.a5_score,
          recitation: r.recitation_raw,
          laboratory: r.laboratory_raw,
          majorExam:  r.major_exam_raw,
          // Not editable on this page (set via SOG) — carried through so re-saving scores here
          // doesn't wipe it back to 0 via the delete-then-insert in saveComponentScores.
          incentivePoints: Number(r.incentive_points) || 0,
        }
      })
      setScoreMap(map)
      setSaved(false)
      setError(null)
    })
    return () => { cancelled = true }
  }, [classOfferingId, period, students])

  // Load this period's max scores + item dates
  useEffect(() => {
    if (!classOfferingId) return
    fetchPeriodSettings(classOfferingId, period)
      .then(data => {
        if (data) {
          setLocalMaxes({
            q1: data.q1_max ?? 0, q2: data.q2_max ?? 0, q3: data.q3_max ?? 0, q4: data.q4_max ?? 0, q5: data.q5_max ?? 0,
            a1: data.a1_max ?? 0, a2: data.a2_max ?? 0, a3: data.a3_max ?? 0, a4: data.a4_max ?? 0, a5: data.a5_max ?? 0,
            recitation: data.recitation_max ?? 0, lab: data.lab_max ?? 0, exam: data.exam_max ?? 0,
          })
          setDates({
            q1: data.q1_date ?? '', q2: data.q2_date ?? '', q3: data.q3_date ?? '', q4: data.q4_date ?? '', q5: data.q5_date ?? '',
            a1: data.a1_date ?? '', a2: data.a2_date ?? '', a3: data.a3_date ?? '', a4: data.a4_date ?? '', a5: data.a5_date ?? '',
            lab: data.lab_date ?? '', exam: data.exam_date ?? '',
          })
        } else {
          setLocalMaxes(EMPTY_MAXES)
          setDates(EMPTY_DATES)
        }
      })
      .catch(() => { /* offline with no cache — keep current values */ })
  }, [classOfferingId, period])

  // Keep refs in sync with latest state for use inside setTimeout closures
  useEffect(() => { latestScoreMap.current = scoreMap }, [scoreMap])
  useEffect(() => { latestStudents.current = students }, [students])
  useEffect(() => { latestAttPcts.current = attPcts }, [attPcts])

  const effectiveSettings = settings ? {
    ...settings,
    q1Max: localMaxes.q1, q2Max: localMaxes.q2, q3Max: localMaxes.q3,
    q4Max: localMaxes.q4, q5Max: localMaxes.q5,
    a1Max: localMaxes.a1, a2Max: localMaxes.a2, a3Max: localMaxes.a3,
    a4Max: localMaxes.a4, a5Max: localMaxes.a5,
    // No assumed default — 0 means "not configured," matching every quiz/activity slot.
    recitationMax: localMaxes.recitation,
    labMax:        localMaxes.lab,
    examMax:       localMaxes.exam,
  } : null
  latestSettings.current = effectiveSettings

  function buildSaveRow(s) {
    const sc  = latestScoreMap.current[s.studentId] ?? {}
    const att = latestAttPcts.current[s.studentId] ?? 0
    const eff = latestSettings.current
    const b   = computeComponentBreakdown(sc, att, eff)
    return {
      class_offering_id: classOfferingId,
      student_id:        s.studentId,
      period,
      q1_score: b.qScores[0], q2_score: b.qScores[1], q3_score: b.qScores[2],
      q4_score: b.qScores[3], q5_score: b.qScores[4],
      a1_score: b.aScores[0], a2_score: b.aScores[1], a3_score: b.aScores[2],
      a4_score: b.aScores[3], a5_score: b.aScores[4],
      quizzes_raw:           b.qRawPct,
      quizzes_transmuted:    b.qEquiv,
      quizzes_weighted:      b.qWt,
      activities_raw:        b.aRawPct,
      activities_transmuted: b.aEquiv,
      activities_weighted:   b.aWt,
      attendance_raw:        b.att,
      attendance_computed:   b.att,
      attendance_weighted:   b.attWt,
      recitation_raw:        b.rRaw,
      recitation_transmuted: null,
      recitation_weighted:   b.rWt,
      laboratory_raw:        b.lRaw,
      laboratory_transmuted: b.lEquiv,
      laboratory_weighted:   b.lWt,
      major_exam_raw:        b.eRaw,
      major_exam_transmuted: b.eEquiv,
      major_exam_weighted:   b.eWt,
      term_grade_numeric:    b.termGrade,
      term_grade_label:      b.att <= 40 ? (period === 'midterm' ? 'DRP' : 'FA') : 'NORMAL',
      status: 'draft',
      incentive_points: sc.incentivePoints ?? 0,
    }
  }

  const doAutoSave = useCallback(async () => {
    const sts = latestStudents.current
    const eff = latestSettings.current
    if (sts.length === 0 || !eff || !classOfferingId) return
    setAutoSaving(true)
    setError(null)
    try {
      const rows = sts.map(s => buildSaveRow(s))
      await saveComponentScores(classOfferingId, period, rows)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)

      // Automatic notify — same diff-and-notify pipeline as before, which already only notifies
      // students whose scores genuinely changed and skips blank/unentered values. Non-fatal: the
      // score save itself already succeeded above.
      try {
        if (maxSaveInFlight.current) await maxSaveInFlight.current
        const result = await notifyScoresForPeriod(classOfferingId, period, getCurrentUserId())
        if (!result?.queued && (result?.notifiedCount ?? 0) > 0) {
          setNotifyNote(`Notified ${result.notifiedCount} student${result.notifiedCount === 1 ? '' : 's'}.`)
          setTimeout(() => setNotifyNote(''), 4000)
        }
      } catch { /* non-fatal */ }
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setAutoSaving(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classOfferingId, period])

  // Flush (not just cancel) any pending debounced save when this hook's period/class stops being
  // tracked (component unmount) — same fix as before, just now scoped per period instance.
  useEffect(() => {
    return () => {
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = null
        doAutoSave()
      }
    }
  }, [doAutoSave])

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

  // Saves both the max-score row AND the item-date row in one write (same grade_period_settings
  // row) — tracked in a ref (not just `maxSaving` state) so doAutoSave's notify step can await
  // this exact in-flight write, same reasoning as the original handleMaxSave.
  // `datesOverride` exists for callers that set a date and save it in the same handler: setDates
  // hasn't committed yet at that point, so `dates` here is still the previous render's value and
  // the write would persist the date the teacher just replaced. Callers with nothing to override
  // pass nothing — but never wire this straight to onBlur, or the SyntheticEvent lands here.
  async function saveHeaderSettings(datesOverride) {
    if (maxSaving || !classOfferingId || readOnly || settings?.isLocked) return
    setMaxSaving(true)
    const task = (async () => {
      try {
        await savePeriodSettings(classOfferingId, period, localMaxes, datesOverride ?? dates)
        setMaxSaved(true)
        setTimeout(() => setMaxSaved(false), 2000)
        onMaxesSaved?.()
      } catch (e) {
        setError(`Save failed: ${e.message}`)
      } finally {
        setMaxSaving(false)
        maxSaveInFlight.current = null
      }
    })()
    maxSaveInFlight.current = task
    await task
  }

  return {
    period,
    scoreMap, attPcts,
    localMaxes, setLocalMaxes,
    dates, setDates,
    autoSaving, saved, maxSaving, maxSaved, notifyNote, error,
    effectiveSettings,
    updateScore, blurScore, saveHeaderSettings,
  }
}
