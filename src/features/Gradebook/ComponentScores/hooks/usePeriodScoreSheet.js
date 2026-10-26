import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchComponentScores,
  fetchAttendancePcts,
  saveComponentScores,
  notifyScoresForPeriod,
} from '../services/componentScoresService'
import { fetchPeriodSettings, savePeriodSettings } from '../../GradingSettings/services/gradingSettingsService'
import { computeComponentBreakdown, QUIZ_KEYS, ACT_KEYS } from '../../services/scoreBreakdownHelpers'
import { getAutoSaveDelay } from '@/services/autoSaveDelay'
import { getCurrentUserId } from '@/services/currentUser'

const ITEM_KEYS = [...QUIZ_KEYS, ...ACT_KEYS]

const EMPTY_MAXES = {
  ...Object.fromEntries(ITEM_KEYS.map(k => [k, 0])),
  recitation: 0, lab: 0, exam: 0,
}
const EMPTY_DATES = {
  ...Object.fromEntries(ITEM_KEYS.map(k => [k, ''])),
  lab: '', exam: '',
}

function emptyScoreRow() {
  return {
    ...Object.fromEntries(ITEM_KEYS.map(k => [k, null])),
    recitation: null, laboratory: null, majorExam: null, incentivePoints: 0,
  }
}

// One instance of this hook owns everything for a single period's (midterm OR final) slice of
// the Scores sheet: loading scores/attendance/maxes/dates, per-cell debounced autosave, the
// automatic post-save notify, and the max-score/date header row's own immediate save. It's the
// exact same logic ComponentScoresPage used to own for whichever period was currently selected —
// factored out so the full-screen sheet can run two independent, side-by-side instances (one per
// period) instead of one instance behind a switcher. Editing a Midterm cell only ever touches
// this hook's own `period`'s save/notify calls, never the other instance's.
export function usePeriodScoreSheet({ classOfferingId, period, students, settings, readOnly, onMaxesSaved, view, classLabel, notifyEligibilityInFlight }) {
  const [scoreMap, setScoreMap]     = useState({})
  const [attPcts, setAttPcts]       = useState({})
  const [localMaxes, setLocalMaxes] = useState(EMPTY_MAXES)
  // Mirrors localMaxes but only updates at the moments a max score is actually persisted (load,
  // and a successful saveHeaderSettings) — never on every keystroke. ComponentScoresPage derives
  // how many quiz/activity columns to show from THIS, not localMaxes: deriving it from the live,
  // still-typing value would insert/shift a blank column mid-keystroke (e.g. typing "15" briefly
  // reads as "1" > 0 after the first digit).
  const [committedMaxes, setCommittedMaxes] = useState(EMPTY_MAXES)
  const [dates, setDates]           = useState(EMPTY_DATES)
  // How many Quiz/Activity columns the teacher has explicitly opened via the "+" control, on
  // THIS machine — same idea, and same per-machine-only scope, as ATT_SLOTS in
  // useAttendanceSheet: a blank slot never shows just because the previous one got a max score,
  // only because "+" was clicked. committedMaxes (above) still acts as a floor in
  // ComponentScoresPage's visibleSlots() — real configured data is never hidden even if this
  // count hasn't caught up (e.g. a fresh machine opening a class that already has Q1-Q3 set).
  const [revealedCounts, setRevealedCounts] = useState({ quiz: 1, act: 1 })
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
  const notifyNoteTimer = useRef(null)

  // Shows the "Notified N students" chip after the automatic post-save notify below actually
  // sends something. Guarded with its own timer ref, unlike a bare setTimeout, because this can
  // fire again within the same few seconds (e.g. two quick edits each triggering their own
  // autosave+notify) — without the guard, the first note's clear could blank the second one early.
  const showNotifyResult = useCallback((message) => {
    if (notifyNoteTimer.current) clearTimeout(notifyNoteTimer.current)
    setNotifyNote(message)
    notifyNoteTimer.current = setTimeout(() => setNotifyNote(''), 4000)
  }, [])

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
          ...Object.fromEntries(ITEM_KEYS.map(k => [k, r[`${k}_score`]])),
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

  // Attendance is recorded on this same page's Attendance view (useAttendanceSheet), writing
  // straight to grade_attendance_entries — but ComponentScoresPage never unmounts when the
  // teacher flips between the Attendance and Scores views (toggleView just swaps local `view`
  // state), so the attPcts fetched on mount above goes stale the moment a meeting is saved. Only
  // leaving the "← Back" page round-trips through a remount, which is why that path "fixed" it.
  // Re-fetch just the attendance percentages (scores themselves are untouched by attendance
  // edits) the moment the teacher flips back to the Scores view.
  const prevView = useRef(view)
  useEffect(() => {
    if (prevView.current === 'attendance' && view === 'scores' && classOfferingId) {
      fetchAttendancePcts(classOfferingId, period)
        .then(({ pcts }) => setAttPcts(pcts))
        .catch(() => { /* keep showing whatever was last loaded */ })
    }
    prevView.current = view
  }, [view, classOfferingId, period])

  // Load this period's max scores + item dates
  useEffect(() => {
    if (!classOfferingId) return
    fetchPeriodSettings(classOfferingId, period)
      .then(data => {
        if (data) {
          const maxes = {
            ...Object.fromEntries(ITEM_KEYS.map(k => [k, data[`${k}_max`] ?? 0])),
            recitation: data.recitation_max ?? 0, lab: data.lab_max ?? 0, exam: data.exam_max ?? 0,
          }
          setLocalMaxes(maxes)
          setCommittedMaxes(maxes)
          setDates({
            ...Object.fromEntries(ITEM_KEYS.map(k => [k, data[`${k}_date`] ?? ''])),
            lab: data.lab_date ?? '', exam: data.exam_date ?? '',
          })
        } else {
          setLocalMaxes(EMPTY_MAXES)
          setCommittedMaxes(EMPTY_MAXES)
          setDates(EMPTY_DATES)
        }
      })
      .catch(() => { /* offline with no cache — keep current values */ })
  }, [classOfferingId, period])

  // Restores how many Quiz/Activity slots were left open on THIS machine for this class+period —
  // mirrors useAttendanceSheet's gradus_att_slots_* key exactly (same reasoning: purely how the
  // sheet is ruled locally, never synced, since it holds no grade data of its own).
  const revealedStorageKey = `gradus_quizact_slots_${classOfferingId}_${period}`
  useEffect(() => {
    if (!classOfferingId) return
    try {
      const saved = JSON.parse(localStorage.getItem(revealedStorageKey) ?? 'null')
      setRevealedCounts({ quiz: saved?.quiz ?? 1, act: saved?.act ?? 1 })
    } catch { setRevealedCounts({ quiz: 1, act: 1 }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classOfferingId, period])
  useEffect(() => {
    if (!classOfferingId) return
    try { localStorage.setItem(revealedStorageKey, JSON.stringify(revealedCounts)) } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealedCounts, classOfferingId, period])

  // Keep refs in sync with latest state for use inside setTimeout closures
  useEffect(() => { latestScoreMap.current = scoreMap }, [scoreMap])
  useEffect(() => { latestStudents.current = students }, [students])
  useEffect(() => { latestAttPcts.current = attPcts }, [attPcts])

  const effectiveSettings = settings ? {
    ...settings,
    ...Object.fromEntries(QUIZ_KEYS.map((k, i) => [`q${i + 1}Max`, localMaxes[k]])),
    ...Object.fromEntries(ACT_KEYS.map((k, i) => [`a${i + 1}Max`, localMaxes[k]])),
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
      ...Object.fromEntries(QUIZ_KEYS.map((k, i) => [`${k}_score`, b.qScores[i]])),
      ...Object.fromEntries(ACT_KEYS.map((k, i) => [`${k}_score`, b.aScores[i]])),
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

      // Automatic notify — fires after every save, same as the sheet has always done. The only
      // thing that changed is which students are eligible: computeNotificationCandidates
      // (componentScoresService.js) now skips anyone whose own notify_enabled is off, a flag the
      // teacher edits via the No. column's checkbox mode (ComponentScoresPage), default on.
      // Non-fatal: the score save itself already succeeded above.
      try {
        if (maxSaveInFlight.current) await maxSaveInFlight.current
        // Wait for any in-flight checkbox toggle(s) to actually land before reading eligibility —
        // without this, rechecking a student and immediately editing their grade could have this
        // notify fire before the recheck's own write commits, reading stale (still unchecked)
        // eligibility and wrongly skipping them.
        if (notifyEligibilityInFlight?.current?.length) await Promise.all(notifyEligibilityInFlight.current)
        const result = await notifyScoresForPeriod(classOfferingId, period, getCurrentUserId(), classLabel)
        if (!result?.queued && (result?.notifiedCount ?? 0) > 0) {
          showNotifyResult(`Notified ${result.notifiedCount} student${result.notifiedCount === 1 ? '' : 's'}.`)
        }
      } catch { /* non-fatal */ }
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setAutoSaving(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classOfferingId, period, classLabel])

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

  // On-demand version of the same flush, callable from ComponentScoresPage before it changes a
  // student's notify eligibility. An edit made while a student was unchecked is debounced — if
  // the teacher re-checks them before that ~600ms timer fires, the save (which runs AFTER the
  // recheck) would otherwise read the NEW eligibility instead of what it was at the moment of the
  // edit, auto-notifying something that was made while they were supposed to be silenced. Forcing
  // the save to happen now, under whatever eligibility is still current, closes that window.
  // No-op (resolves immediately) when nothing is pending.
  async function flushPendingSave() {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current)
      autoSaveTimer.current = null
      await doAutoSave()
    }
  }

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
  // `datesOverride`/`maxesOverride` exist for callers that set a date/max and save it in the same
  // handler: setDates/setLocalMaxes haven't committed yet at that point, so `dates`/`localMaxes`
  // here would still be the previous render's value and the write would persist the value the
  // teacher just replaced. Callers with nothing to override pass nothing — but never wire this
  // straight to onBlur, or the SyntheticEvent lands here.
  async function saveHeaderSettings(datesOverride, maxesOverride) {
    if (maxSaving || !classOfferingId || readOnly || settings?.isLocked) return
    setMaxSaving(true)
    const task = (async () => {
      try {
        const maxesToSave = maxesOverride ?? localMaxes
        await savePeriodSettings(classOfferingId, period, maxesToSave, datesOverride ?? dates)
        setCommittedMaxes(maxesToSave)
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
    localMaxes, setLocalMaxes, committedMaxes,
    revealedCounts, setRevealedCounts,
    dates, setDates,
    autoSaving, saved, maxSaving, maxSaved, notifyNote, showNotifyResult, error, setError,
    effectiveSettings,
    updateScore, blurScore, saveHeaderSettings, flushPendingSave,
  }
}
