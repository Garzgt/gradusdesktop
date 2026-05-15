import { useState, useEffect, useRef, useCallback } from 'react'
import {
  fetchActiveStudents,
  fetchAttendanceSettings,
  fetchAttendanceSummaryEntries,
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

function computeSummary(students, entries, totalMeetings) {
  const map = {}
  for (const e of entries) {
    if (!map[e.student_id]) map[e.student_id] = { sum: 0, presents: 0, lates: 0, absents: 0, datesRecorded: new Set() }
    const val = Number(e.attendance_value)
    map[e.student_id].sum += val
    map[e.student_id].datesRecorded.add(e.meeting_date)
    if (val === 10)     map[e.student_id].presents++
    else if (val === 5) map[e.student_id].lates++
    else                map[e.student_id].absents++
  }
  const maxScore = totalMeetings * 10
  return students.map(s => {
    const agg = map[s.studentId] ?? { sum: 0, presents: 0, lates: 0, absents: 0, datesRecorded: new Set() }
    const pct = maxScore > 0 ? Math.min(100, (agg.sum / maxScore) * 100) : null
    return {
      ...s,
      sum: agg.sum,
      presents: agg.presents,
      lates: agg.lates,
      absents: agg.absents,
      meetingsRecorded: agg.datesRecorded.size,
      pct,
      atRisk: pct !== null && pct <= 40,
    }
  })
}

export default function AttendanceSummaryPanel({ classOfferingId, defaultPeriod = 'midterm' }) {
  const [period, setPeriod]       = useState(defaultPeriod)
  const [students, setStudents]   = useState([])
  const [entries, setEntries]     = useState([])
  const [settings, setSettings]   = useState(null)
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')

  const tableRef = useRef(null)
  const rowRefs  = useRef([])
  const filteredLengthRef = useRef(0)

  useEffect(() => {
    if (!classOfferingId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all([
      fetchActiveStudents(classOfferingId),
      fetchAttendanceSettings(classOfferingId),
    ])
      .then(([studs, sets]) => {
        if (cancelled) return
        setStudents(studs)
        setSettings(sets)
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
    fetchAttendanceSummaryEntries(classOfferingId, period)
      .then(data => { if (!cancelled) { setEntries(data); setSelectedIdx(null) } })
      .catch(() => { if (!cancelled) setError('Failed to load attendance entries.') })
    return () => { cancelled = true }
  }, [classOfferingId, period])

  // Scroll selected row into view on arrow navigation
  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const totalMeetings = period === 'midterm'
    ? (settings?.total_meetings_midterm ?? 0)
    : (settings?.total_meetings_final ?? 0)

  const summary     = computeSummary(students, entries, totalMeetings)
  const atRiskCount = summary.filter(r => r.atRisk).length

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
        <div className={styles.periodToggle}>
          {['midterm', 'final'].map(p => (
            <button
              key={p}
              className={`${styles.periodBtn} ${period === p ? styles.periodBtnActive : ''}`}
              onClick={() => setPeriod(p)}
            >
              {p === 'midterm' ? 'Midterm' : 'Final'}
            </button>
          ))}
        </div>

        {totalMeetings > 0 ? (
          <span className={styles.meetingsBadge}>{totalMeetings} total meetings</span>
        ) : (
          <span className={styles.meetingsWarning}>
            Total meetings not set — configure in Grading Settings
          </span>
        )}

        {atRiskCount > 0 && (
          <span className={styles.atRiskBadge}>{atRiskCount} at risk</span>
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

        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#15803d' }} />P = Present (10)
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#d97706' }} />L = Late (5)
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendDot} style={{ background: '#b91c1c' }} />A = Absent (0)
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
              <span className={styles.colPct}>Att. %</span>
              <span className={styles.colStatus}>Status</span>
              <span className={styles.colHint}>↑↓</span>
            </div>

            {filteredSummary.map((s, i) => {
              const isSelected = selectedIdx === i
              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${s.atRisk ? styles.rowAtRisk : ''} ${isSelected ? styles.rowSelected : ''}`}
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
                      <span className={`${styles.pctValue} ${s.atRisk ? styles.pctAtRisk : ''}`}>
                        {s.pct.toFixed(1)}%
                      </span>
                    )}
                  </span>
                  <span className={styles.colStatus}>
                    {s.atRisk ? (
                      <span className={styles.badgeAtRisk}>At Risk</span>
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
