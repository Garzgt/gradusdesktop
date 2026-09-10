import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { fetchActiveStudents } from './services/componentScoresService'
import { computeComponentBreakdown } from '../services/scoreBreakdownHelpers'
import { usePeriodScoreSheet } from './hooks/usePeriodScoreSheet'
import styles from './ComponentScoresPage.module.css'

const QUIZ_KEYS = ['q1', 'q2', 'q3', 'q4', 'q5']
const ACT_KEYS  = ['a1', 'a2', 'a3', 'a4', 'a5']

// Always show at least this many rows, padding with blank placeholder rows past however many
// students are actually enrolled — matching a paper gradesheet's pre-ruled rows.
const TARGET_ROW_COUNT = 70

// Feeding explicit zeros (not null/blank) through computeComponentBreakdown for a placeholder
// row is what makes Equiv./Transmuted Grades come out to exactly the transmutation base (50) and
// Percentage come out to exactly half of each component's weight — the same formula every real
// score already uses, just evaluated at a raw score of zero instead of left unset.
const ZERO_SCORE = {
  q1: 0, q2: 0, q3: 0, q4: 0, q5: 0,
  a1: 0, a2: 0, a3: 0, a4: 0, a5: 0,
  recitation: 0, laboratory: 0, majorExam: 0,
}

const GROUP_LABEL = {
  quizzes: 'Quizzes', activity: 'Activity', attendance: 'Attendance',
  recitation: 'Recitation', laboratory: 'Laboratory', majorExam: 'Major Exam',
}

function noArrows(e) {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault()
}

// Excel repeats "M I D T E R M -----" a handful of times across the period band, rather than
// showing the word once centered — so wherever the teacher has scrolled to within that wide
// block, the label is still visible nearby. Deliberately few repetitions (not enough to overflow
// any realistic band width) so the whole thing centers with clean margins on both sides instead
// of ever getting clipped mid-word.
function repeatedPeriodLabel(word) {
  const spaced = word.split('').join(' ')
  return Array(7).fill(spaced).join('  -----  ')
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  )
}

function fullName(s) {
  const mid = s.middleName ? ` ${s.middleName[0]}.` : ''
  return `${s.lastName}, ${s.firstName}${mid}`.toUpperCase()
}

// Matches Excel's own convention: passing grades get a solid pastel fill with black text,
// failing grades get a strong red fill with white text (not dark-on-light like the passing tiers).
function gradeColor(g) {
  return g >= 74 ? '#000000' : '#ffffff'
}

function gradeBg(g) {
  if (g >= 85) return { bg: '#86efac' }
  if (g >= 74) return { bg: '#fde68a' }
  return { bg: '#b91c1c' }
}

function fmt2(n) {
  return n === null || n === undefined ? '—' : n.toFixed(2)
}

function fmtTotal(score, max) {
  return max > 0 ? String(score) : '—'
}

// Excel shades entire columns by what kind of value they hold — gray for a totalled/transmuted
// value, blue for a weighted percentage contribution — consistently through the item-label row,
// the max-score row, AND every student row, not just the header. Raw-score input columns get no
// tint at all (confirmed straight from the template's cell fills).
const GRAY_KINDS = new Set(['qTotal', 'qEquiv', 'aTotal', 'aEquiv', 'labEquiv', 'examEquiv'])
const BLUE_KINDS = new Set(['qPct', 'aPct', 'attPct', 'recPct', 'labPct', 'examPct'])
function colBg(kind) {
  if (GRAY_KINDS.has(kind)) return styles.colGray
  if (BLUE_KINDS.has(kind)) return styles.colBlue
  return ''
}

const PCT_WEIGHT_KEY = {
  qPct: 'weightQuizzes', aPct: 'weightActivities', attPct: 'weightAttendance',
  recPct: 'weightRecitation', labPct: 'weightLaboratory', examPct: 'weightMajorExam',
}

// Excel's max-score row isn't purely a settings row — J6/K6 etc. are real SUM/equiv formulas
// evaluated against row 6's own values, so a "perfect score" total and equivalent (always 100,
// since scoring 100% of the max transmutes to exactly 100) show up right there next to the max
// inputs. Excel itself leaves Percentage blank there, but a max weighted contribution is more
// useful to a teacher than a blank cell — a perfect score's weighted contribution always equals
// that component's configured weight exactly (computeWeighted(100, w) === w), so show the weight
// straight from Grading Settings as this column's "max."
function maxRowComputed(kind, localMaxes, settings) {
  if (kind === 'qTotal' || kind === 'qEquiv') {
    const total = QUIZ_KEYS.reduce((s, k) => s + (Number(localMaxes[k]) || 0), 0)
    if (total <= 0) return null
    return kind === 'qTotal' ? String(total) : '100.00'
  }
  if (kind === 'aTotal' || kind === 'aEquiv') {
    const total = ACT_KEYS.reduce((s, k) => s + (Number(localMaxes[k]) || 0), 0)
    if (total <= 0) return null
    return kind === 'aTotal' ? String(total) : '100.00'
  }
  if (kind === 'labEquiv') return (Number(localMaxes.lab) || 0) > 0 ? '100.00' : null
  if (kind === 'examEquiv') return (Number(localMaxes.exam) || 0) > 0 ? '100.00' : null
  // Attendance has no teacher-configured max at all (it's tracked automatically) — a perfect
  // attendance record is always 100%, so this cell is a constant, matching Excel's own U6=100.
  if (kind === 'attRaw') return '100.0'
  const weightKey = PCT_WEIGHT_KEY[kind]
  if (weightKey && settings?.[weightKey] != null) return Number(settings[weightKey]).toFixed(2)
  return null
}

function SkeletonRows({ count = 6 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.14 }} />
  ))
}

// ── Column model ────────────────────────────────────────────────────────────
// One flat, ordered list of leaf columns drives the header AND every student row — three fixed
// identity columns (shared, sticky), then one full group-set per period. Excel's broken
// "delivery mode" Y:Z columns (literal #REF! formulas in the template) are intentionally not
// reproduced here — see Rules/Desktop/teacher/Blank-GradeSheet-Implementation.md section 8-9.
const IDENTITY_COLS = [
  { id: 'no',             kind: 'idx',            label: 'No.',           width: 48 },
  { id: 'name',           kind: 'name',           label: 'Student Name',  width: 260 },
  { id: 'classification', kind: 'classification', label: 'Classification', width: 110 },
]

// Each identity column is its own sticky-left cell (not a merged block) wherever they show
// distinct per-column content (item labels, student index/number/name) — CSS `position: sticky`
// needs its own `left` offset per column since they don't share one continuous element there.
const IDENTITY_LEFT = {}
{
  let acc = 0
  for (const c of IDENTITY_COLS) { IDENTITY_LEFT[c.id] = acc; acc += c.width }
}

function periodLeafColumns(period, isLab) {
  const cols = []
  QUIZ_KEYS.forEach((k, i) => cols.push({ id: `${period}_${k}`, period, group: 'quizzes', kind: 'raw', field: k, label: `Q${i + 1}`, dateKey: k, width: 62 }))
  cols.push({ id: `${period}_qTotal`, period, group: 'quizzes', kind: 'qTotal', label: 'Total Raw Score', width: 92 })
  cols.push({ id: `${period}_qEquiv`, period, group: 'quizzes', kind: 'qEquiv', label: 'Equiv.', width: 78 })
  cols.push({ id: `${period}_qPct`,   period, group: 'quizzes', kind: 'qPct',   label: 'Percentage', width: 90 })

  ACT_KEYS.forEach((k, i) => cols.push({ id: `${period}_${k}`, period, group: 'activity', kind: 'raw', field: k, label: `A${i + 1}`, dateKey: k, width: 62 }))
  cols.push({ id: `${period}_aTotal`, period, group: 'activity', kind: 'aTotal', label: 'Total Raw Score', width: 92 })
  cols.push({ id: `${period}_aEquiv`, period, group: 'activity', kind: 'aEquiv', label: 'Equiv.', width: 78 })
  cols.push({ id: `${period}_aPct`,   period, group: 'activity', kind: 'aPct',   label: 'Percentage', width: 90 })

  cols.push({ id: `${period}_attRaw`, period, group: 'attendance', kind: 'attRaw', label: 'Raw Score', width: 86 })
  cols.push({ id: `${period}_attPct`, period, group: 'attendance', kind: 'attPct', label: 'Percentage', width: 90 })

  cols.push({ id: `${period}_recRaw`, period, group: 'recitation', kind: 'raw', field: 'recitation', maxKey: 'recitation', label: 'Raw Score', width: 86 })
  cols.push({ id: `${period}_recPct`, period, group: 'recitation', kind: 'recPct', label: 'Percentage', width: 90 })

  if (isLab) {
    cols.push({ id: `${period}_labRaw`,   period, group: 'laboratory', kind: 'raw',      field: 'laboratory', maxKey: 'lab', label: 'Raw Score', dateKey: 'lab', width: 86 })
    cols.push({ id: `${period}_labEquiv`, period, group: 'laboratory', kind: 'labEquiv', label: 'Transmuted Grades', width: 96 })
    cols.push({ id: `${period}_labPct`,   period, group: 'laboratory', kind: 'labPct',   label: 'Percentage', width: 90 })
  }

  cols.push({ id: `${period}_examRaw`,   period, group: 'majorExam', kind: 'raw',       field: 'majorExam', maxKey: 'exam', label: 'Raw Score', dateKey: 'exam', width: 86 })
  cols.push({ id: `${period}_examEquiv`, period, group: 'majorExam', kind: 'examEquiv', label: 'Transmuted Grades', width: 96 })
  cols.push({ id: `${period}_examPct`,   period, group: 'majorExam', kind: 'examPct',   label: 'Percentage', width: 90 })

  cols.push({ id: `${period}_grade`, period, group: 'grade', kind: 'grade', label: period === 'midterm' ? 'Midterm Grade' : 'Final Term Grade', width: 120 })
  return cols
}

// A solid dark divider column between the Midterm and Final Term blocks, matching the blue
// buffer column Excel uses to make the two halves of the sheet visually distinct at a glance.
const SEPARATOR_COL = { id: 'sep', kind: 'separator', period: 'sep', group: 'sep', width: 44 }

function collapseRuns(cols, keyFn) {
  const runs = []
  for (const c of cols) {
    const key = keyFn(c)
    const last = runs[runs.length - 1]
    if (last && last.key === key) last.span += 1
    else runs.push({ key, span: 1, sample: c })
  }
  return runs
}

// ── Small presentational pieces ─────────────────────────────────────────────
function ScoreInput({ value, max, field, period, rowIdx, locked, gridRef, onFocusRow, onChange, onBlur }) {
  if (!(max > 0)) return <span className={styles.scoreNa} />
  return (
    <input
      type="number" min="0" max={max} step="0.01"
      className={styles.scoreInput}
      value={value !== null && value !== undefined ? value : ''}
      readOnly={locked}
      data-rowidx={rowIdx} data-field={field} data-period={period}
      onChange={locked ? undefined : e => onChange(e.target.value)}
      onBlur={locked ? undefined : e => onBlur(e.target.value)}
      onClick={e => { e.stopPropagation(); onFocusRow?.() }}
      onKeyDown={e => {
        noArrows(e)
        if (!locked && e.key === 'Enter') {
          e.preventDefault()
          const next = gridRef.current?.querySelector(`input[data-rowidx="${rowIdx + 1}"][data-field="${field}"][data-period="${period}"]`)
          if (next) { next.focus(); onFocusRow?.(rowIdx + 1) }
        }
      }}
    />
  )
}

function ComputedCell({ children, danger, warn, bold }) {
  return (
    <span className={`${styles.computedValue} ${bold ? styles.computedBold : ''} ${danger ? styles.computedDanger : warn ? styles.computedWarn : ''}`}>
      {children}
    </span>
  )
}

export default function ComponentScoresPage({ classOfferingId, settings, onMaxesSaved, readOnly = false, onBack, classLabel }) {
  const [students, setStudents]   = useState([])
  const [loading, setLoading]     = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [selectedIdx, setSelectedIdx] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [zoom, setZoom] = useState(1)

  const gridRef     = useRef(null)
  const rowRefs      = useRef([])
  const filteredRef   = useRef([])

  // Ctrl+scroll zoom, matching Excel — a plain React onWheel can't reliably preventDefault()
  // (wheel listeners are passive by default), so this attaches a real DOM listener instead, which
  // is the only way to stop the browser's own page-zoom from also firing alongside ours.
  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    function handleWheel(e) {
      if (!e.ctrlKey) return
      e.preventDefault()
      const step = e.deltaY < 0 ? 0.1 : -0.1
      setZoom(z => {
        // Zooming out further than "the whole sheet, Final Term's last column included, fits
        // with no horizontal scroll left" is just wasted empty space — so the floor is whatever
        // zoom level exactly fits the sheet's real (unzoomed) width into the current viewport,
        // not a fixed percentage. el.scrollWidth already reflects the current `zoom` CSS value,
        // so dividing it back out by `z` recovers the true, zoom-independent content width.
        let minZoom = 0.2
        if (el.clientWidth > 0 && el.scrollWidth > 0 && z > 0) {
          const naturalWidth = el.scrollWidth / z
          minZoom = Math.max(0.2, Math.min(1, el.clientWidth / naturalWidth))
        }
        const next = Math.round((z + step) * 100) / 100
        return Math.min(2, Math.max(minZoom, next))
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [])

  useEffect(() => {
    if (!classOfferingId) { setStudents([]); return }
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    fetchActiveStudents(classOfferingId)
      .then(data => { if (!cancelled) { setStudents(data); setSelectedIdx(null) } })
      .catch(() => { if (!cancelled) setLoadError('Failed to load students.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId])

  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const isLab    = settings?.classType === 'lab'
  const isLocked = !!settings?.isLocked || readOnly

  const mid = usePeriodScoreSheet({ classOfferingId, period: 'midterm', students, settings, readOnly: isLocked, onMaxesSaved })
  const fin = usePeriodScoreSheet({ classOfferingId, period: 'final',   students, settings, readOnly: isLocked, onMaxesSaved })
  const periodHook = { midterm: mid, final: fin }

  // Paper gradesheets always come pre-ruled with a fixed number of rows regardless of how many
  // seats are actually filled — these display-only rows recreate that: no real student_id, never
  // sent to usePeriodScoreSheet (which only ever sees the real `students` array), never
  // save-able. Their score cells intentionally aren't rendered as inputs at all further down.
  const displayStudents = useMemo(() => {
    const padCount = TARGET_ROW_COUNT - students.length
    if (padCount <= 0) return students
    const placeholders = Array.from({ length: padCount }, (_, i) => ({
      studentId: `__placeholder_${i}`,
      studentNumber: '', firstName: '', middleName: '', lastName: '',
      isPlaceholder: true,
    }))
    return [...students, ...placeholders]
  }, [students])

  const _q = searchQuery.trim().toLowerCase()
  const filteredStudents = _q
    ? displayStudents.filter(s => {
        const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
        return name.includes(_q) || (s.studentNumber ?? '').toLowerCase().includes(_q)
      })
    : displayStudents
  filteredRef.current = filteredStudents

  const handleKeyDown = useCallback((e) => {
    const list = filteredRef.current
    if (list.length === 0) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0)) }
  }, [])

  const columns = useMemo(() => [
    ...IDENTITY_COLS,
    ...periodLeafColumns('midterm', isLab),
    SEPARATOR_COL,
    ...periodLeafColumns('final', isLab),
  ], [isLab])
  const gridTemplateColumns = useMemo(() => columns.map(c => `${c.width}px`).join(' '), [columns])

  // Left offset of every column (not just identity) relative to the row's own left edge — used
  // to position the merged date+label overlay for every column that has no date sub-row of its
  // own (Total Raw Score/Equiv./Percentage/Raw Score/etc.), matching the identity-column merge.
  const colLeft = useMemo(() => {
    const map = {}
    let acc = 0
    for (const c of columns) { map[c.id] = acc; acc += c.width }
    return map
  }, [columns])

  const periodRuns = useMemo(() => collapseRuns(columns, c => c.period ?? ''), [columns])

  // No./Student Name need to stay pinned to the left edge through rows 2-4 of the header too, not
  // just the student rows below — but a `position: sticky` element can't also be the
  // `position: absolute` box the old identity-merge trick relied on for spanning multiple row
  // heights. So rows 2-4 (group/date/label/max) split into a flex row instead: a sticky flex item
  // for No.+Student Name (stretched to the full header height by flex's own stretch behavior, no
  // absolute positioning needed), a plain flex item for Classification (scrolls away like any
  // other column), and the actual score grid as a third flex item — sized from this separate
  // "score columns only" set so its own gridTemplateColumns no longer reserves space for identity.
  const scoreColumns = useMemo(() => columns.slice(IDENTITY_COLS.length), [columns])
  const scoreGridTemplateColumns = useMemo(() => scoreColumns.map(c => `${c.width}px`).join(' '), [scoreColumns])
  const scoreColLeft = useMemo(() => {
    const map = {}
    let acc = 0
    for (const c of scoreColumns) { map[c.id] = acc; acc += c.width }
    return map
  }, [scoreColumns])
  const scoreGroupRuns = useMemo(() => collapseRuns(scoreColumns, c => `${c.period ?? ''}:${c.group ?? ''}`), [scoreColumns])

  if (!classOfferingId) return null

  return (
    <div className={styles.sheet}>

      {/* ── Top bar ── */}
      <div className={styles.topBar}>
        {onBack && (
          <button className={styles.backBtn} onClick={onBack}>
            <span className={styles.backArrow}>←</span> Back to Gradebook
          </button>
        )}
        {classLabel && <span className={styles.classLabel}>{classLabel}</span>}

        {settings ? (
          <span className={styles.settingsBadge}>
            {isLab ? 'Lab' : 'Non-Lab'} · Att {settings.weightAttendance}% · Qz {settings.weightQuizzes}% · Act {settings.weightActivities}% · Rec {settings.weightRecitation}%{isLab ? ` · Lab ${settings.weightLaboratory}%` : ''} · Exam {settings.weightMajorExam}%
          </span>
        ) : (
          <span className={styles.noSettingsBadge}>Configure Grading Settings first</span>
        )}

        {readOnly && <span className={styles.lockedBanner}>Archived class — read-only</span>}
        {!readOnly && isLocked && <span className={styles.lockedBanner}>Grades are locked — go to Settings to unlock</span>}
        {(mid.maxSaved || fin.maxSaved) && <span className={styles.savedChip}>✓ Max scores saved</span>}
        {(mid.autoSaving || fin.autoSaving) && <span className={styles.autoSavingChip}>Saving…</span>}
        {(mid.saved || fin.saved) && <span className={styles.savedChip}>✓ Saved</span>}
        {(mid.notifyNote || fin.notifyNote) && <span className={styles.notifyResultNote}>{mid.notifyNote || fin.notifyNote}</span>}
        {(mid.error || fin.error) && <span className={styles.errorChip}>{mid.error || fin.error}</span>}

        {zoom !== 1 && (
          <button className={styles.zoomBadge} onClick={() => setZoom(1)} title="Reset zoom">
            {Math.round(zoom * 100)}% ↺
          </button>
        )}
      </div>

      {/* ── Sheet ── */}
      <div
        ref={gridRef}
        className={styles.gridWrap}
        style={{ zoom }}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => gridRef.current?.focus()}
      >
        {loading ? (
          <SkeletonRows />
        ) : loadError ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyTitle}>{loadError}</span>
          </div>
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
            <div className={styles.stickyHeaderGroup}>

              {/* Row 1 — period super-header. The blank space above the identity columns (no
                  "MIDTERM"/"FINAL TERM" text applies there) doubles as the search box's home
                  instead of sitting empty — sticky-left like the identity block right below it,
                  so it stays reachable regardless of horizontal scroll position. */}
              <div className={styles.periodRow} style={{ gridTemplateColumns }}>
                {/* No. → search icon, Student Name → the actual input, each sticky-left at the
                    same offset as its own column's sticky block right below it. */}
                <div
                  className={`${styles.periodCell} ${styles.idHeaderSpacer} ${styles.bodyStickyCol}`}
                  style={{ gridColumn: `span 1`, left: IDENTITY_LEFT.no }}
                >
                  <span className={styles.searchIconWrap}><SearchIcon /></span>
                </div>
                <div
                  className={`${styles.periodCell} ${styles.idHeaderSpacer} ${styles.bodyStickyCol}`}
                  style={{ gridColumn: `span 1`, left: IDENTITY_LEFT.name }}
                >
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
                {/* Classification — no text of its own here, but shares the "MIDTERM" band's
                    background so the two read as one continuous colored strip instead of a plain
                    white gap sitting right before it. */}
                <div className={`${styles.periodCell} ${styles.periodCellActive}`} style={{ gridColumn: `span 1` }} />

                {periodRuns.filter(r => r.key).map(r => (
                  r.key === 'sep' ? (
                    <div key={r.sample.id + '_p'} className={styles.sepCell} style={{ gridColumn: `span ${r.span}` }} />
                  ) : (
                    <div
                      key={r.sample.id + '_p'}
                      className={`${styles.periodCell} ${styles.periodCellActive}`}
                      style={{ gridColumn: `span ${r.span}` }}
                    >
                      <span className={styles.periodRepeatText}>
                        {repeatedPeriodLabel(r.key === 'midterm' ? 'MIDTERM' : 'FINAL TERM')}
                      </span>
                    </div>
                  )
                ))}
              </div>

              {/* Rows 2-4, as a flex row: a sticky block for No.+Student Name (stays put during
                  horizontal scroll, same as the student rows below), a plain Classification box
                  (scrolls away like any other column), then the actual score header grid. Matches
                  Excel's B3:B6/C3:C6/D3:D6 starting at the same row "Quizzes" starts on — this
                  whole flex row sits below the decorative "MIDTERM"/"FINAL TERM" row above it. */}
              <div className={styles.identityMergeWrap}>
                <div className={styles.stickyIdBlock} style={{ width: IDENTITY_LEFT.classification }}>
                  <div className={styles.idHeaderBox} style={{ width: IDENTITY_COLS[0].width }}>{IDENTITY_COLS[0].label}</div>
                  <div className={styles.idHeaderBox} style={{ width: IDENTITY_COLS[1].width }}>{IDENTITY_COLS[1].label}</div>
                </div>
                <div className={`${styles.idHeaderBox} ${styles.idHeaderBoxTan}`} style={{ width: IDENTITY_COLS[2].width }}>
                  {IDENTITY_COLS[2].label}
                </div>

                <div className={styles.scoreHeaderCol}>
                  {/* Row 2 — color-banded group header. Grade columns render a blank spacer —
                      their label shows once via the full-height .gradeHeaderOverlay instead. */}
                  <div className={styles.groupRow} style={{ gridTemplateColumns: scoreGridTemplateColumns }}>
                    {scoreGroupRuns.map(r => {
                      const c = r.sample
                      if (c.kind === 'separator') {
                        return <div key={c.id + '_g'} className={styles.sepCell} style={{ gridColumn: `span ${r.span}` }} />
                      }
                      if (c.group === 'grade') {
                        return <div key={c.id + '_g'} className={`${styles.groupCell} ${styles.idHeaderSpacer}`} style={{ gridColumn: `span ${r.span}` }} />
                      }
                      return (
                        <div
                          key={c.id + '_g'}
                          className={styles.groupCell}
                          style={{ gridColumn: `span ${r.span}` }}
                        >
                          {GROUP_LABEL[c.group]}
                        </div>
                      )
                    })}
                  </div>

                  {/* Rows 3 (date) + 3b (item label): only Q1-Q5/A1-A5 genuinely use both — a
                      distinct date on top, "Q1" below, with the row border between them. Every
                      other column (Total Raw Score/Equiv./Percentage/Raw Score/etc.) has nothing
                      to put in two separate rows, so it gets ONE merged box instead (below),
                      spanning both rows with its label centered — matching Excel's real
                      behaviour (those columns are actually row-spanning merges there too, not
                      two stacked cells) instead of showing the same label twice. */}
                  <div className={styles.dateLabelWrap}>
                    <div className={styles.dateRow} style={{ gridTemplateColumns: scoreGridTemplateColumns }}>
                      {scoreColumns.map(c => {
                        if (c.kind === 'separator') return <div key={c.id + '_d'} className={styles.sepCell} />
                        if (!c.dateKey) return <div key={c.id + '_d'} className={`${styles.itemCell} ${styles.idHeaderSpacer}`} />
                        const hook = periodHook[c.period]
                        return (
                          <div key={c.id + '_d'} className={styles.itemCell}>
                            <input
                              type="text"
                              className={styles.dateInput}
                              maxLength={12}
                              placeholder="MM-DD"
                              value={hook.dates[c.dateKey] ?? ''}
                              disabled={!settings}
                              readOnly={isLocked}
                              onChange={e => hook.setDates(prev => ({ ...prev, [c.dateKey]: e.target.value }))}
                              onBlur={hook.saveHeaderSettings}
                              onClick={e => e.stopPropagation()}
                              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); hook.saveHeaderSettings() } }}
                            />
                          </div>
                        )
                      })}
                    </div>

                    <div className={styles.labelRow} style={{ gridTemplateColumns: scoreGridTemplateColumns }}>
                      {scoreColumns.map(c => {
                        if (c.kind === 'separator') return <div key={c.id + '_l'} className={styles.sepCell} />
                        if (!c.dateKey) return <div key={c.id + '_l'} className={`${styles.itemCell} ${styles.idHeaderSpacer}`} />
                        return (
                          <div key={c.id + '_l'} className={styles.itemCell}>
                            <span className={styles.itemLabel}>{c.label}</span>
                          </div>
                        )
                      })}
                    </div>

                    {scoreColumns.filter(c => !c.dateKey && c.kind !== 'grade' && c.kind !== 'separator').map(c => (
                      <div
                        key={c.id + '_mrg'}
                        className={`${styles.itemMergeOverlay} ${colBg(c.kind)} ${BLUE_KINDS.has(c.kind) ? styles.itemMergeOverlayBold : ''}`}
                        style={{ left: scoreColLeft[c.id], width: c.width }}
                      >
                        {c.label}
                      </div>
                    ))}
                  </div>

                  {/* Row 4 — editable max-score row */}
                  <div className={styles.maxRow} style={{ gridTemplateColumns: scoreGridTemplateColumns }}>
                    {scoreColumns.map(c => {
                      if (c.kind === 'separator') return <div key={c.id + '_m'} className={styles.sepCell} />
                      const hook = periodHook[c.period]
                      if (c.kind !== 'raw') {
                        const val = maxRowComputed(c.kind, hook.localMaxes, settings)
                        return (
                          <div key={c.id + '_m'} className={`${styles.maxCellBlank} ${colBg(c.kind)}`}>
                            {val !== null && (
                              <span className={`${styles.maxComputedValue} ${BLUE_KINDS.has(c.kind) ? styles.maxComputedValueBold : ''}`}>
                                {val}
                              </span>
                            )}
                          </div>
                        )
                      }
                      const maxKey = c.maxKey ?? c.field
                      return (
                        <div key={c.id + '_m'} className={styles.maxCell}>
                          <input
                            type="number"
                            className={styles.maxCellInput}
                            min="0" step="1"
                            value={hook.localMaxes[maxKey] || ''}
                            placeholder=""
                            disabled={!settings}
                            readOnly={isLocked}
                            onChange={e => hook.setLocalMaxes(prev => ({ ...prev, [maxKey]: e.target.value === '' ? 0 : Number(e.target.value) }))}
                            onBlur={hook.saveHeaderSettings}
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => { noArrows(e); if (e.key === 'Enter') { e.preventDefault(); hook.saveHeaderSettings() } }}
                          />
                        </div>
                      )
                    })}
                  </div>

                  {/* Grade column headers — full-height merge matching Excel's
                      AG3:AG6/BI3:BI6 (one solid green box, not four stacked boxes). */}
                  {scoreColumns.filter(c => c.kind === 'grade').map(c => (
                    <div
                      key={c.id + '_gradeOverlay'}
                      className={styles.gradeHeaderOverlay}
                      style={{ left: scoreColLeft[c.id], width: c.width }}
                    >
                      {c.label}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* ── Student rows ── */}
            {filteredStudents.map((s, i) => {
              const isSelected = selectedIdx === i
              const midSc  = s.isPlaceholder ? ZERO_SCORE : (mid.scoreMap[s.studentId] ?? {})
              const finSc  = s.isPlaceholder ? ZERO_SCORE : (fin.scoreMap[s.studentId] ?? {})
              // undefined (not 0) so the Attendance Raw Score cell displays blank like Quiz/
              // Activity — computeComponentBreakdown still resolves it to 0 either way (`?? 0`
              // below), so Percentage/Grade come out identical to a real zero-attendance row.
              const midAtt = s.isPlaceholder ? undefined : mid.attPcts[s.studentId]
              const finAtt = s.isPlaceholder ? undefined : fin.attPcts[s.studentId]
              const midB = mid.effectiveSettings ? computeComponentBreakdown(midSc, midAtt ?? 0, mid.effectiveSettings) : null
              const finB = fin.effectiveSettings ? computeComponentBreakdown(finSc, finAtt ?? 0, fin.effectiveSettings) : null
              const byPeriod = {
                midterm: { sc: midSc, att: midAtt, b: midB },
                final:   { sc: finSc, att: finAtt, b: finB },
              }

              return (
                <div
                  key={s.studentId}
                  ref={el => { rowRefs.current[i] = el }}
                  className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                  style={{ gridTemplateColumns }}
                  onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                >
                  {columns.map(c => {
                    if (c.kind === 'idx') {
                      return (
                        <span key={c.id} className={`${styles.colIdx} ${styles.idSticky} ${styles.bodyStickyCol}`} style={{ left: IDENTITY_LEFT.no }}>
                          <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>{i + 1}</span>
                        </span>
                      )
                    }
                    if (c.kind === 'name') {
                      return (
                        <span
                          key={c.id} className={`${styles.studentName} ${styles.idSticky} ${styles.bodyStickyCol}`} style={{ left: IDENTITY_LEFT.name }}
                          title={s.isPlaceholder ? undefined : `${s.studentNumber ?? ''} — ${fullName(s)}`}
                        >
                          {s.isPlaceholder ? '' : fullName(s)}
                        </span>
                      )
                    }
                    if (c.kind === 'classification') {
                      return (
                        <span key={c.id} className={`${styles.classificationCell} ${styles.idSticky} ${styles.idStickyLast}`} style={{ left: IDENTITY_LEFT.classification }}>
                          {isLab ? 'Lab' : 'Non-Lab'}
                        </span>
                      )
                    }
                    if (c.kind === 'separator') return <span key={c.id} className={styles.sepCell} />

                    const { sc, att, b } = byPeriod[c.period]

                    if (c.kind === 'raw') {
                      // Placeholder rows are display-only — never a real input to type into,
                      // even though the Total/Equiv/Percentage columns beside it still compute
                      // from ZERO_SCORE so this row shows the same "all-zero" numbers a real
                      // student would if they were scored zero across the board.
                      if (s.isPlaceholder) return <div key={c.id} className={styles.scoreCell} />
                      const maxKey = c.maxKey ?? c.field
                      const hook = periodHook[c.period]
                      const max = hook.localMaxes[maxKey] || 0
                      return (
                        <div key={c.id} className={styles.scoreCell}>
                          <ScoreInput
                            value={sc[c.field]} max={max} field={c.field} period={c.period} rowIdx={i}
                            locked={isLocked} gridRef={gridRef}
                            onFocusRow={idx => setSelectedIdx(idx ?? i)}
                            onChange={v => hook.updateScore(s.studentId, c.field, v)}
                            onBlur={v => hook.blurScore(s.studentId, c.field, v, max)}
                          />
                        </div>
                      )
                    }
                    if (c.kind === 'qTotal') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{b ? fmtTotal(b.qTotalScore, b.qTotalMax) : '—'}</ComputedCell></div>
                    if (c.kind === 'qEquiv') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{fmt2(b?.qEquiv)}</ComputedCell></div>
                    if (c.kind === 'qPct')   return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.qWt)}</ComputedCell></div>
                    if (c.kind === 'aTotal') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{b ? fmtTotal(b.aTotalScore, b.aTotalMax) : '—'}</ComputedCell></div>
                    if (c.kind === 'aEquiv') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{fmt2(b?.aEquiv)}</ComputedCell></div>
                    if (c.kind === 'aPct')   return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.aWt)}</ComputedCell></div>
                    if (c.kind === 'attRaw') return <div key={c.id} className={styles.scoreCell}><ComputedCell danger={att !== undefined && att <= 40} warn={att !== undefined && att > 40 && att < 70}>{att !== undefined ? att.toFixed(1) : '—'}</ComputedCell></div>
                    if (c.kind === 'attPct') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.attWt)}</ComputedCell></div>
                    if (c.kind === 'recPct') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.rWt)}</ComputedCell></div>
                    if (c.kind === 'labEquiv') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{fmt2(b?.lEquiv)}</ComputedCell></div>
                    if (c.kind === 'labPct')   return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.lWt)}</ComputedCell></div>
                    if (c.kind === 'examEquiv') return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell>{fmt2(b?.eEquiv)}</ComputedCell></div>
                    if (c.kind === 'examPct')   return <div key={c.id} className={`${styles.scoreCell} ${colBg(c.kind)}`}><ComputedCell bold>{fmt2(b?.eWt)}</ComputedCell></div>
                    if (c.kind === 'grade') {
                      // Display-only floor matching the school's Excel convention: nothing below
                      // 60 is ever shown as-is on this sheet, whether Midterm or Final Term. The
                      // real computed value (b.termGrade) is untouched — this doesn't change what
                      // gets saved, posted in Finalize Grades, or shown in Final Grade/SOG.
                      const g = b?.termGrade
                      const displayG = g != null ? Math.max(60, g) : null
                      return (
                        <div key={c.id} className={styles.gradeCell} style={displayG != null ? { background: gradeBg(displayG).bg } : undefined}>
                          {displayG != null
                            ? <span className={styles.gradeValue} style={{ color: gradeColor(displayG) }}>{displayG.toFixed(2)}</span>
                            : <span className={styles.gradeNa}>—</span>}
                        </div>
                      )
                    }
                    return null
                  })}
                </div>
              )
            })}

          </>
        )}
      </div>
    </div>
  )
}
