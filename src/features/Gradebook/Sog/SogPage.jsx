import { useState, useEffect, useRef, useCallback } from 'react'
import { lookupEquivalent } from '../utils/gradeCompute'
import { fetchSogData, exportSog, saveIncentive } from './services/sogService'
import { useCompactGrid } from '@/hooks/useCompactGrid'
import styles from './SogPage.module.css'

function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

function RemarksBadge({ remarks }) {
  if (remarks === 'PASSED') return <span className={styles.remarksPassed}>PASSED</span>
  if (remarks === 'FAILED') return <span className={styles.remarksFailed}>FAILED</span>
  if (remarks === 'DRP')    return <span className={styles.remarksDrp}>DRP</span>
  if (remarks === 'FA')     return <span className={styles.remarksDrp}>FA</span>
  return <span className={styles.remarksInc}>INC</span>
}

export default function SogPage({ classOfferingId, readOnly = false }) {
  const [period, setPeriod]               = useState('midterm')
  const [students, setStudents]           = useState([])
  const [totalMeetings, setTotalMeetings] = useState(0)
  const [attMap, setAttMap]               = useState({})
  const [gradeMap, setGradeMap]           = useState({})
  const [isLocked, setIsLocked]           = useState(false)
  const [loading, setLoading]             = useState(false)
  const [error, setError]                 = useState(null)
  const [saveError, setSaveError]         = useState(null)
  const [exporting, setExporting]         = useState(false)
  const [selectedIdx, setSelectedIdx]     = useState(null)
  const [searchQuery, setSearchQuery]     = useState('')

  const [gridRef, compact] = useCompactGrid(1000)
  const rowRefs     = useRef([])
  const filteredRef = useRef([])
  // Compact (narrow window) keeps every column fixed — no room to spare, and Student No.
  // deliberately takes the 1fr slot there since Full Name is hidden entirely in that mode.
  // Wide mode used to give Full Name all the leftover space while every score column stayed
  // pinned at its tiny fixed width; capping Name and making score columns minmax(min, 1fr)
  // instead lets the whole grading area use the extra room on a wide/full-screen window.
  const GRID_COLS = compact
    ? '28px 1fr 40px 40px 40px 76px 60px 58px 68px 60px 90px'
    : '32px 108px minmax(170px, 340px) minmax(44px, 1fr) minmax(44px, 1fr) minmax(44px, 1fr) minmax(80px, 1.2fr) minmax(64px, 1fr) minmax(60px, 0.9fr) minmax(72px, 1fr) minmax(64px, 1fr) minmax(80px, 1.1fr)'

  useEffect(() => {
    if (!classOfferingId) { setStudents([]); setAttMap({}); setGradeMap({}); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    setSaveError(null)
    fetchSogData(classOfferingId, period)
      .then(({ students: studs, totalMeetings: tm, attMap: am, gradeMap: gm, isLocked: locked }) => {
        if (cancelled) return
        setStudents(studs)
        setTotalMeetings(tm)
        setAttMap(am)
        setGradeMap(gm)
        setIsLocked(locked || readOnly)
        setSelectedIdx(null)
      })
      .catch(() => { if (!cancelled) setError('Failed to load SOG data.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId, period, readOnly])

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
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, list.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0))
    }
  }, [])

  function computeRow(s) {
    const att   = attMap[s.studentId] ?? { p: 0, a: 0, l: 0 }
    const gRow  = gradeMap[s.studentId]
    const label = gRow?.term_grade_label
    const isDropped = label === 'DRP' || label === 'FA'
    const attPct = Math.max(0, 100 - att.a * 10 - att.l * 5)
    const rawGrade = gRow?.term_grade_numeric !== null && gRow?.term_grade_numeric !== undefined
      ? Number(gRow.term_grade_numeric)
      : null
    const incentive = Number(gRow?.incentive_points) || 0
    const grade = !isDropped && rawGrade !== null ? rawGrade + incentive : null

    let equiv = null
    let remarks = 'INC'
    if (isDropped) {
      remarks = label
    } else if (grade !== null) {
      // Math.round, not lookupEquivalent's own internal floor directly on the raw grade — matches
      // Finalize Grades/Final Grade tab's lookupEquivalent(Math.round(...)) convention, so the
      // same underlying number produces the same equivalent grade on every page, not just this one.
      equiv = lookupEquivalent(Math.round(grade))
      remarks = equiv >= 5.00 ? 'FAILED' : 'PASSED'
    }
    return { att, attPct, rawGrade, incentive, grade, equiv, remarks }
  }

  async function handleIncentiveChange(studentId, raw) {
    if (isLocked) return
    const val = raw === '' ? 0 : Number(raw) || 0
    setGradeMap(prev => ({
      ...prev,
      [studentId]: { ...(prev[studentId] ?? { student_id: studentId }), incentive_points: val },
    }))
    try {
      await saveIncentive(classOfferingId, period, studentId, val)
    } catch (e) {
      setSaveError(`Failed to save incentive: ${e.message}`)
    }
  }

  const allRows = students.map(s => computeRow(s).remarks)
  const counts = allRows.reduce((acc, r) => {
    const key = (r === 'DRP' || r === 'FA') ? 'DROPPED' : r
    acc[key] = (acc[key] ?? 0) + 1
    return acc
  }, {})

  if (!classOfferingId) return null

  return (
    <div className={styles.viewer}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Summary of Grades</span>
        <div className={styles.periodToggle}>
          {[['midterm', 'Midterm'], ['final', 'Final Term']].map(([val, label]) => (
            <button
              key={val}
              className={`${styles.periodBtn} ${period === val ? styles.periodBtnActive : ''}`}
              onClick={() => { setPeriod(val); setSelectedIdx(null) }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className={styles.exportBtn}
          disabled={exporting || loading || students.length === 0}
          onClick={async () => {
            setExporting(true)
            try { await exportSog(classOfferingId, period, students, totalMeetings, attMap, gradeMap) }
            catch (e) { setSaveError(`Export failed: ${e.message}`) }
            finally { setExporting(false) }
          }}
        >
          {exporting ? 'Exporting…' : 'Export Excel'}
        </button>
        <span className={styles.controlSpacer} />
        {readOnly && <span className={styles.lockedBadge}>🔒 Read-only</span>}
        {!readOnly && isLocked && <span className={styles.lockedBadge}>🔒 Grades Finalized</span>}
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
              {!compact && <span>Full Name</span>}
              <span className={styles.centerHead}>P</span>
              <span className={styles.centerHead}>A</span>
              <span className={styles.centerHead}>L</span>
              <span className={styles.centerHead}>Meetings</span>
              <span className={styles.centerHead}>Att%</span>
              <span className={styles.centerHead}>Incentive</span>
              <span className={styles.centerHead}>Grade</span>
              <span className={styles.centerHead}>Equiv.</span>
              <span className={`${styles.centerHead} ${styles.remarksHeadSticky}`}>Remarks</span>
            </div>

            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const { att, attPct, incentive, grade, equiv, remarks } = computeRow(s)
              const incentiveEditable = !isLocked && remarks !== 'DRP' && remarks !== 'FA' && remarks !== 'INC'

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
                  <span className={styles.studentNo} title={compact ? fullName(s) : undefined}>{s.studentNumber}</span>
                  {!compact && <span className={styles.studentName}>{fullName(s)}</span>}

                  <div className={styles.attCell}><span className={styles.attP}>{att.p}</span></div>
                  <div className={styles.attCell}><span className={styles.attA}>{att.a}</span></div>
                  <div className={styles.attCell}><span className={styles.attL}>{att.l}</span></div>
                  <div className={styles.numCell}>{totalMeetings}</div>

                  <div className={styles.numCell}>
                    <span className={attPct <= 40 ? styles.attPctDanger : attPct < 70 ? styles.attPctWarn : styles.attPctOk}>
                      {attPct.toFixed(1)}%
                    </span>
                  </div>

                  <div className={styles.numCell}>
                    {incentiveEditable ? (
                      <input
                        type="number"
                        className={styles.incentiveInput}
                        step="0.01"
                        value={incentive || ''}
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
                    ) : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.numCell}>
                    {grade !== null
                      ? <span className={styles.gradeVal}>{grade.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={styles.numCell}>
                    {equiv !== null
                      ? <span className={styles.equivVal} style={{ color: equiv >= 5.00 ? '#b91c1c' : equiv <= 1.75 ? '#15803d' : '#374151' }}>
                          {equiv.toFixed(2)}
                        </span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div className={`${styles.remarksCell} ${styles.remarksCellSticky}`}>
                    <RemarksBadge remarks={remarks} />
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
              {counts.INC     > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>INC</span>
                  <span className={styles.summaryCount} style={{ color: '#6b7280' }}>{counts.INC}</span>
                </span>
              )}
              {counts.DROPPED > 0 && (
                <span className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>DRP/FA</span>
                  <span className={styles.summaryCount} style={{ color: '#92400e' }}>{counts.DROPPED}</span>
                </span>
              )}
              <span className={styles.summaryTotal}>
                {searchQuery
                  ? `${filteredStudents.length} of ${students.length} students`
                  : `${students.length} students`}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
