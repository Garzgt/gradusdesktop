import { useState, useEffect, useRef, useCallback } from 'react'
import { lookupEquivalent, roundTo4 } from '../utils/gradeCompute'
import { fetchActiveStudents, fetchFinalGradeData, saveGradeIncentive } from './services/finalGradeViewService'
import { exportGradesheet } from './services/exportService'
import styles from './FinalGradeViewPage.module.css'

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
  if (g >= 85) return '#dcfce7'
  if (g >= 74) return '#fef3c7'
  return '#fee2e2'
}

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

// Once a student's grade is posted, `grades` is the authoritative record — prefer it whenever
// it exists so this tab agrees with what was posted. Before posting, fall back to a live
// preview that includes all three incentive slots: midterm/final (entered in SOG, stored per-
// period on grade_components) and gradeIncentive (entered right on this page, stored as a
// draft grades row via saveGradeIncentive — see the "Grade Incentive" column below).
//
// midGrade/finGrade returned here already have their period's incentive folded in (matching
// what SOG's own "Grade" column shows, and what GradePostingPage.jsx now also computes/stores)
// — the raw, pre-incentive term_grade_numeric is never displayed on its own.
function computeStudentFinalGrade(midRow, finRow, postedRow, draftGradeIncentive = 0) {
  const midRaw = midRow?.term_grade_numeric !== null && midRow?.term_grade_numeric !== undefined
    ? Number(midRow.term_grade_numeric)
    : null
  const finRaw = finRow?.term_grade_numeric !== null && finRow?.term_grade_numeric !== undefined
    ? Number(finRow.term_grade_numeric)
    : null

  if (postedRow) {
    return {
      midGrade:    postedRow.midterm_points    != null ? Number(postedRow.midterm_points)    : midRaw,
      finGrade:    postedRow.final_term_points != null ? Number(postedRow.final_term_points) : finRaw,
      finalPoints: postedRow.final_points      != null ? Number(postedRow.final_points)      : null,
      equivalent:  postedRow.equivalent_grade  != null ? Number(postedRow.equivalent_grade)  : null,
      remarks:     postedRow.remarks === 'DROPPED' ? 'DROPPED' : postedRow.remarks ?? 'INC',
      gradeIncentive: Number(postedRow.incentive_points) || 0,
    }
  }

  const isDropped = midRow?.term_grade_label === 'FA' || midRow?.term_grade_label === 'DRP'
    || finRow?.term_grade_label === 'FA' || finRow?.term_grade_label === 'DRP'

  if (isDropped) {
    return { midGrade: midRaw, finGrade: finRaw, finalPoints: null, equivalent: null, remarks: 'DROPPED', gradeIncentive: 0 }
  }

  if (midRaw === null || finRaw === null) {
    return { midGrade: midRaw, finGrade: finRaw, finalPoints: null, equivalent: null, remarks: 'INC', gradeIncentive: 0 }
  }

  const midIncentive = Number(midRow?.incentive_points) || 0
  const finIncentive = Number(finRow?.incentive_points) || 0
  const gradeIncentive = Number(draftGradeIncentive) || 0
  const midGrade = midRaw + midIncentive
  const finGrade = finRaw + finIncentive
  const rawFinalPoints = midGrade * 0.5 + finGrade * 0.5 + gradeIncentive
  const equivalent  = lookupEquivalent(Math.round(rawFinalPoints))
  const finalPoints = roundTo4(rawFinalPoints)
  const remarks     = equivalent >= 5.00 ? 'FAILED' : 'PASSED'

  return { midGrade, finGrade, finalPoints, equivalent, remarks, gradeIncentive }
}

function RemarksBadge({ remarks }) {
  if (remarks === 'PASSED')  return <span className={styles.remarksPassed}>PASSED</span>
  if (remarks === 'FAILED')  return <span className={styles.remarksFailed}>FAILED</span>
  if (remarks === 'DROPPED') return <span className={styles.remarksDrp}>DRP</span>
  return <span className={styles.remarksInc}>INC</span>
}

// Full Name used to be the only flexible column (1fr) — on a wide window every byte of extra
// space piled up there while every score column stayed pinned at its tiny fixed width, making
// the whole grading area look squeezed even on a huge screen. Capping Name and making the
// score columns minmax(min, 1fr) instead lets them share that leftover space too.
const GRID_COLS = '32px 108px minmax(170px, 340px) minmax(70px, 1fr) minmax(70px, 1fr) minmax(62px, 1fr) minmax(80px, 1.1fr) minmax(60px, 0.9fr) minmax(74px, 1fr)'

export default function FinalGradeViewPage({ classOfferingId, readOnly = false }) {
  const [students, setStudents]       = useState([])
  const [midMap, setMidMap]           = useState({})
  const [finMap, setFinMap]           = useState({})
  const [postedMap, setPostedMap]     = useState({})
  const [gradeIncentiveMap, setGradeIncentiveMap] = useState({}) // studentId -> number (pre-posting draft)
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState(null)
  const [saveError, setSaveError]     = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [exporting, setExporting]     = useState(false)

  const gridRef     = useRef(null)
  const rowRefs     = useRef([])
  const filteredRef = useRef([])

  useEffect(() => {
    if (!classOfferingId) {
      setStudents([]); setMidMap({}); setFinMap({}); setPostedMap({}); setGradeIncentiveMap({})
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    setSaveError(null)
    Promise.allSettled([
      fetchActiveStudents(classOfferingId),
      fetchFinalGradeData(classOfferingId),
    ])
      .then(([studsResult, gradeResult]) => {
        if (cancelled) return
        const studs = studsResult.status === 'fulfilled' ? studsResult.value : []
        const { midterm = [], final: fin = [], posted = [], draftIncentives = {} } = gradeResult.status === 'fulfilled' ? gradeResult.value : {}
        setStudents(studs)
        const mm = {}
        midterm.forEach(r => { mm[r.student_id] = r })
        const fm = {}
        fin.forEach(r => { fm[r.student_id] = r })
        const pm = {}
        posted.forEach(r => { pm[r.student_id] = r })
        setMidMap(mm)
        setFinMap(fm)
        setPostedMap(pm)
        setGradeIncentiveMap(draftIncentives)
        setSelectedIdx(null)
        setError(null)
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  async function handleIncentiveChange(studentId, raw) {
    if (readOnly) return
    const val = raw === '' ? 0 : Number(raw) || 0
    setGradeIncentiveMap(prev => ({ ...prev, [studentId]: val }))
    try {
      await saveGradeIncentive(classOfferingId, studentId, val)
    } catch (e) {
      setSaveError(`Failed to save incentive: ${e.message}`)
    }
  }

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

  const allGrades = students.map(s => computeStudentFinalGrade(midMap[s.studentId], finMap[s.studentId], postedMap[s.studentId], gradeIncentiveMap[s.studentId] ?? 0))
  const counts = allGrades.reduce((acc, g) => {
    acc[g.remarks] = (acc[g.remarks] ?? 0) + 1
    return acc
  }, {})

  if (!classOfferingId) return null

  return (
    <div className={styles.viewer}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Final Grade</span>
        <span className={styles.controlSpacer} />
        <button
          className={styles.exportBtn}
          disabled={exporting || loading || students.length === 0}
          onClick={async () => {
            setExporting(true)
            try { await exportGradesheet(classOfferingId, 'final') }
            catch (e) { setSaveError(`Export failed: ${e.message}`) }
            finally { setExporting(false) }
          }}
        >
          {exporting ? 'Exporting…' : 'Export Excel'}
        </button>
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
      </div>

      {/* ── Save error banner ── */}
      {saveError && (
        <div className={styles.errorBanner}>
          {saveError}
          <button className={styles.errorClose} onClick={() => setSaveError(null)}>×</button>
        </div>
      )}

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
        ) : error ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>Failed to load</span>
            <span className={styles.emptyMsg}>{error}</span>
          </div>
        ) : students.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No students enrolled</span>
            <span className={styles.emptyMsg}>Import or add students in the Class Roster first.</span>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className={styles.tableHead} style={{ gridTemplateColumns: GRID_COLS }}>
              <span>#</span>
              <span>Student No.</span>
              <span>Full Name</span>
              <span className={styles.centerHead}>Midterm<br />Grade</span>
              <span className={styles.centerHead}>Final Term<br />Grade</span>
              <span className={styles.centerHead}>Grade<br />Incentive</span>
              <span className={styles.centerHead}>Final<br />Points</span>
              <span className={styles.centerHead}>Equiv.</span>
              <span className={styles.centerHead}>Remarks</span>
            </div>

            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const isPosted = !!postedMap[s.studentId]
              const gradeIncentive = gradeIncentiveMap[s.studentId] ?? 0
              const g = computeStudentFinalGrade(midMap[s.studentId], finMap[s.studentId], postedMap[s.studentId], gradeIncentive)
              const incentiveEditable = !isPosted && !readOnly && g.remarks !== 'DROPPED' && g.remarks !== 'INC'

              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                  style={{ gridTemplateColumns: GRID_COLS }}
                  onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                >
                  <span className={styles.colIdx}>
                    <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>{i + 1}</span>
                  </span>
                  <span className={styles.studentNo}>{s.studentNumber}</span>
                  <span className={styles.studentName}>{fullName(s)}</span>

                  <div className={styles.gradeCell} style={g.midGrade !== null ? { background: gradeBg(g.midGrade) } : undefined}>
                    {g.midGrade !== null
                      ? <span className={styles.gradeValue} style={{ color: gradeColor(g.midGrade) }}>{g.midGrade.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.gradeCell} style={g.finGrade !== null ? { background: gradeBg(g.finGrade) } : undefined}>
                    {g.finGrade !== null
                      ? <span className={styles.gradeValue} style={{ color: gradeColor(g.finGrade) }}>{g.finGrade.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.incentiveCell}>
                    {incentiveEditable ? (
                      <input
                        type="number"
                        className={styles.incentiveInput}
                        step="0.01"
                        value={gradeIncentive || ''}
                        placeholder="0"
                        data-rowidx={i}
                        onClick={e => e.stopPropagation()}
                        onChange={e => { e.stopPropagation(); handleIncentiveChange(s.studentId, e.target.value) }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            const next = gridRef.current?.querySelector(`input[data-rowidx="${i + 1}"]`)
                            if (next) { next.focus(); setSelectedIdx(i + 1) }
                          }
                        }}
                      />
                    ) : g.gradeIncentive ? (
                      <span className={styles.gradeValue}>{g.gradeIncentive.toFixed(2)}</span>
                    ) : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.finalPointsCell}>
                    {g.finalPoints !== null
                      ? <span className={styles.finalPointsValue}>{g.finalPoints.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.equivCell}>
                    {g.equivalent !== null
                      ? (
                        <span
                          className={styles.equivValue}
                          style={{ color: g.equivalent >= 5.00 ? '#b91c1c' : g.equivalent <= 1.75 ? '#15803d' : '#374151' }}
                        >
                          {g.equivalent.toFixed(2)}
                        </span>
                      )
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.remarksCell}>
                    <RemarksBadge remarks={g.remarks} />
                  </div>
                </div>
              )
            })}

            {/* ── Summary footer ── */}
            <div className={styles.summaryFooter}>
              {counts.PASSED  > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>Passed</span>
                  <span className={styles.summaryCount} style={{ color: '#15803d' }}>{counts.PASSED}</span>
                </span>
              )}
              {counts.FAILED  > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>Failed</span>
                  <span className={styles.summaryCount} style={{ color: '#b91c1c' }}>{counts.FAILED}</span>
                </span>
              )}
              {counts.INC  > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>INC</span>
                  <span className={styles.summaryCount} style={{ color: '#6b7280' }}>{counts.INC}</span>
                </span>
              )}
              {counts.DROPPED  > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>DRP</span>
                  <span className={styles.summaryCount} style={{ color: '#92400e' }}>{counts.DROPPED}</span>
                </span>
              )}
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
