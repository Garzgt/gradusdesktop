import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchActiveStudents,
  fetchAttendanceSummaryEntries,
  fetchDistinctMeetingCount,
} from '../services/attendanceService'
import styles from './AttendanceSummaryPanel.module.css'

function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

function SkeletonRows({ count = 5 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
  ))
}

// Excel: score = 100 − (absences×10 + lates×5)
// With stored values P=10,L=5,A=0: score = SUM(values) − meetings×10 + 100
function computeAttScore(sum, totalMeetings) {
  if (totalMeetings === 0) return null
  return Math.max(0, Math.min(100, sum - totalMeetings * 10 + 100))
}

// entries        = period-only entries (for P/L/A display counts)
// scoreEntries   = entries used for score calc (cumulative for final, same as entries for midterm)
// scoreMeetings  = total meetings for score calc
function computeSummary(students, entries, scoreEntries, scoreMeetings) {
  // P/L/A counts from period-only entries
  const countMap = {}
  for (const e of entries) {
    if (!countMap[e.student_id]) countMap[e.student_id] = { presents: 0, lates: 0, absents: 0, dates: new Set() }
    const val = Number(e.attendance_value)
    countMap[e.student_id].dates.add(e.meeting_date)
    if (val === 10)     countMap[e.student_id].presents++
    else if (val === 5) countMap[e.student_id].lates++
    else                countMap[e.student_id].absents++
  }
  // Cumulative sums for score
  const scoreMap = {}
  for (const e of scoreEntries) {
    scoreMap[e.student_id] = (scoreMap[e.student_id] ?? 0) + Number(e.attendance_value)
  }
  return students.map(s => {
    const c     = countMap[s.studentId] ?? { presents: 0, lates: 0, absents: 0, dates: new Set() }
    const score = computeAttScore(scoreMap[s.studentId] ?? 0, scoreMeetings)
    return {
      ...s,
      presents: c.presents,
      lates: c.lates,
      absents: c.absents,
      meetingsRecorded: c.dates.size,
      pct:       score,
      atRisk:    score !== null && score <= 40,
      isWarning: score !== null && score > 40 && score < 70,
    }
  })
}

export default function AttendanceSummaryPanel({ classOfferingId, defaultPeriod = 'midterm' }) {
  const period = defaultPeriod
  const isFinal = period === 'final'

  const [students, setStudents]         = useState([])
  const [entries, setEntries]           = useState([])      // period-only (P/L/A display)
  const [scoreEntries, setScoreEntries] = useState([])      // cumulative (score calc)
  const [periodMeetings, setPeriodMeetings] = useState(0)   // period-only count (display)
  const [scoreMeetings, setScoreMeetings]   = useState(0)   // cumulative count (score calc)
  const [loading, setLoading]           = useState(false)
  const [error, setError]               = useState(null)
  const [selectedIdx, setSelectedIdx]   = useState(null)
  const [searchQuery, setSearchQuery]   = useState('')

  const tableRef = useRef(null)
  const rowRefs  = useRef([])
  const filteredLengthRef = useRef(0)

  useEffect(() => {
    if (!classOfferingId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchActiveStudents(classOfferingId)
      .then(studs => {
        if (cancelled) return
        setStudents(studs)
        setSelectedIdx(null)
        setSearchQuery('')
      })
      .catch(() => { if (!cancelled) setError('Failed to load data.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  useEffect(() => {
    if (!classOfferingId) return
    let cancelled = false

    // Settled, not all-or-nothing — a single missing/uncached piece (e.g. this class was never
    // viewed offline before) shouldn't blank the whole panel when the rest is available.
    const wanted = isFinal
      ? [
          fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
          fetchDistinctMeetingCount(classOfferingId, 'midterm'),
          fetchAttendanceSummaryEntries(classOfferingId, 'final'),
          fetchDistinctMeetingCount(classOfferingId, 'final'),
        ]
      : [
          fetchAttendanceSummaryEntries(classOfferingId, 'midterm'),
          fetchDistinctMeetingCount(classOfferingId, 'midterm'),
        ]

    Promise.allSettled(wanted).then(results => {
      if (cancelled) return
      const val = (r, fallback) => r.status === 'fulfilled' ? r.value : fallback
      const midE = val(results[0], [])
      const midN = val(results[1], 0)
      if (isFinal) {
        const finE = val(results[2], [])
        const finN = val(results[3], 0)
        setEntries(finE)
        setPeriodMeetings(finN)
        setScoreEntries([...midE, ...finE])
        setScoreMeetings(midN + finN)
      } else {
        setEntries(midE)
        setPeriodMeetings(midN)
        setScoreEntries(midE)
        setScoreMeetings(midN)
      }
      setSelectedIdx(null)
      setError(results.every(r => r.status === 'rejected') ? 'Failed to load attendance entries.' : null)
    })
    return () => { cancelled = true }
  }, [classOfferingId, period])

  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const summary      = computeSummary(students, entries, scoreEntries, scoreMeetings)
  const atRiskCount  = summary.filter(r => r.atRisk).length
  const warnCount    = summary.filter(r => r.isWarning).length

  const _q = searchQuery.trim().toLowerCase()
  const filteredSummary = _q
    ? summary.filter(s => {
        const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
        return name.includes(_q) || (s.studentNumber ?? '').toLowerCase().includes(_q)
      })
    : summary
  filteredLengthRef.current = filteredSummary.length

  const handleKeyDown = useCallback((e) => {
    if (filteredLengthRef.current === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, filteredLengthRef.current - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0))
    }
  }, [])

  return (
    <div className={styles.panel}>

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

        <span className={styles.meetingsBadge}>
          {periodMeetings === 0 ? 'No meetings recorded yet' : `${periodMeetings} meeting${periodMeetings === 1 ? '' : 's'} recorded`}
        </span>

        {atRiskCount > 0 && (
          <span className={styles.atRiskBadge}>{atRiskCount} dropped</span>
        )}
        {warnCount > 0 && (
          <span className={styles.warnBadge}>{warnCount} at risk</span>
        )}

        <span className={styles.controlSpacer} />

        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#15803d' }} />P = Present
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#d97706' }} />L = Late (−5)
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#b91c1c' }} />A = Absent (−10)
        </span>
      </div>

      {/* ── Table ── */}
      <div
        ref={tableRef}
        className={styles.tableWrap}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => tableRef.current?.focus()}
      >
        {loading ? (
          <SkeletonRows count={6} />
        ) : error ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyMsg}>{error}</span>
          </div>
        ) : students.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No students enrolled</span>
            <span className={styles.emptyMsg}>Import or add students in the Class Roster first.</span>
          </div>
        ) : filteredSummary.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>No results</span>
            <span className={styles.emptyMsg}>No students match "{searchQuery}".</span>
          </div>
        ) : (
          <>
            <div className={styles.tableHead}>
              <span className={styles.colIdx}>#</span>
              <span className={styles.colNum}>Student No.</span>
              <span className={styles.colName}>Full Name</span>
              <span className={styles.colP}>P</span>
              <span className={styles.colL}>L</span>
              <span className={styles.colA}>A</span>
              <span className={styles.colMeetings}>Meetings</span>
              <span className={styles.colPct}>Score</span>
              <span className={styles.colStatus}>Status</span>
              <span className={styles.colHint}>↑↓</span>
            </div>

            {filteredSummary.map((s, i) => {
              const isSelected = selectedIdx === i
              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${s.atRisk ? styles.rowAtRisk : s.isWarning ? styles.rowWarning : ''} ${isSelected ? styles.rowSelected : ''}`}
                  onClick={() => { setSelectedIdx(i); tableRef.current?.focus() }}
                >
                  <span className={styles.colIdx}>
                    <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>
                      {i + 1}
                    </span>
                  </span>
                  <span className={styles.colNum}>
                    <span className={styles.studentNo}>{s.studentNumber}</span>
                  </span>
                  <span className={styles.colName}>
                    <span className={styles.studentName}>{fullName(s)}</span>
                  </span>
                  <span className={styles.colP}>
                    <span className={styles.countP}>{s.presents}</span>
                  </span>
                  <span className={styles.colL}>
                    <span className={styles.countL}>{s.lates}</span>
                  </span>
                  <span className={styles.colA}>
                    <span className={styles.countA}>{s.absents}</span>
                  </span>
                  <span className={styles.colMeetings}>
                    <span className={styles.meetingCount}>{s.meetingsRecorded}</span>
                  </span>
                  <span className={styles.colPct}>
                    {s.pct === null ? (
                      <span className={styles.pctNa}>—</span>
                    ) : (
                      <span className={`${styles.pctValue} ${s.atRisk ? styles.pctAtRisk : s.isWarning ? styles.pctWarn : ''}`}>
                        {s.pct.toFixed(1)}
                      </span>
                    )}
                  </span>
                  <span className={styles.colStatus}>
                    {s.atRisk ? (
                      <span className={styles.badgeAtRisk}>DRP</span>
                    ) : s.isWarning ? (
                      <span className={styles.badgeWarn}>Warn</span>
                    ) : s.pct !== null ? (
                      <span className={styles.badgeOk}>OK</span>
                    ) : (
                      <span className={styles.badgeNa}>—</span>
                    )}
                  </span>
                  <span className={styles.colHint} />
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
