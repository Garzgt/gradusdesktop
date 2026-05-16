import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { lookupEquivalent } from '@/features/Gradebook/utils/gradeCompute'
import { fetchGradePostingData, postGrades } from './services/gradePostingService'
import PostConfirmDialog from './components/PostConfirmDialog'
import styles from './GradePostingPage.module.css'

// ── Helpers ───────────────────────────────────────────────────────────────────
function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function computeFinalGrade(midRow, finRow) {
  const midLabel = midRow?.term_grade_label
  const finLabel = finRow?.term_grade_label
  const isDropped = midLabel === 'FA' || midLabel === 'DRP'
    || finLabel === 'FA' || finLabel === 'DRP'

  if (isDropped) {
    return {
      midGrade: null, finGrade: null, finalPoints: null, equivalent: null,
      remarks: 'DROPPED',
      midLabel: (midLabel === 'DRP' || midLabel === 'FA') ? midLabel : null,
      finLabel: (finLabel === 'DRP' || finLabel === 'FA') ? finLabel : null,
    }
  }

  const midGrade = midRow?.term_grade_numeric != null ? Number(midRow.term_grade_numeric) : null
  const finGrade = finRow?.term_grade_numeric != null ? Number(finRow.term_grade_numeric) : null

  if (midGrade === null || finGrade === null) {
    return { midGrade, finGrade, finalPoints: null, equivalent: null, remarks: 'INC', midLabel: null, finLabel: null }
  }

  const finalPoints = midGrade * 0.5 + finGrade * 0.5
  const equivalent  = lookupEquivalent(Math.round(finalPoints))
  return {
    midGrade, finGrade, finalPoints, equivalent,
    remarks: equivalent >= 5.00 ? 'FAILED' : 'PASSED',
    midLabel: null, finLabel: null,
  }
}

function formatDateTime(d) {
  if (!d) return ''
  return new Date(d).toLocaleString('en-PH', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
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

function RemarksBadge({ remarks }) {
  if (remarks === 'PASSED')  return <span className={styles.remarksPassed}>PASSED</span>
  if (remarks === 'FAILED')  return <span className={styles.remarksFailed}>FAILED</span>
  if (remarks === 'DROPPED') return <span className={styles.remarksDrp}>DRP</span>
  return <span className={styles.remarksInc}>INC</span>
}

const GRID_COLS = '32px 108px 1fr 88px 88px 96px 72px 90px'

// ── Page ──────────────────────────────────────────────────────────────────────
export default function GradePostingPage({ classOfferingId }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [students, setStudents] = useState([])
  const [midMap, setMidMap]     = useState({})
  const [finMap, setFinMap]     = useState({})
  const [isPosted, setIsPosted] = useState(false)
  const [postedAt, setPostedAt] = useState(null)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)
  const [posting, setPosting]   = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [dataKey, setDataKey]   = useState(0)

  // Load grade posting data
  useEffect(() => {
    if (!classOfferingId) {
      setStudents([]); setMidMap({}); setFinMap({})
      setIsPosted(false); setPostedAt(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchGradePostingData(classOfferingId)
      .then(({ students: studs, midterm, final: fin, grades }) => {
        if (cancelled) return
        setStudents(studs)
        const mm = {}; midterm.forEach(r => { mm[r.student_id] = r })
        const fm = {}; fin.forEach(r => { fm[r.student_id] = r })
        setMidMap(mm)
        setFinMap(fm)
        const posted = grades.filter(g => g.status === 'posted')
        setIsPosted(posted.length > 0)
        const first = posted.find(g => g.posted_at)
        setPostedAt(first?.posted_at ?? null)
      })
      .catch(e => { if (!cancelled) setError(`Failed to load: ${e.message}`) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId, dataKey])

  // Build rows for posting
  const gradeRowsForPosting = students.map(s => {
    const g = computeFinalGrade(midMap[s.studentId], finMap[s.studentId])
    return {
      studentId:        s.studentId,
      midtermGrade:     g.midGrade,
      finalTermGrade:   g.finGrade,
      finalPoints:      g.finalPoints,
      equivalentGrade:  g.equivalent,
      remarks:          g.remarks,
      midLabel:         g.midLabel ?? midMap[s.studentId]?.term_grade_label ?? null,
      finLabel:         g.finLabel ?? finMap[s.studentId]?.term_grade_label ?? null,
    }
  })

  const incCount = gradeRowsForPosting.filter(r => r.remarks === 'INC').length

  async function handlePost() {
    if (!classOfferingId || !userId) return
    setPosting(true)
    try {
      await postGrades(classOfferingId, userId, gradeRowsForPosting)
      setShowConfirm(false)
      setDataKey(k => k + 1)
    } catch (e) {
      setError(`Post failed: ${e.message}`)
      setShowConfirm(false)
    } finally {
      setPosting(false)
    }
  }

  // Stats
  const allGrades = students.map(s => computeFinalGrade(midMap[s.studentId], finMap[s.studentId]))
  const counts = allGrades.reduce((acc, g) => {
    acc[g.remarks] = (acc[g.remarks] ?? 0) + 1
    return acc
  }, {})

  if (!classOfferingId) return null

  return (
    <div className={styles.page}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Grade Posting</span>

        <span className={styles.controlSpacer} />

        {!loading && isPosted && (
          <span className={styles.postedChip}>
            Posted · {postedAt ? formatDateTime(postedAt) : ''}
          </span>
        )}
        {!loading && !isPosted && students.length > 0 && (
          <span className={styles.draftChip}>Not Posted</span>
        )}

        {!isPosted && students.length > 0 && !loading && (
          <button
            className={styles.postBtn}
            onClick={() => setShowConfirm(true)}
            disabled={posting}
          >
            Post Grades
          </button>
        )}
        {isPosted && (
          <button className={styles.postedBtn} disabled>
            Grades Posted
          </button>
        )}
      </div>

      {/* ── Error banner ── */}
      {error && (
        <div className={styles.errorBanner}>
          {error}
          <button className={styles.errorClose} onClick={() => setError(null)}>×</button>
        </div>
      )}

      {/* ── Grid ── */}
      <div className={styles.gridWrap}>
        {loading ? (
          <SkeletonRows count={6} />
        ) : students.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No students enrolled</span>
            <span className={styles.emptyMsg}>Import students in the Class Roster first.</span>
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
              <span className={styles.centerHead}>Final<br />Points</span>
              <span className={styles.centerHead}>Equiv.</span>
              <span className={styles.centerHead}>Remarks</span>
            </div>

            {students.map((s, i) => {
              const g = computeFinalGrade(midMap[s.studentId], finMap[s.studentId])
              return (
                <div key={s.studentId} className={styles.row} style={{ gridTemplateColumns: GRID_COLS }}>
                  <span className={styles.colIdx}>
                    <span className={styles.idxBadge}>{i + 1}</span>
                  </span>
                  <span className={styles.studentNo}>{s.studentNumber}</span>
                  <span className={styles.studentName}>{fullName(s)}</span>

                  <div
                    className={styles.gradeCell}
                    style={g.midGrade !== null ? { background: gradeBg(g.midGrade) } : undefined}
                  >
                    {g.midGrade !== null
                      ? <span className={styles.gradeValue} style={{ color: gradeColor(g.midGrade) }}>{g.midGrade.toFixed(2)}</span>
                      : g.midLabel
                      ? <span className={styles.drpLabel}>{g.midLabel}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>

                  <div
                    className={styles.gradeCell}
                    style={g.finGrade !== null ? { background: gradeBg(g.finGrade) } : undefined}
                  >
                    {g.finGrade !== null
                      ? <span className={styles.gradeValue} style={{ color: gradeColor(g.finGrade) }}>{g.finGrade.toFixed(2)}</span>
                      : g.finLabel
                      ? <span className={styles.drpLabel}>{g.finLabel}</span>
                      : <span className={styles.dash}>—</span>}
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

            {/* Summary footer */}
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
                  <span className={styles.summaryLabel}>DRP</span>
                  <span className={styles.summaryCount} style={{ color: '#92400e' }}>{counts.DROPPED}</span>
                </span>
              )}
              <span className={styles.summaryTotal}>{students.length} students</span>
            </div>
          </>
        )}
      </div>

      {/* ── Confirm dialog ── */}
      {showConfirm && (
        <PostConfirmDialog
          totalCount={students.length}
          incCount={incCount}
          posting={posting}
          onConfirm={handlePost}
          onCancel={() => setShowConfirm(false)}
        />
      )}
    </div>
  )
}
