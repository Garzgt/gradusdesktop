import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { lookupEquivalent, roundTo4 } from '@/features/Gradebook/utils/gradeCompute'
import { fetchGradePostingData, postGrades, unpostGrades } from './services/gradePostingService'
import PostConfirmDialog from './components/PostConfirmDialog'
import UnpostConfirmDialog from './components/UnpostConfirmDialog'
import styles from './GradePostingPage.module.css'

// Full Name used to be the only flexible column (1fr) — on a wide window every byte of extra
// space piled up there while every score column stayed pinned at its tiny fixed width, making
// the whole grading area look squeezed even on a huge screen. Capping Name and making the
// score columns minmax(min, 1fr) instead lets them share that leftover space too.
const GRID_COLS = '32px 108px minmax(170px, 340px) minmax(64px, 1fr) minmax(64px, 1fr) minmax(50px, 0.8fr) minmax(50px, 0.8fr) minmax(50px, 0.8fr) minmax(70px, 1.1fr) minmax(56px, 0.9fr) minmax(66px, 1fr)'

// ── Helpers ───────────────────────────────────────────────────────────────────
function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

// Matches the Blank_GradeSheet.xlsx AVERAGE sheet's three INCENTIVES columns exactly:
// P = ROUND(G+L+V, 0) where G=(AG+I)*0.5, L=(BI+N)*0.5. None of the three are editable on this
// page — I/N (mid/fin) are entered in Midterm/Final SOG, and V (gradeIncentive) is entered on
// the Final Grade tab. This page just displays whatever's already been decided and locks it in
// when posted, so there's exactly one place to edit each value, not several that could disagree.
//
// midGrade/finGrade returned here already have their period's incentive folded in (matching what
// SOG's own "Grade" column shows) — the raw, pre-incentive term_grade_numeric is never displayed
// or stored anywhere on its own. midIncentive/finIncentive are still returned separately purely
// for the informational "Mid./Final Incentive" columns, not because the grade excludes them.
function computeFinalGrade(midRow, finRow, gradeIncentive = 0) {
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

  const midRaw = midRow?.term_grade_numeric != null ? Number(midRow.term_grade_numeric) : null
  const finRaw = finRow?.term_grade_numeric != null ? Number(finRow.term_grade_numeric) : null

  if (midRaw === null || finRaw === null) {
    return { midGrade: midRaw, finGrade: finRaw, finalPoints: null, equivalent: null, remarks: 'INC', midLabel: null, finLabel: null }
  }

  const midIncentive = Number(midRow?.incentive_points) || 0
  const finIncentive = Number(finRow?.incentive_points) || 0
  const midGrade = midRaw + midIncentive
  const finGrade = finRaw + finIncentive
  const rawFinalPoints = midGrade * 0.5 + finGrade * 0.5 + (Number(gradeIncentive) || 0)
  // lookupEquivalent rounds to an integer for the official discrete table either way, so basing
  // it on the un-rounded raw value vs. the clean 4-decimal one changes nothing there — only the
  // stored/returned finalPoints itself needs the clean rounding (see roundTo4's own comment).
  const equivalent  = lookupEquivalent(Math.round(rawFinalPoints))
  const finalPoints = roundTo4(rawFinalPoints)
  return {
    midGrade, finGrade, finalPoints, equivalent,
    remarks: equivalent >= 5.00 ? 'FAILED' : 'PASSED',
    midLabel: null, finLabel: null,
    midIncentive, finIncentive,
  }
}

function buildGradeRows(students, midMap, finMap, gradeIncentiveMap) {
  return students.map(s => {
    const gradeIncentive = gradeIncentiveMap[s.studentId] ?? 0
    const g = computeFinalGrade(midMap[s.studentId], finMap[s.studentId], gradeIncentive)
    return {
      studentId:               s.studentId,
      midtermGrade:            g.midGrade,
      finalTermGrade:          g.finGrade,
      midtermIncentivePoints:  g.midIncentive ?? 0,
      finalIncentivePoints:    g.finIncentive ?? 0,
      incentivePoints:         gradeIncentive,
      finalPoints:             g.finalPoints,
      equivalentGrade:         g.equivalent,
      remarks:                 g.remarks,
      midLabel:                g.midLabel ?? midMap[s.studentId]?.term_grade_label ?? null,
      finLabel:                g.finLabel ?? finMap[s.studentId]?.term_grade_label ?? null,
    }
  })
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

// ── Page ──────────────────────────────────────────────────────────────────────
export default function GradePostingPage({ classOfferingId, readOnly = false }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [students, setStudents] = useState([])
  const [midMap, setMidMap]     = useState({})
  const [finMap, setFinMap]     = useState({})
  const [gradeIncentiveMap, setGradeIncentiveMap] = useState({}) // studentId -> number
  const [isPosted, setIsPosted] = useState(false)
  const [postedAt, setPostedAt] = useState(null)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)
  const [posting, setPosting]   = useState(false)
  const [unposting, setUnposting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [showUnconfirm, setShowUnconfirm] = useState(false)
  const [dataKey, setDataKey]   = useState(0)

  // Load grade posting data
  useEffect(() => {
    if (!classOfferingId) {
      setStudents([]); setMidMap({}); setFinMap({}); setGradeIncentiveMap({})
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
        const im = {}; grades.forEach(g => { im[g.student_id] = Number(g.incentive_points) || 0 })
        setGradeIncentiveMap(im)
        const posted = grades.filter(g => g.status === 'posted')
        setIsPosted(posted.length > 0)
        const first = posted.find(g => g.posted_at)
        setPostedAt(first?.posted_at ?? null)
      })
      .catch(e => { if (!cancelled) setError(`Failed to load: ${e.message}`) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId, dataKey])

  // Build rows for posting (render-time view — handlePost re-derives its own fresh copy below)
  const gradeRowsForPosting = buildGradeRows(students, midMap, finMap, gradeIncentiveMap)

  const incCount = gradeRowsForPosting.filter(r => r.remarks === 'INC').length

  async function handlePost() {
    if (!classOfferingId || !userId || readOnly) return
    setPosting(true)
    try {
      // A Grade Incentive edit (Final Grade tab) or a score edit (Scores tab) saves via a network
      // call that isn't awaited before the teacher can switch tabs — re-fetching fresh right here,
      // instead of trusting this page's mount-time state, closes that staleness window rather than
      // risking posting a grade built from a value that hadn't landed in the DB yet.
      const fresh = await fetchGradePostingData(classOfferingId)
      const freshMid = {}; fresh.midterm.forEach(r => { freshMid[r.student_id] = r })
      const freshFin = {}; fresh.final.forEach(r => { freshFin[r.student_id] = r })
      const freshInc = {}; fresh.grades.forEach(g => { freshInc[g.student_id] = Number(g.incentive_points) || 0 })
      const freshRows = buildGradeRows(fresh.students, freshMid, freshFin, freshInc)

      await postGrades(classOfferingId, userId, freshRows)
      setShowConfirm(false)
      setDataKey(k => k + 1)
    } catch (e) {
      setError(`Post failed: ${e.message}`)
      setShowConfirm(false)
    } finally {
      setPosting(false)
    }
  }

  async function handleUnpost() {
    if (!classOfferingId || !userId || readOnly) return
    setUnposting(true)
    try {
      await unpostGrades(classOfferingId, userId)
      setShowUnconfirm(false)
      setDataKey(k => k + 1)
    } catch (e) {
      setError(`Unfinalize failed: ${e.message}`)
      setShowUnconfirm(false)
    } finally {
      setUnposting(false)
    }
  }

  // Stats
  const allGrades = students.map(s => computeFinalGrade(midMap[s.studentId], finMap[s.studentId], gradeIncentiveMap[s.studentId] ?? 0))
  const counts = allGrades.reduce((acc, g) => {
    acc[g.remarks] = (acc[g.remarks] ?? 0) + 1
    return acc
  }, {})

  if (!classOfferingId) return null

  return (
    <div className={styles.page}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Finalize Grades</span>

        <span className={styles.controlSpacer} />

        {!loading && isPosted && (
          <span className={styles.postedChip}>
            Finalized · {postedAt ? formatDateTime(postedAt) : ''}
          </span>
        )}
        {!loading && !isPosted && students.length > 0 && (
          <span className={styles.draftChip}>Not Finalized</span>
        )}

        {readOnly && <span className={styles.draftChip}>Read-only</span>}

        {!readOnly && !isPosted && students.length > 0 && !loading && (
          <button
            className={styles.postBtn}
            onClick={() => setShowConfirm(true)}
            disabled={posting}
          >
            Finalize Grades
          </button>
        )}
        {isPosted && (
          <>
            <button className={styles.postedBtn} disabled>
              Grades Finalized
            </button>
            {!readOnly && (
              <button
                className={styles.unpostBtn}
                onClick={() => setShowUnconfirm(true)}
                disabled={unposting}
              >
                Unfinalize
              </button>
            )}
          </>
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
              <span className={styles.centerHead}>Mid.<br />Incentive</span>
              <span className={styles.centerHead}>Final<br />Incentive</span>
              <span className={styles.centerHead}>Grade<br />Incentive</span>
              <span className={styles.centerHead}>Final<br />Points</span>
              <span className={styles.centerHead}>Equiv.</span>
              <span className={`${styles.centerHead} ${styles.remarksHeadSticky}`}>Remarks</span>
            </div>

            {students.map((s, i) => {
              const gradeIncentive = gradeIncentiveMap[s.studentId] ?? 0
              const g = computeFinalGrade(midMap[s.studentId], finMap[s.studentId], gradeIncentive)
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

                  <div className={styles.incentiveCell}>
                    {g.midIncentive
                      ? <span className={styles.finalPointsValue}>{g.midIncentive.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>
                  <div className={styles.incentiveCell}>
                    {g.finIncentive
                      ? <span className={styles.finalPointsValue}>{g.finIncentive.toFixed(2)}</span>
                      : <span className={styles.dash}>—</span>}
                  </div>
                  <div className={styles.incentiveCell}>
                    {gradeIncentive
                      ? <span className={styles.finalPointsValue}>{gradeIncentive.toFixed(2)}</span>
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

                  <div className={`${styles.remarksCell} ${styles.remarksCellSticky}`}>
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

      {/* ── Confirm dialogs ── */}
      {showConfirm && (
        <PostConfirmDialog
          totalCount={students.length}
          incCount={incCount}
          posting={posting}
          onConfirm={handlePost}
          onCancel={() => setShowConfirm(false)}
        />
      )}
      {showUnconfirm && (
        <UnpostConfirmDialog
          totalCount={students.length}
          unposting={unposting}
          onConfirm={handleUnpost}
          onCancel={() => setShowUnconfirm(false)}
        />
      )}
    </div>
  )
}
