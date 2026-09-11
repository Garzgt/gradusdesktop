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
// No. and Student Name live in their own always-visible, never-horizontally-scrolled pane (see
// the frozen/scroll split in the component below) — everything else, Classification included,
// scrolls together as one unit. Excel's broken "delivery mode" Y:Z columns (literal #REF!
// formulas in the template) are intentionally not reproduced — see
// Rules/Desktop/teacher/Blank-GradeSheet-Implementation.md section 8-9.
const FROZEN_COLS = [
  { id: 'no',   kind: 'idx',  label: 'No.',          width: 48 },
  { id: 'name', kind: 'name', label: 'Student Name', width: 260 },
]
const FROZEN_WIDTH = FROZEN_COLS.reduce((s, c) => s + c.width, 0)

const CLASSIFICATION_COL = { id: 'classification', kind: 'classification', label: 'Classification', width: 110 }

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

// Matches .row's min-height in module.css — Up/Down steps by exactly one row.
const ROW_HEIGHT = 44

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
// Excel-like: a single click only selects the row (bubbles up to the row's own onClick, same as
// clicking blank space in it) — you have to double-click a score cell to actually start typing.
// isEditing/onStartEdit/onStopEdit/onAdvance are owned by the parent (editingCell state) since
// which cell is being edited has to survive this component unmounting/remounting on every render.
function ScoreInput({ value, max, field, period, rowIdx, locked, isEditing, onStartEdit, onStopEdit, onAdvance, onChange, onBlur }) {
  if (!(max > 0)) return <span className={styles.scoreNa} />

  const inputRef = useRef(null)
  useEffect(() => {
    if (isEditing && inputRef.current) { inputRef.current.focus(); inputRef.current.select() }
  }, [isEditing])

  if (!isEditing) {
    return (
      <span
        className={styles.scoreInput}
        onDoubleClick={e => { e.stopPropagation(); if (!locked) onStartEdit?.() }}
      >
        {value !== null && value !== undefined ? value : ''}
      </span>
    )
  }

  return (
    <input
      ref={inputRef}
      type="number" min="0" max={max} step="0.01"
      className={styles.scoreInput}
      value={value !== null && value !== undefined ? value : ''}
      readOnly={locked}
      data-rowidx={rowIdx} data-field={field} data-period={period}
      onChange={locked ? undefined : e => onChange(e.target.value)}
      onBlur={locked ? undefined : e => { onBlur(e.target.value); onStopEdit?.() }}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        noArrows(e)
        if (!locked && e.key === 'Enter') {
          e.preventDefault()
          // Blur explicitly, while the input is still normally mounted, so onBlur (the actual
          // save trigger) fires reliably — relying on the browser to fire blur as a side effect of
          // React unmounting this input (once onAdvance flips isEditing to false) turned out not
          // to happen consistently, which is why Enter looked like it wasn't saving at all.
          e.target.blur()
          onAdvance?.()
        }
        else if (e.key === 'Escape') { e.preventDefault(); e.target.blur() }
      }}
    />
  )
}

// Same double-click-to-edit idea as ScoreInput, applied to the Max Score header row.
function MaxScoreInput({ value, disabled, locked, isEditing, onStartEdit, onStopEdit, onChange, onBlur }) {
  const inputRef = useRef(null)
  useEffect(() => {
    if (isEditing && inputRef.current) { inputRef.current.focus(); inputRef.current.select() }
  }, [isEditing])

  if (!isEditing) {
    return (
      <span
        className={styles.maxCellInput}
        onDoubleClick={e => { e.stopPropagation(); if (!disabled && !locked) onStartEdit?.() }}
      >
        {/* A truly empty span has no line box at all, so an unset max score collapsed this
            row's height until a value gave it something to render (this comment was fixed) —   keeps the line
            box (and the row's height) the same whether or not a max is set. */}
        {value || ' '}
      </span>
    )
  }

  return (
    <input
      ref={inputRef}
      type="number"
      className={styles.maxCellInput}
      min="0" step="1"
      value={value || ''}
      placeholder=""
      disabled={disabled}
      readOnly={locked}
      onChange={onChange}
      onBlur={e => { onBlur(e); onStopEdit?.() }}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        noArrows(e)
        if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.target.blur() }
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
  // `${period}:${field}:${rowIdx}` of whichever single score cell is currently in edit mode, or
  // null — Excel-style double-click-to-edit, single click just selects the row.
  const [editingCell, setEditingCell] = useState(null)
  // `${period}:${maxKey}` of whichever Max Score header cell is currently in edit mode — same
  // double-click-to-edit idea, just without any row/selection concept to go with it.
  const [editingMaxCell, setEditingMaxCell] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [zoom, setZoom] = useState(1)

  const gridRef        = useRef(null)
  const rowRefs         = useRef([])
  const filteredRef      = useRef([])
  const scrollHeaderRef = useRef(null)
  const scrollBodyRef   = useRef(null)
  const frozenBodyRef   = useRef(null)

  // scrollBodyPaneOuter is the ONE real scroll surface — both scrollbars live there, sized to
  // the viewport (not to the full 70-row content), so the horizontal scrollbar is reachable right
  // away instead of only appearing after scrolling all the way to the bottom. The header's
  // horizontal position and the frozen pane's vertical position are both plain non-scrolling divs
  // whose scrollLeft/scrollTop are driven programmatically from this one real scroll, rather than
  // being separate scroll containers a browser might reposition independently.
  useEffect(() => {
    const body = scrollBodyRef.current
    const header = scrollHeaderRef.current
    const frozenBody = frozenBodyRef.current
    if (!body) return
    function onScroll() {
      if (header) header.scrollLeft = body.scrollLeft
      if (frozenBody) frozenBody.scrollTop = body.scrollTop
    }
    body.addEventListener('scroll', onScroll)
    return () => body.removeEventListener('scroll', onScroll)
    // Re-run once the grid actually mounts — the sheet renders a loading/empty state first, so on
    // the very first mount these refs are still null and the effect would otherwise give up for
    // good (empty deps only fire once, before the real grid with these refs ever exists).
  }, [loading, loadError, students.length, searchQuery])

  // Auto-focus the grid once it's actually rendered — without this, arrow-key scrolling/row
  // navigation silently does nothing until the teacher clicks a row first (a click is what
  // normally calls gridRef.current.focus()), since a tabIndex div with no focus never receives
  // keydown events at all.
  useEffect(() => {
    if (!loading && !loadError && students.length > 0) gridRef.current?.focus()
  }, [loading, loadError, students.length])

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
        // zoom level exactly fits the sheet's real (unzoomed) width into the current viewport.
        // Both el and the scroll pane are inside the zoomed subtree, so their measured
        // scrollWidth/clientWidth already reflect the current `zoom` CSS value — dividing back
        // out by `z` recovers the true, zoom-independent widths.
        let minZoom = 0.2
        const scrollEl = scrollBodyRef.current
        if (el.clientWidth > 0 && scrollEl && scrollEl.scrollWidth > 0 && z > 0) {
          const naturalTotalWidth = FROZEN_WIDTH + scrollEl.scrollWidth / z
          const naturalViewportWidth = el.clientWidth / z
          minZoom = Math.max(0.2, Math.min(1, naturalViewportWidth / naturalTotalWidth))
        }
        const next = Math.round((z + step) * 100) / 100
        return Math.min(2, Math.max(minZoom, next))
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [])

  // Click-hold-and-drag panning, both axes — like grabbing the sheet with a hand tool. Distance
  // (not time) is what promotes a mousedown into an actual drag, so a normal quick click still
  // just selects a row/cell as before. Listens on window for move/up so dragging past the grid's
  // edge (or releasing outside it) doesn't get stuck mid-drag.
  const zoomRef = useRef(zoom)
  useEffect(() => { zoomRef.current = zoom }, [zoom])

  useEffect(() => {
    const el = gridRef.current
    const body = scrollBodyRef.current
    if (!el || !body) return
    const DRAG_THRESHOLD = 4
    const drag = { down: false, dragging: false, startX: 0, startY: 0, startLeft: 0, startTop: 0 }

    function onMouseDown(e) {
      if (e.button !== 0 || e.target.tagName === 'INPUT') return
      drag.down = true
      drag.dragging = false
      drag.startX = e.clientX
      drag.startY = e.clientY
      drag.startLeft = body.scrollLeft
      drag.startTop = body.scrollTop
    }
    function onMouseMove(e) {
      if (!drag.down) return
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      if (!drag.dragging && (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD)) {
        drag.dragging = true
        el.classList.add(styles.dragging)
      }
      if (drag.dragging) {
        e.preventDefault()
        // el is inside the zoomed subtree, but scrollLeft/scrollTop are in that subtree's own
        // (unzoomed) local pixel space — dividing the raw screen-pixel mouse delta by the current
        // zoom keeps the content glued to the cursor instead of drifting at non-100% zoom.
        const z = zoomRef.current || 1
        body.scrollLeft = drag.startLeft - dx / z
        body.scrollTop = drag.startTop - dy / z
      }
    }
    function onMouseUp() {
      if (drag.dragging) {
        // Swallow the click a real drag would otherwise end with, so releasing the mouse doesn't
        // also select whatever row/cell happens to be under the cursor.
        window.addEventListener('click', suppressClick, { capture: true, once: true })
      }
      drag.down = false
      drag.dragging = false
      el.classList.remove(styles.dragging)
    }
    function suppressClick(e) { e.stopPropagation(); e.preventDefault() }

    el.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      el.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [loading, loadError, students.length, searchQuery])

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

  // rowRefs points at the score pane's rows (inside scrollBodyRef), not the frozen pane's — that
  // way scrollIntoView's own "nearest scrolling ancestor" search lands on scrollBodyRef.current,
  // the one real scroll surface, and the frozen pane + header follow along via the existing
  // scroll-sync effect instead of scrolling independently out of sync.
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
  // While searching, placeholders never match — only real students show, so a search that narrows
  // to one student shows exactly that one row, not padded out with blank paper-ruling rows too.
  const filteredStudents = _q
    ? displayStudents.filter(s => {
        if (s.isPlaceholder) return false
        const name = [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ').toLowerCase()
        return name.includes(_q) || (s.studentNumber ?? '').toLowerCase().includes(_q)
      })
    : displayStudents
  filteredRef.current = filteredStudents

  // Everything except No./Student Name — Classification, the separator, and both periods' full
  // column sets — lives in the horizontally-scrolling pane.
  const scrollColumns = useMemo(() => [
    CLASSIFICATION_COL,
    ...periodLeafColumns('midterm', isLab),
    SEPARATOR_COL,
    ...periodLeafColumns('final', isLab),
  ], [isLab])
  const scrollGridTemplateColumns = useMemo(() => scrollColumns.map(c => `${c.width}px`).join(' '), [scrollColumns])
  const frozenGridTemplateColumns = FROZEN_COLS.map(c => `${c.width}px`).join(' ')

  const scoreColLeft = useMemo(() => {
    const map = {}
    let acc = 0
    for (const c of scrollColumns) { map[c.id] = acc; acc += c.width }
    return map
  }, [scrollColumns])

  const periodRuns = useMemo(() => collapseRuns(scrollColumns, c => c.period ?? ''), [scrollColumns])
  const scoreGroupRuns = useMemo(() => collapseRuns(scrollColumns, c => `${c.period ?? ''}:${c.group ?? ''}`), [scrollColumns])

  // Column left-edges in order, e.g. [0, 44, 130, ...] — Left/Right jumps to the next one in
  // either direction instead of panning by a fixed pixel amount, so one press = one column.
  const columnBoundaries = useMemo(() => scrollColumns.map(c => scoreColLeft[c.id]), [scrollColumns, scoreColLeft])

  const handleKeyDown = useCallback((e) => {
    const list = filteredRef.current
    if (list.length === 0) return
    // Plain panning, same as Left/Right below — not row selection. Selecting-and-scrollIntoView
    // used to jump straight to whichever row became selected, which read as "jumping between
    // students" instead of an actual scroll; ROW_HEIGHT-per-press matches how Left/Right steps by
    // one column instead of a fixed pixel amount.
    if (e.target === gridRef.current && e.key === 'ArrowDown') { e.preventDefault(); scrollBodyRef.current?.scrollBy({ top: ROW_HEIGHT, behavior: 'auto' }) }
    else if (e.target === gridRef.current && e.key === 'ArrowUp') { e.preventDefault(); scrollBodyRef.current?.scrollBy({ top: -ROW_HEIGHT, behavior: 'auto' }) }
    // Only pan the sheet when the grid wrapper itself has focus — if a score/date input is
    // focused, e.target is that input, and Left/Right should move its text cursor as normal.
    else if (e.target === gridRef.current && e.key === 'ArrowLeft') {
      e.preventDefault()
      const el = scrollBodyRef.current
      if (!el) return
      const prev = [...columnBoundaries].reverse().find(b => b < el.scrollLeft - 1)
      el.scrollLeft = prev ?? 0
    }
    else if (e.target === gridRef.current && e.key === 'ArrowRight') {
      e.preventDefault()
      const el = scrollBodyRef.current
      if (!el) return
      const next = columnBoundaries.find(b => b > el.scrollLeft + 1)
      if (next !== undefined) el.scrollLeft = next
    }
  }, [columnBoundaries])

  if (!classOfferingId) return null

  return (
    <div className={styles.sheet}>

      {/* ── Top bar ── */}
      <div className={styles.topBar}>
        {onBack && (
          <button className={styles.backBtn} onClick={onBack}>
            <span className={styles.backArrow}>←</span> Back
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
        {(mid.autoSaving || fin.autoSaving) && <span className={styles.autoSavingChip}>Saving…</span>}
        {(mid.saved || fin.saved || mid.maxSaved || fin.maxSaved) && <span className={styles.savedChip}>✓ Saved</span>}
        {(mid.notifyNote || fin.notifyNote) && <span className={styles.notifyResultNote}>{mid.notifyNote || fin.notifyNote}</span>}
        {(mid.error || fin.error) && <span className={styles.errorChip}>{mid.error || fin.error}</span>}

        {zoom !== 1 && (
          <button className={styles.zoomBadge} onClick={() => setZoom(1)} title="Reset zoom">
            {Math.round(zoom * 100)}% ↺
          </button>
        )}
      </div>

      {/* ── Sheet ── */}
      <div ref={gridRef} className={styles.gridWrap} style={{ zoom }} tabIndex={0} onKeyDown={handleKeyDown}>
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
            {/* ── Header section — its own row, sticky as a whole against the page's real
                vertical scroll (no nested-scroll-container ambiguity, since neither
                .headerSection nor .frozenHeaderPane set any overflow of their own). ── */}
            <div className={styles.headerSection}>
              <div className={styles.frozenHeaderPane} style={{ width: FROZEN_WIDTH }}>
                {/* No. → search icon, Student Name → the actual input */}
                <div className={styles.frozenPeriodRow} style={{ gridTemplateColumns: frozenGridTemplateColumns }}>
                  <div className={`${styles.periodCell} ${styles.idHeaderSpacer}`}>
                    <span className={styles.searchIconWrap}><SearchIcon /></span>
                  </div>
                  <div className={`${styles.periodCell} ${styles.idHeaderSpacer}`} style={{ borderRight: '3px solid rgba(30, 58, 138, 0.6)' }}>
                    <div className={styles.searchWrap}>
                      <input
                        type="text"
                        className={styles.searchInput}
                        placeholder="Search student…"
                        value={searchQuery}
                        onChange={e => { setSearchQuery(e.target.value); setSelectedIdx(null); setEditingCell(null) }}
                      />
                      {searchQuery && (
                        // editingCell is keyed by row INDEX, which stops meaning the same student
                        // the instant the filtered list's size/order changes — without clearing it
                        // here, a cell left mid-edit re-attaches to whatever real student happens
                        // to land on that same index once the unfiltered list is back.
                        <button className={styles.searchClear} onClick={() => { setSearchQuery(''); setSelectedIdx(null); setEditingCell(null) }}>×</button>
                      )}
                    </div>
                  </div>
                </div>
                <div className={styles.frozenIdBlock}>
                  <div className={styles.idHeaderBox} style={{ width: FROZEN_COLS[0].width }}>{FROZEN_COLS[0].label}</div>
                  <div className={styles.idHeaderBox} style={{ width: FROZEN_COLS[1].width, borderRight: '3px solid rgba(30, 58, 138, 0.6)' }}>{FROZEN_COLS[1].label}</div>
                </div>
              </div>

              <div ref={scrollHeaderRef} className={styles.scrollHeaderPaneOuter}>
                <div className={styles.scrollHeaderPaneInner}>
                  {/* Row 1 — period super-header. Classification shares the "MIDTERM" band's
                      background so the two read as one continuous colored strip. */}
                  <div className={styles.periodRow} style={{ gridTemplateColumns: scrollGridTemplateColumns }}>
                    {periodRuns.map(r => (
                      r.key === 'sep' ? (
                        <div key={r.sample.id + '_p'} className={styles.sepCell} style={{ gridColumn: `span ${r.span}` }} />
                      ) : (
                        <div
                          key={r.sample.id + '_p'}
                          className={`${styles.periodCell} ${styles.periodCellActive}`}
                          style={{ gridColumn: `span ${r.span}` }}
                        >
                          {r.key && (
                            <span className={styles.periodRepeatText}>
                              {repeatedPeriodLabel(r.key === 'midterm' ? 'MIDTERM' : 'FINAL TERM')}
                            </span>
                          )}
                        </div>
                      )
                    ))}
                  </div>

                  <div className={styles.scoreHeaderCol}>
                    {/* Row 2 — color-banded group header. Grade columns render a blank spacer —
                        their label shows once via the full-height .gradeHeaderOverlay instead. */}
                    <div className={styles.groupRow} style={{ gridTemplateColumns: scrollGridTemplateColumns }}>
                      {scoreGroupRuns.map(r => {
                        const c = r.sample
                        if (c.kind === 'separator') {
                          return <div key={c.id + '_g'} className={styles.sepCell} style={{ gridColumn: `span ${r.span}` }} />
                        }
                        if (!c.period || c.group === 'grade') {
                          return <div key={c.id + '_g'} className={`${styles.groupCell} ${styles.idHeaderSpacer}`} style={{ gridColumn: `span ${r.span}` }} />
                        }
                        return (
                          <div key={c.id + '_g'} className={styles.groupCell} style={{ gridColumn: `span ${r.span}` }}>
                            {GROUP_LABEL[c.group]}
                          </div>
                        )
                      })}
                    </div>

                    {/* Rows 3 (date) + 3b (item label): only Q1-Q5/A1-A5 genuinely use both — a
                        distinct date on top, "Q1" below, with the row border between them. Every
                        other column (Total Raw Score/Equiv./Percentage/Raw Score/etc.) has nothing
                        to put in two separate rows, so it gets ONE merged box instead, spanning
                        both rows with its label centered. Classification is handled separately,
                        further down, as a full-height merge like the grade columns. */}
                    <div className={styles.dateLabelWrap}>
                      <div className={styles.dateRow} style={{ gridTemplateColumns: scrollGridTemplateColumns }}>
                        {scrollColumns.map(c => {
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

                      <div className={styles.labelRow} style={{ gridTemplateColumns: scrollGridTemplateColumns }}>
                        {scrollColumns.map(c => {
                          if (c.kind === 'separator') return <div key={c.id + '_l'} className={styles.sepCell} />
                          if (!c.dateKey) return <div key={c.id + '_l'} className={`${styles.itemCell} ${styles.idHeaderSpacer}`} />
                          return (
                            <div key={c.id + '_l'} className={styles.itemCell}>
                              <span className={styles.itemLabel}>{c.label}</span>
                            </div>
                          )
                        })}
                      </div>

                      {scrollColumns.filter(c => c.period && !c.dateKey && c.kind !== 'grade' && c.kind !== 'separator').map(c => (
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
                    <div className={styles.maxRow} style={{ gridTemplateColumns: scrollGridTemplateColumns }}>
                      {scrollColumns.map(c => {
                        if (c.kind === 'separator') return <div key={c.id + '_m'} className={styles.sepCell} />
                        if (c.kind === 'classification') return <div key={c.id + '_m'} className={styles.maxCellBlank} />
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
                        const maxCellKey = `${c.period}:${maxKey}`
                        return (
                          <div key={c.id + '_m'} className={styles.maxCell}>
                            <MaxScoreInput
                              value={hook.localMaxes[maxKey]}
                              disabled={!settings}
                              locked={isLocked}
                              isEditing={editingMaxCell === maxCellKey}
                              onStartEdit={() => setEditingMaxCell(maxCellKey)}
                              onStopEdit={() => setEditingMaxCell(null)}
                              onChange={e => hook.setLocalMaxes(prev => ({ ...prev, [maxKey]: e.target.value === '' ? 0 : Number(e.target.value) }))}
                              onBlur={hook.saveHeaderSettings}
                            />
                          </div>
                        )
                      })}
                    </div>

                    {/* Classification's own merged label — full-height like the grade columns
                        below, spanning group+date+label+max rows (not just date+label), since
                        it's a single merged column with no per-row content of its own. */}
                    <div
                      className={styles.gradeHeaderOverlay}
                      style={{ left: scoreColLeft.classification, width: CLASSIFICATION_COL.width, background: '#fde68a' }}
                    >
                      {CLASSIFICATION_COL.label}
                    </div>

                    {/* Grade column headers — full-height merge matching Excel's
                        AG3:AG6/BI3:BI6 (one solid green box, not four stacked boxes). */}
                    {scrollColumns.filter(c => c.kind === 'grade').map(c => (
                      <div
                        key={c.id + '_gradeOverlay'}
                        className={styles.gradeHeaderOverlay}
                        style={{ left: scoreColLeft[c.id], width: c.width, ...(c.period === 'final' ? { paddingRight: 16 } : null) }}
                      >
                        {c.label}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* ── Body section — frozen No./Student Name pane + horizontally-scrolling score
                pane, both driven by the same vertical scroll (this component's own overflow-y),
                row-for-row height-matched via the shared .row min-height. ── */}
            <div className={styles.bodySection}>
              <div ref={frozenBodyRef} className={styles.frozenBodyPane} style={{ width: FROZEN_WIDTH }}>
                {filteredStudents.map((s, i) => {
                  const isSelected = selectedIdx === i
                  return (
                    <div
                      key={s.studentId}
                      className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                      style={{ gridTemplateColumns: frozenGridTemplateColumns }}
                      onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                    >
                      <span className={styles.colIdx}>
                        <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>{i + 1}</span>
                      </span>
                      <span
                        className={styles.studentName}
                        title={s.isPlaceholder ? undefined : `${s.studentNumber ?? ''} — ${fullName(s)}`}
                      >
                        {s.isPlaceholder ? '' : fullName(s)}
                      </span>
                    </div>
                  )
                })}
              </div>

              <div ref={scrollBodyRef} className={styles.scrollBodyPaneOuter}>
                <div className={styles.scrollBodyPaneInner}>
                  {filteredStudents.map((s, i) => {
                    const isSelected = selectedIdx === i
                    const midSc  = s.isPlaceholder ? ZERO_SCORE : (mid.scoreMap[s.studentId] ?? {})
                    const finSc  = s.isPlaceholder ? ZERO_SCORE : (fin.scoreMap[s.studentId] ?? {})
                    // undefined (not 0) so the Attendance Raw Score cell displays blank like
                    // Quiz/Activity — computeComponentBreakdown still resolves it to 0 either way
                    // (`?? 0` below), so Percentage/Grade come out identical to a real
                    // zero-attendance row.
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
                        style={{ gridTemplateColumns: scrollGridTemplateColumns }}
                        onClick={() => { setSelectedIdx(i); gridRef.current?.focus() }}
                      >
                        {scrollColumns.map(c => {
                          if (c.kind === 'classification') {
                            return (
                              <span key={c.id} className={styles.classificationCell}>
                                {isLab ? 'Lab' : 'Non-Lab'}
                              </span>
                            )
                          }
                          if (c.kind === 'separator') return <span key={c.id} className={styles.sepCell} />

                          const { sc, att, b } = byPeriod[c.period]

                          if (c.kind === 'raw') {
                            // Placeholder rows are display-only — never a real input to type
                            // into, even though the Total/Equiv/Percentage columns beside it
                            // still compute from ZERO_SCORE so this row shows the same
                            // "all-zero" numbers a real student would if scored zero throughout.
                            if (s.isPlaceholder) return <div key={c.id} className={styles.scoreCell} />
                            const maxKey = c.maxKey ?? c.field
                            const hook = periodHook[c.period]
                            const max = hook.localMaxes[maxKey] || 0
                            const cellKey = `${c.period}:${c.field}:${i}`
                            return (
                              <div key={c.id} className={styles.scoreCell}>
                                <ScoreInput
                                  value={sc[c.field]} max={max} field={c.field} period={c.period} rowIdx={i}
                                  locked={isLocked}
                                  isEditing={editingCell === cellKey}
                                  onStartEdit={() => { setSelectedIdx(i); setEditingCell(cellKey) }}
                                  onStopEdit={() => setEditingCell(null)}
                                  onAdvance={() => {
                                    const nextIdx = i + 1
                                    if (nextIdx >= filteredStudents.length) { setEditingCell(null); return }
                                    setSelectedIdx(nextIdx)
                                    setEditingCell(`${c.period}:${c.field}:${nextIdx}`)
                                  }}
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
                            // Display-only floor matching the school's Excel convention: nothing
                            // below 60 is ever shown as-is on this sheet, Midterm or Final Term.
                            // The real computed value (b.termGrade) is untouched — this doesn't
                            // change what gets saved, posted in Finalize Grades, or shown in
                            // Final Grade/SOG.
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
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
