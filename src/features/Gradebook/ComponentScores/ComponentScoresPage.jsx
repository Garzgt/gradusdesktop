import { useState, useEffect, useRef, useCallback } from 'react'
import { computeItemEquiv, transmuteWithMax, computeWeighted } from '../utils/gradeCompute'
import {
  fetchActiveStudents,
  fetchComponentScores,
  fetchAttendancePcts,
  saveComponentScores,
} from './services/componentScoresService'
import styles from './ComponentScoresPage.module.css'

const QUIZ_KEYS = ['q1','q2','q3','q4','q5']
const ACT_KEYS  = ['a1','a2','a3','a4','a5']

function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function gradeColor(g) {
  if (g >= 85) return '#15803d'
  if (g >= 74) return '#d97706'
  return '#b91c1c'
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
  const sc  = scoreMap[s.studentId] ?? {}
  const att = attPcts[s.studentId] ?? 0

  const qMaxes  = getQMaxes(settings)
  const aMaxes  = getAMaxes(settings)
  const qScores = QUIZ_KEYS.map(k => Number(sc[k]) || 0)
  const aScores = ACT_KEYS.map(k  => Number(sc[k]) || 0)

  const qEquiv = computeItemEquiv(qScores, qMaxes)
  const aEquiv = computeItemEquiv(aScores, aMaxes)
  const lEquiv = settings.classType === 'lab'
    ? transmuteWithMax(sc.laboratory, settings.labMax)
    : null
  const eEquiv = transmuteWithMax(sc.majorExam, settings.examMax)

  let total = computeWeighted(att, settings.weightAttendance)
  if (qEquiv !== null) total += computeWeighted(qEquiv, settings.weightQuizzes)
  if (aEquiv !== null) total += computeWeighted(aEquiv, settings.weightActivities)
  total += computeWeighted(Number(sc.recitation) || 0, settings.weightRecitation)
  if (settings.classType === 'lab' && lEquiv !== null) total += computeWeighted(lEquiv, settings.weightLaboratory)
  if (eEquiv !== null) total += computeWeighted(eEquiv, settings.weightMajorExam)
  return total
}

function buildSaveRow(s, scoreMap, attPcts, settings, classOfferingId, period) {
  const sc  = scoreMap[s.studentId] ?? {}
  const att = attPcts[s.studentId] ?? 0

  const qMaxes  = getQMaxes(settings)
  const aMaxes  = getAMaxes(settings)

  // Clamp each score to its respective max; if max=0 store null
  const qScores = QUIZ_KEYS.map((k, i) => qMaxes[i] > 0 ? clampTo(sc[k], qMaxes[i]) : null)
  const aScores = ACT_KEYS.map((k,  i) => aMaxes[i] > 0 ? clampTo(sc[k], aMaxes[i]) : null)

  const qEquiv = computeItemEquiv(qScores.map(v => v ?? 0), qMaxes)
  const aEquiv = computeItemEquiv(aScores.map(v => v ?? 0), aMaxes)

  const qTotalMax   = qMaxes.reduce((s, m) => s + m, 0)
  const qTotalScore = qScores.reduce((s, v) => s + (v ?? 0), 0)
  const qRawPct     = qTotalMax > 0 ? (qTotalScore / qTotalMax) * 100 : null

  const aTotalMax   = aMaxes.reduce((s, m) => s + m, 0)
  const aTotalScore = aScores.reduce((s, v) => s + (v ?? 0), 0)
  const aRawPct     = aTotalMax > 0 ? (aTotalScore / aTotalMax) * 100 : null

  const rRaw = clampTo(sc.recitation, settings.recitationMax ?? 100)
  const lRaw = settings.classType === 'lab' ? clampTo(sc.laboratory, settings.labMax ?? 30) : null
  const eRaw = clampTo(sc.majorExam, settings.examMax ?? 100)

  const lEquiv = settings.classType === 'lab' ? transmuteWithMax(lRaw, settings.labMax ?? 30) : null
  const eEquiv = transmuteWithMax(eRaw, settings.examMax ?? 100)

  const attWt = computeWeighted(att, settings.weightAttendance)
  const qWt   = qEquiv !== null ? computeWeighted(qEquiv, settings.weightQuizzes)   : 0
  const aWt   = aEquiv !== null ? computeWeighted(aEquiv, settings.weightActivities) : 0
  const rWt   = computeWeighted(rRaw ?? 0, settings.weightRecitation)
  const lWt   = lEquiv !== null ? computeWeighted(lEquiv, settings.weightLaboratory) : 0
  const eWt   = eEquiv !== null ? computeWeighted(eEquiv, settings.weightMajorExam)  : 0

  let termGrade = attWt + qWt + aWt + rWt + eWt
  if (settings.classType === 'lab') termGrade += lWt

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
    term_grade_label:      att <= 40 ? 'FA' : 'NORMAL',
    status: 'draft',
  }
}

export default function ComponentScoresPage({ classOfferingId, settings }) {
  const [period, setPeriod]       = useState('midterm')
  const [students, setStudents]   = useState([])
  const [scoreMap, setScoreMap]   = useState({})
  const [attPcts, setAttPcts]     = useState({})
  const [loading, setLoading]     = useState(false)
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState(false)
  const [error, setError]         = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')

  const gridRef    = useRef(null)
  const rowRefs    = useRef([])
  const filteredRef = useRef([])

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
    Promise.all([
      fetchAttendancePcts(classOfferingId, period),
      fetchComponentScores(classOfferingId, period),
    ])
      .then(([{ pcts }, rows]) => {
        if (cancelled) return
        setAttPcts(pcts)
        const map = {}
        students.forEach(s => {
          map[s.studentId] = { q1:null,q2:null,q3:null,q4:null,q5:null, a1:null,a2:null,a3:null,a4:null,a5:null, recitation:null, laboratory:null, majorExam:null }
        })
        rows.forEach(r => {
          map[r.student_id] = {
            q1: r.q1_score, q2: r.q2_score, q3: r.q3_score, q4: r.q4_score, q5: r.q5_score,
            a1: r.a1_score, a2: r.a2_score, a3: r.a3_score, a4: r.a4_score, a5: r.a5_score,
            recitation: r.recitation_raw,
            laboratory: r.laboratory_raw,
            majorExam:  r.major_exam_raw,
          }
        })
        setScoreMap(map)
        setSaved(false)
        setSelectedIdx(null)
      })
      .catch(() => { if (!cancelled) setError('Failed to load scores.') })
    return () => { cancelled = true }
  }, [classOfferingId, period, students])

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
    if (raw === '' || raw === null) return
    const clamped = Math.min(Number(max) || 100, Math.max(0, parseFloat(raw) || 0))
    setScoreMap(prev => ({ ...prev, [studentId]: { ...(prev[studentId] ?? {}), [field]: clamped } }))
  }

  async function handleSave() {
    if (saving || students.length === 0 || !settings) return
    setSaving(true)
    setError(null)
    try {
      const rows = students.map(s => buildSaveRow(s, scoreMap, attPcts, settings, classOfferingId, period))
      await saveComponentScores(classOfferingId, period, rows)
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (e) {
      setError(`Save failed: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }

  const isLab    = settings?.classType === 'lab'
  const qMaxes   = getQMaxes(settings)
  const aMaxes   = getAMaxes(settings)

  // Grid: # | StudentNo | Name | Q1..Q5 | A1..A5 | Att | Rec | [Lab] | Exam | Grade
  const fixedLeft  = '28px 88px 1fr'
  const quizCols   = QUIZ_KEYS.map(() => '54px').join(' ')
  const actCols    = ACT_KEYS.map(() =>  '54px').join(' ')
  const rightCols  = isLab ? '70px 70px 70px 70px 80px' : '70px 70px 70px 80px'
  const gridCols   = `${fixedLeft} ${quizCols} ${actCols} ${rightCols}`

  const classAvg = students.length > 0
    ? students.reduce((s, st) => s + (liveGrade(st, scoreMap, attPcts, settings) ?? 0), 0) / students.length
    : null

  if (!classOfferingId) return null

  return (
    <div className={styles.encoder}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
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

        <span className={styles.controlSpacer} />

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

        {error && <span className={styles.errorChip}>{error}</span>}
        {saved && <span className={styles.savedChip}>Saved</span>}

        <button
          className={styles.saveBtn}
          onClick={handleSave}
          disabled={saving || loading || students.length === 0 || !settings}
        >
          {saving ? 'Saving…' : 'Save All'}
        </button>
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
            {/* ── Header ── */}
            <div className={styles.tableHead} style={{ gridTemplateColumns: gridCols }}>
              <span className={styles.colIdx}>#</span>
              <span>Student No.</span>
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
                Rec.<small>/{settings?.recitationMax ?? 100}</small>
              </span>
              {isLab && (
                <span className={styles.centerHead}>
                  Lab<small>/{settings?.labMax ?? 30}</small>
                </span>
              )}
              <span className={styles.centerHead}>
                Exam<small>/{settings?.examMax ?? 100}</small>
              </span>
              <span className={styles.rightHead}>Grade</span>
            </div>

            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const sc  = scoreMap[s.studentId] ?? {}
              const att = attPcts[s.studentId]
              const grade = liveGrade(s, scoreMap, attPcts, settings)
              const attWt = settings ? computeWeighted(att ?? 0, settings.weightAttendance) : null

              const itemInput = (field, max, isGroupStart = false) => {
                const raw = sc[field]
                return (
                  <div className={`${styles.scoreCell} ${isGroupStart ? styles.groupStartCell : ''}`}>
                    {max > 0 ? (
                      <input
                        type="number"
                        className={`${styles.scoreInput} ${isSelected ? styles.scoreInputSelected : ''}`}
                        min="0" max={max} step="0.01"
                        value={raw !== null && raw !== undefined ? raw : ''}
                        placeholder="—"
                        onChange={e => updateScore(s.studentId, field, e.target.value)}
                        onBlur={e  => blurScore(s.studentId, field, e.target.value, max)}
                        onClick={e => e.stopPropagation()}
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
                  <span className={styles.studentNo}>{s.studentNumber}</span>
                  <span className={styles.studentName}>{fullName(s)}</span>

                  {QUIZ_KEYS.map((k, qi) => itemInput(k, qMaxes[qi], qi === 0))}
                  {ACT_KEYS.map((k,  ai) => itemInput(k, aMaxes[ai], ai === 0))}

                  {/* Attendance — read-only */}
                  <div className={`${styles.scoreCell} ${styles.groupStartCell}`}>
                    <span className={`${styles.attPill} ${att !== undefined && att <= 40 ? styles.attPillDanger : att !== undefined && att < 70 ? styles.attPillWarn : ''}`}>
                      {att !== undefined ? att.toFixed(1) : '—'}
                    </span>
                    {attWt !== null && <span className={styles.scoreWt}>{attWt.toFixed(1)}</span>}
                  </div>

                  {itemInput('recitation', settings?.recitationMax ?? 100)}
                  {isLab && itemInput('laboratory', settings?.labMax ?? 30)}
                  {itemInput('majorExam', settings?.examMax ?? 100)}

                  <div className={styles.gradeCell}>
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
