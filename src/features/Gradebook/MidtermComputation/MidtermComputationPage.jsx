import { useState, useEffect, useRef, useCallback } from 'react'
import { lookupEquivalent } from '../utils/gradeCompute'
import { fetchActiveStudents, fetchMidtermBreakdown } from './services/midtermComputationService'
import { exportGradesheet } from '../FinalGradeView/services/exportService'
import styles from './MidtermComputationPage.module.css'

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

export default function MidtermComputationPage({ classOfferingId, settings }) {
  const [students, setStudents]       = useState([])
  const [breakdown, setBreakdown]     = useState({})
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [exporting, setExporting]     = useState(false)

  const gridRef      = useRef(null)
  const rowRefs      = useRef([])
  const filteredRef  = useRef([])

  useEffect(() => {
    if (!classOfferingId) { setStudents([]); setBreakdown({}); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.allSettled([
      fetchActiveStudents(classOfferingId),
      fetchMidtermBreakdown(classOfferingId),
    ])
      .then(([studsResult, rowsResult]) => {
        if (cancelled) return
        const studs = studsResult.status === 'fulfilled' ? studsResult.value : []
        const rows  = rowsResult.status  === 'fulfilled' ? rowsResult.value  : []
        setStudents(studs)
        const map = {}
        rows.forEach(r => { map[r.student_id] = r })
        setBreakdown(map)
        setSelectedIdx(null)
        setError(null)
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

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

  const isLab = settings?.classType === 'lab'
  // Full Name used to be the only flexible column (1fr) — on a wide window every byte of extra
  // space piled up there while every score column stayed pinned at its tiny fixed width, making
  // the whole grading area look squeezed even on a huge screen. Capping Name and making the
  // score columns minmax(min, 1fr) instead lets them share that leftover space too.
  const gridCols = isLab
    ? '32px 108px minmax(170px, 340px) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(76px, 1.2fr) minmax(62px, 1fr)'
    : '32px 108px minmax(170px, 340px) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(56px, 1fr) minmax(76px, 1.2fr) minmax(62px, 1fr)'

  if (!classOfferingId) return null

  return (
    <div className={styles.viewer}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Midterm Grade Breakdown</span>
        <span className={styles.controlSpacer} />
        <button
          className={styles.exportBtn}
          disabled={exporting || loading || students.length === 0}
          onClick={async () => {
            setExporting(true)
            try { await exportGradesheet(classOfferingId, 'midterm') }
            catch (e) { setError(`Export failed: ${e.message}`) }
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
            <div className={styles.tableHead} style={{ gridTemplateColumns: gridCols }}>
              <span>#</span>
              <span>Student No.</span>
              <span>Full Name</span>
              <span className={styles.centerHead}>Qz.Wt.<br /><small>({settings?.weightQuizzes ?? 0}%)</small></span>
              <span className={styles.centerHead}>Act.Wt.<br /><small>({settings?.weightActivities ?? 0}%)</small></span>
              <span className={styles.centerHead}>Att.Wt.<br /><small>({settings?.weightAttendance ?? 0}%)</small></span>
              <span className={styles.centerHead}>Rec.Wt.<br /><small>({settings?.weightRecitation ?? 0}%)</small></span>
              {isLab && <span className={styles.centerHead}>Lab.Wt.<br /><small>({settings?.weightLaboratory ?? 0}%)</small></span>}
              <span className={styles.centerHead}>Exam.Wt.<br /><small>({settings?.weightMajorExam ?? 0}%)</small></span>
              <span className={styles.centerHead}>Incentive</span>
              <span className={`${styles.centerHead} ${styles.termGradeHeadSticky}`}>Term Grade</span>
              <span className={`${styles.centerHead} ${styles.equivHeadSticky}`}>Equiv.</span>
            </div>

            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const row  = breakdown[s.studentId]
              const isFA = row?.term_grade_label === 'FA'
              const isDRP = row?.term_grade_label === 'DRP'
              const hasGrade = row?.term_grade_numeric !== null && row?.term_grade_numeric !== undefined
              const incentive = Number(row?.incentive_points) || 0
              // Incentive is entered in the Midterm SOG tab (portal-submission screen) — shown
              // here read-only so this breakdown always matches what actually gets exported.
              const termGrade = hasGrade ? Number(row.term_grade_numeric) + incentive : null
              const equiv = termGrade !== null && !isFA && !isDRP ? lookupEquivalent(termGrade) : null

              const wtCell = (col) => {
                const v = row?.[col]
                return (
                  <div className={styles.wtCell}>
                    {v !== null && v !== undefined
                      ? Number(v).toFixed(2)
                      : <span className={styles.dash}>—</span>}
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

                  {wtCell('quizzes_weighted')}
                  {wtCell('activities_weighted')}
                  {wtCell('attendance_weighted')}
                  {wtCell('recitation_weighted')}
                  {isLab && wtCell('laboratory_weighted')}
                  {wtCell('major_exam_weighted')}

                  <div className={styles.wtCell}>
                    {incentive ? incentive.toFixed(2) : <span className={styles.dash}>—</span>}
                  </div>

                  <div
                    className={`${styles.gradeCell} ${styles.termGradeCellSticky}`}
                    style={termGrade !== null && !isFA && !isDRP ? { background: gradeBg(termGrade) } : undefined}
                  >
                    {isFA || isDRP ? (
                      <span className={styles.labelBadgeDanger}>{isFA ? 'FA' : 'DRP'}</span>
                    ) : termGrade !== null ? (
                      <span className={styles.gradeValue} style={{ color: gradeColor(termGrade) }}>
                        {termGrade.toFixed(2)}
                      </span>
                    ) : (
                      <span className={styles.incBadge}>INC</span>
                    )}
                  </div>

                  <div className={`${styles.equivCell} ${styles.equivCellSticky}`}>
                    {equiv !== null ? (
                      <span
                        className={styles.equivValue}
                        style={{ color: equiv >= 5.00 ? '#b91c1c' : equiv <= 1.75 ? '#15803d' : '#374151' }}
                      >
                        {equiv.toFixed(2)}
                      </span>
                    ) : <span className={styles.dash}>—</span>}
                  </div>
                </div>
              )
            })}

            {/* ── Summary footer ── */}
            <div className={styles.summaryFooter}>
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
