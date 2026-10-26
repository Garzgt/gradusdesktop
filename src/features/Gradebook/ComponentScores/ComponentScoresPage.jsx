import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { fetchActiveStudents, setStudentNotifyEnabled, sendCustomAnnouncement } from './services/componentScoresService'
import { computeComponentBreakdown, QUIZ_KEYS, ACT_KEYS, QUIZ_CAP, ACT_CAP } from '../services/scoreBreakdownHelpers'
import { usePeriodScoreSheet } from './hooks/usePeriodScoreSheet'
import { useAttendanceSheet, ATT_SLOTS, snapDeduction } from './hooks/useAttendanceSheet'
import AnnouncementDialog from './components/AnnouncementDialog'
import styles from './ComponentScoresPage.module.css'

// Always show at least this many rows, padding with blank placeholder rows past however many
// students are actually enrolled — matching a paper gradesheet's pre-ruled rows.
const TARGET_ROW_COUNT = 70

// Feeding explicit zeros (not null/blank) through computeComponentBreakdown for a placeholder
// row is what makes Equiv./Transmuted Grades come out to exactly the transmutation base (50) and
// Percentage come out to exactly half of each component's weight — the same formula every real
// score already uses, just evaluated at a raw score of zero instead of left unset.
const ZERO_SCORE = {
  ...Object.fromEntries([...QUIZ_KEYS, ...ACT_KEYS].map(k => [k, 0])),
  recitation: 0, laboratory: 0, majorExam: 0,
}

const GROUP_LABEL = {
  quizzes: 'Quizzes', activity: 'Activity', attendance: 'Attendance',
  recitation: 'Recitation', laboratory: 'Laboratory', majorExam: 'Major Exam',
  meetings: 'Attendance',
}

function noArrows(e) {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault()
}

// Excel repeats "M I D T E R M -----" a handful of times across the period band, rather than
// showing the word once centered — so wherever the teacher has scrolled to within that wide
// block, the label is still visible nearby. Deliberately few repetitions (not enough to overflow
// any realistic band width) so the whole thing centers with clean margins on both sides instead
// of ever getting clipped mid-word. Scores sheet only — the Attendance view shows the word once,
// centered, since its band is narrow enough that a single label is never far from view.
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

function BellIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  )
}

function AnnouncementIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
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

// How many quiz/activity raw columns are visible for one period's sheet. A blank column only
// shows up because the teacher explicitly clicked "+" (revealed, tracked per-machine in
// usePeriodScoreSheet's revealedCounts) — recording a score in Q1 does NOT by itself reveal Q2.
// `configured` (off a COMMITTED snapshot, not the live, still-typing max — see committedMaxes)
// still acts as a floor so real existing data is never hidden, e.g. on a machine that's never
// clicked "+" for a class that already has Q1-Q3 filled in from before.
function visibleSlots(committedMaxes, revealed, keys, cap) {
  let configured = 0
  keys.forEach((k, i) => { if (Number(committedMaxes?.[k]) > 0) configured = i + 1 })
  const count = Math.min(cap, Math.max(1, configured, Number(revealed) || 1))
  const atCap = count >= cap
  return { count, configured, atCap, nextKey: atCap ? null : keys[count] }
}

// Whether any real student (scoreMap only ever holds real students, never placeholder rows) has
// an actual recorded score for this quiz/activity field — used to block shrinking a column's max
// back to 0 (and so hiding it) while it's still holding real data.
function hasRealScores(hook, field) {
  return Object.values(hook.scoreMap).some(sc => sc?.[field] != null)
}

function periodLeafColumns(period, isLab, quizCount, actCount) {
  const cols = []
  for (let i = 0; i < quizCount; i++) {
    const k = QUIZ_KEYS[i]
    cols.push({ id: `${period}_${k}`, period, group: 'quizzes', kind: 'raw', field: k, label: `Q${i + 1}`, dateKey: k, width: 62 })
  }
  cols.push({ id: `${period}_qTotal`, period, group: 'quizzes', kind: 'qTotal', label: 'Total Raw Score', width: 92 })
  cols.push({ id: `${period}_qEquiv`, period, group: 'quizzes', kind: 'qEquiv', label: 'Equiv.', width: 78 })
  cols.push({ id: `${period}_qPct`,   period, group: 'quizzes', kind: 'qPct',   label: 'Percentage', width: 90 })

  for (let i = 0; i < actCount; i++) {
    const k = ACT_KEYS[i]
    cols.push({ id: `${period}_${k}`, period, group: 'activity', kind: 'raw', field: k, label: `A${i + 1}`, dateKey: k, width: 62 })
  }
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

// The Attendance view's columns — Excel ATT!D:R + S (Midterm) and U:AI + AJ (Final Term). The
// same 15 slots are always ruled in; `meetings` only decides which of them carry a real date, so
// switching classes or saving a new meeting never reflows the sheet's width.
function attendanceLeafColumns(period, meetings, slotCount) {
  const cols = []
  for (let i = 0; i < Math.max(slotCount, meetings.length); i++) {
    const m = meetings[i]
    cols.push({
      id: `${period}_meet${i + 1}`, period, group: 'meetings', kind: 'attMeeting',
      meetingDate: m?.date ?? null, meetingNumber: m?.meetingNumber ?? i + 1,
      pending: Boolean(m?.pending),
      label: `M${m?.meetingNumber ?? i + 1}`, width: 44,
    })
  }
  cols.push({ id: `${period}_meetTotal`, period, group: 'meetings', kind: 'attMeetTotal', label: 'TOTAL', width: 92 })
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

// The header pane clips whatever overflows it (overflow: hidden is what keeps it in horizontal
// lockstep with the body), so a dropdown of our own would be cut off by the pane's own edge. The
// native picker isn't DOM — the browser paints it above the whole window — so showPicker() puts a
// real calendar over a 44px-wide column that could never host one otherwise. The input itself is
// transparent and sits inside the header box; the calendar is the only part the teacher sees.
function InlineDatePicker({ current, onPick, onDone }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    try { el.showPicker() } catch { el.click() }
  }, [])
  return (
    <input
      ref={ref}
      type="date"
      className={styles.inlineDatePicker}
      defaultValue={current ?? ''}
      // Fires with '' when the teacher clears the field (Delete/Backspace, or the picker's own
      // clear), and that empty string is passed straight through — swallowing it here is what made
      // clearing a date look broken. Consumers decide what empty means: the Scores item dates
      // clear, while the Attendance meeting headers ignore it, since emptying a meeting's date
      // isn't a thing you'd want (deleting the meeting is).
      onChange={e => { onPick(e.target.value); onDone() }}
      onBlur={onDone}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); onDone() }
        // Delete is the one way to clear a date. The native field empties itself on the keypress
        // anyway; committing here means the teacher doesn't have to find something to blur to.
        else if (e.key === 'Delete') { onPick(''); onDone() }
      }}
    />
  )
}

// Excel's ATT cells take the DEDUCTION rather than the status: 10 = absent, 5 = late, blank =
// present. Committing on blur (not per keystroke) is what makes typing "10" possible at all — a
// per-keystroke save would see the intermediate "1", snap it to the nearest valid deduction (0)
// and record a Present the teacher never meant.
function AttDeductionInput({ deduction, locked, isEditing, onStartEdit, onStopEdit, onAdvance, onCommit }) {
  const inputRef  = useRef(null)
  const cancelRef = useRef(false)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    if (!isEditing) return
    cancelRef.current = false
    setDraft(deduction ? String(deduction) : '')
    inputRef.current?.focus()
    inputRef.current?.select()
    // Deliberately keyed on isEditing alone — re-seeding the draft because the saved value
    // arrived mid-edit would overwrite what the teacher is in the middle of typing.
  }, [isEditing])

  function commit() {
    if (cancelRef.current) { cancelRef.current = false; onStopEdit?.(); return }
    const snapped = snapDeduction(draft)
    // Pressing Enter on a never-reviewed cell with nothing typed IS the act of marking that
    // student Present, so an untouched cell (deduction === null) always commits. A plain
    // "did the number change?" guard would skip exactly the case that matters most.
    if (deduction === null || snapped !== deduction) onCommit(snapped)
    onStopEdit?.()
  }

  if (!isEditing) {
    return (
      <span
        className={styles.attCell}
        onDoubleClick={e => { e.stopPropagation(); if (!locked) onStartEdit?.() }}
      >
        {deduction ? (
          <span className={deduction >= 10 ? styles.attDeductAbsent : styles.attDeductLate}>{deduction}</span>
        ) : null}
      </span>
    )
  }

  return (
    <input
      ref={inputRef}
      type="number" min="0" max="10" step="5"
      className={styles.attCellInput}
      value={draft}
      readOnly={locked}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        noArrows(e)
        if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); onAdvance?.() }
        else if (e.key === 'Escape') { e.preventDefault(); cancelRef.current = true; e.target.blur() }
      }}
    />
  )
}

// Rendered at the sheet root, deliberately outside .gridWrap: that element carries the sheet's
// `zoom`, so a menu placed inside it would be scaled away from the pointer instead of landing at
// the coordinates the event actually reported — and the header pane's overflow would clip it.
// Deleting wipes a whole day for the entire class, so it takes a second, explicit press.
const IconSave = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
    <polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>
  </svg>
)

function MeetingContextMenu({ menu, dateLabel, onEdit, onDelete, onClose }) {
  const ref = useRef(null)
  const [confirming, setConfirming] = useState(false)
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })

  useEffect(() => {
    function onDown(e) { if (!ref.current?.contains(e.target)) onClose() }
    function onKey(e) { if (e.key === 'Escape') onClose() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // Right-clicking the last column would otherwise open the menu half off-screen — measure once
  // it's laid out and pull it back inside. Re-runs on `confirming` because the confirm step is
  // taller than the menu it replaces.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8)),
      top:  Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8)),
    })
  }, [menu.x, menu.y, confirming])

  return (
    <div ref={ref} className={styles.ctxMenu} style={{ left: pos.left, top: pos.top }}>
      {confirming ? (
        <>
          <div className={styles.ctxConfirmTitle}>Delete the {dateLabel} meeting?</div>
          <div className={styles.ctxConfirmMsg}>
            This erases every student's attendance for that day and can't be undone. Anyone marked
            late or absent gets those deductions back, so their attendance grade will go up.
          </div>
          <div className={styles.ctxConfirmActions}>
            <button className={styles.ctxCancelBtn} onClick={onClose}>Cancel</button>
            <button className={styles.ctxDeleteBtn} onClick={() => { onDelete(); onClose() }}>Delete</button>
          </div>
        </>
      ) : (
        <>
          <div className={styles.ctxHeader}>{dateLabel}</div>
          <button className={styles.ctxItem} onClick={() => { onEdit(); onClose() }}>Edit date</button>
          {/* "Delete meeting", not "Delete date" — the date is only its label, and what
              actually goes is the whole day's attendance for the entire class. */}
          <button className={`${styles.ctxItem} ${styles.ctxItemDanger}`} onClick={() => setConfirming(true)}>
            Delete meeting
          </button>
        </>
      )}
    </div>
  )
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

// Item dates are stored as ISO text so the picker can round-trip them and they stay sortable and
// unambiguous, but the sheet's columns are 62px wide — so they're SHOWN as "9-15". Anything that
// isn't ISO is passed straight through: these columns were a free-text field before this, and
// whatever a teacher typed back then is still the truth for that item.
function formatItemDate(stored) {
  if (!stored) return ''
  const m = ISO_DATE.exec(stored)
  if (!m) return stored
  return `${Number(m[2])}-${Number(m[3])}`
}

function isoOrEmpty(stored) {
  return stored && ISO_DATE.test(stored) ? stored : ''
}

// Double-click to open the native calendar, matching the Attendance view's meeting headers. These
// columns are far too narrow to host a visible date field, and a legacy free-text value still
// shows as-is until the teacher picks a real date over it.
function ItemDateCell({ value, disabled, locked, isEditing, onStartEdit, onStopEdit, onPick }) {
  const shown = formatItemDate(value)
  return (
    <div
      className={styles.itemDateCell}
      onDoubleClick={e => { e.stopPropagation(); if (!disabled && !locked) onStartEdit?.() }}
      title={disabled ? undefined : (locked ? shown : 'Double-click to pick a date' + (shown ? ' · Delete to clear' : ''))}
    >
      <span className={shown ? styles.itemDateText : styles.itemDatePlaceholder}>
        {shown || 'MM-DD'}
      </span>
      {isEditing && (
        <InlineDatePicker current={isoOrEmpty(value)} onPick={onPick} onDone={onStopEdit} />
      )}
    </div>
  )
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Excel's ATT date headers use [$-409]d-mmm — "3-Feb", not "Feb 3" or "02/03".
function formatMeetingDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return `${d}-${MONTH_ABBR[m - 1]}`
}

// Excel's ATT sheet merges rows 2-5 into a single tall box per column (the date reading
// bottom-to-top, TOTAL reading normally), where the scores sheet stacks four distinct header
// rows. The four rows are still rendered here, empty, purely so both views' headers come out the
// exact same height — otherwise the whole sheet would jump every time the teacher toggles. The
// real labels are painted over them as full-height overlays, which IS the merge.
function AttendanceHeaderCols({ columns, gridTemplateColumns, colLeft, locked, pickingCol, onStartPick, onStopPick, onPickDate, onContextMenu, onSaveMeeting }) {
  // Each header row takes its height from its tallest cell, and here every cell is blank — so
  // without this the whole header would collapse to padding and the sheet would visibly jump
  // every time the teacher toggles views. The first cell of each row carries an invisible copy of
  // whatever element sets that row's height on the scores sheet (date input, label span,
  // max-score span), which reproduces the line box exactly without hardcoding a pixel height that
  // would drift the moment any of those fonts change.
  const spacerRow = (rowClass, cellClass, suffix, ghost) => (
    <div className={rowClass} style={{ gridTemplateColumns }}>
      {columns.map((c, i) => (
        <div
          key={c.id + suffix}
          className={c.kind === 'separator' ? styles.sepCell : `${cellClass} ${styles.idHeaderSpacer}`}
        >
          {i === 0 ? ghost : null}
        </div>
      ))}
    </div>
  )

  return (
    <div className={styles.scoreHeaderCol}>
      {spacerRow(styles.groupRow, styles.groupCell, '_g', ' ')}
      <div className={styles.dateLabelWrap}>
        {spacerRow(styles.dateRow, styles.itemCell, '_d', <div className={styles.itemDateCell}><span className={styles.itemDateText}>{' '}</span></div>)}
        {spacerRow(styles.labelRow, styles.itemCell, '_l', <span className={styles.itemLabel}>{' '}</span>)}
      </div>
      {spacerRow(styles.maxRow, styles.maxCell, '_m', <span className={styles.maxCellInput}>{' '}</span>)}

      {columns.map(c => {
        if (c.kind === 'attMeeting') {
          // Double-click only ever CREATES a meeting, so it's offered on empty columns alone —
          // a dated column reached the same way would be one slip away from silently re-dating a
          // day that already has marks. Changing or removing one goes through the right-click
          // menu instead, which names the date it's about to touch.
          const canPick = !locked && !c.meetingDate
          return (
            <div
              key={c.id + '_ov'}
              className={`${styles.attMeetHeader} ${canPick ? styles.attMeetHeaderEmpty : ''} ${c.pending ? styles.attMeetHeaderPending : ''}`}
              style={{ left: colLeft[c.id], width: c.width }}
              onDoubleClick={e => { e.stopPropagation(); if (canPick) onStartPick(c.id) }}
              onContextMenu={e => {
                if (locked || !c.meetingDate) return
                e.preventDefault()
                e.stopPropagation()
                onContextMenu({ colId: c.id, period: c.period, meetingDate: c.meetingDate, x: e.clientX, y: e.clientY })
              }}
              title={c.meetingDate
                ? `${formatMeetingDate(c.meetingDate)}${c.pending ? ' — not saved yet' : ''} — right-click to edit or delete`
                : (canPick ? 'Double-click to set this meeting’s date' : undefined)}
            >
              {c.meetingDate && <span className={styles.attMeetDate}>{formatMeetingDate(c.meetingDate)}</span>}
              {c.pending && !locked && (
                // A pending column exists nowhere but this machine until this is pressed — it's
                // what writes the day's rows and sends the students their notifications.
                <button
                  className={styles.attSaveBtn}
                  onClick={e => { e.stopPropagation(); onSaveMeeting(c.period, c.meetingDate) }}
                  onDoubleClick={e => e.stopPropagation()}
                  title={`Save ${formatMeetingDate(c.meetingDate)} and notify the class`}
                >
                  <IconSave />
                </button>
              )}
              {pickingCol === c.id && (
                <InlineDatePicker
                  current={c.meetingDate}
                  onPick={d => onPickDate(c.period, d, c.meetingDate)}
                  onDone={onStopPick}
                />
              )}
            </div>
          )
        }
        if (c.kind === 'attMeetTotal') {
          return (
            <div
              key={c.id + '_ov'}
              className={styles.attTotalHeader}
              style={{ left: colLeft[c.id], width: c.width, ...(c.period === 'final' ? { paddingRight: 16 } : null) }}
            >
              {c.label}
            </div>
          )
        }
        return null
      })}
    </div>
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
  // 'scores' | 'attendance' — which column set the scrolling pane shows. The frozen No./Student
  // Name pane, the search box, zoom, drag-panning and keyboard navigation are all deliberately
  // shared between the two, so toggling reads as the same sheet swapping its right-hand half
  // (exactly how the teacher's workbook has ATT and MID-FINAL as two views of one roster).
  const [view, setView] = useState('scores')
  // Column id whose meeting-date picker is open, or null.
  const [pickingCol, setPickingCol] = useState(null)
  // { colId, period, meetingDate, x, y } of the right-clicked meeting header, or null.
  const [meetingMenu, setMeetingMenu] = useState(null)
  // `${period}:${dateKey}` of whichever Scores item-date cell has its calendar open, or null.
  const [editingDateCell, setEditingDateCell] = useState(null)
  // Whether the No. column (frozen left pane) is currently showing auto-notify eligibility
  // checkboxes instead of row numbers. One flag per student, shared across Midterm AND Final
  // Term (class_students.notify_enabled, not period-specific) — toggling this button does NOT
  // send anything by itself; auto-notify still fires on its own after every score save
  // (usePeriodScoreSheet's doAutoSave, one instance per period), same as always. This just
  // opens/closes editing of which students that automatic notify currently includes.
  const [notifyEditMode, setNotifyEditMode] = useState(false)
  // studentId -> boolean, seeded from students[].notifyEnabled whenever the roster (re)loads.
  const [notifyEligibility, setNotifyEligibility] = useState({})
  useEffect(() => {
    const map = {}
    students.forEach(s => { map[s.studentId] = s.notifyEnabled ?? true })
    setNotifyEligibility(map)
  }, [students])

  // The announcement button's own select-then-compose flow — entirely separate from auto-notify
  // eligibility above (different button, different purpose: a one-off freehand announcement, not
  // a persisted grade-notify setting). First click opens an EMPTY selection (nothing pre-checked,
  // unlike eligibility which reflects current state); second click closes the checkbox mode and
  // opens the compose modal with whoever's checked at that moment. Mutually exclusive with
  // notifyEditMode — the No. column can only show one kind of checkbox at a time.
  const [announcementSelectMode, setAnnouncementSelectMode] = useState(false)
  const [announcementSelection, setAnnouncementSelection] = useState(() => new Set())
  const [announcementModalOpen, setAnnouncementModalOpen] = useState(false)
  const [announcementSending, setAnnouncementSending] = useState(false)
  const [announcementError, setAnnouncementError] = useState('')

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

  // doAutoSave's automatic notify (usePeriodScoreSheet, one instance per period below) reads
  // class_students.notify_enabled fresh from the DB every time it runs — but closing the bell's
  // checkbox mode (commitNotifyChanges, further down) writes whatever changed during that session
  // as a separate, un-awaited batch. Without tracking it, closing the mode and then immediately
  // editing a score could have the autosave's notify step fire BEFORE that batch write actually
  // lands, so it'd still read the old eligibility and skip a student who was just re-checked. Same
  // race `maxSaveInFlight` already guards against for header-settings saves — this gets the same
  // treatment, awaited by both periods' doAutoSave before they notify.
  const notifyEligibilityInFlight = useRef([])

  const mid = usePeriodScoreSheet({ classOfferingId, period: 'midterm', students, settings, readOnly: isLocked, onMaxesSaved, view, classLabel, notifyEligibilityInFlight })
  const fin = usePeriodScoreSheet({ classOfferingId, period: 'final',   students, settings, readOnly: isLocked, onMaxesSaved, view, classLabel, notifyEligibilityInFlight })
  const periodHook = { midterm: mid, final: fin }

  const isAttendance = view === 'attendance'
  const attSheet = useAttendanceSheet({ classOfferingId, students, enabled: isAttendance, readOnly: isLocked })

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
  // Only counted for the chip in the top bar — a draft column is easy to lose track of once it's
  // scrolled off, and it exists on this machine alone until it's saved.
  const pendingCount = useMemo(
    () => [...attSheet.meetings.midterm, ...attSheet.meetings.final].filter(m => m.pending).length,
    [attSheet.meetings]
  )

  // How many Quiz/Activity columns each period currently shows — one past the last committed
  // (saved) max, capped at QUIZ_CAP/ACT_CAP. Off committedMaxes, not the live-typing localMaxes,
  // so a column never shifts into existence mid-keystroke (see usePeriodScoreSheet).
  const midQuizSlots = useMemo(() => visibleSlots(mid.committedMaxes, mid.revealedCounts.quiz, QUIZ_KEYS, QUIZ_CAP), [mid.committedMaxes, mid.revealedCounts])
  const midActSlots  = useMemo(() => visibleSlots(mid.committedMaxes, mid.revealedCounts.act,  ACT_KEYS,  ACT_CAP),  [mid.committedMaxes, mid.revealedCounts])
  const finQuizSlots = useMemo(() => visibleSlots(fin.committedMaxes, fin.revealedCounts.quiz, QUIZ_KEYS, QUIZ_CAP), [fin.committedMaxes, fin.revealedCounts])
  const finActSlots  = useMemo(() => visibleSlots(fin.committedMaxes, fin.revealedCounts.act,  ACT_KEYS,  ACT_CAP),  [fin.committedMaxes, fin.revealedCounts])

  const scrollColumns = useMemo(() => (
    isAttendance
      // Excel's ATT sheet runs straight from Student Name into the first meeting date, with no
      // Classification column of its own — so it drops out of this view rather than sitting
      // there empty.
      ? [
          ...attendanceLeafColumns('midterm', attSheet.meetings.midterm, attSheet.slots.midterm),
          SEPARATOR_COL,
          ...attendanceLeafColumns('final', attSheet.meetings.final, attSheet.slots.final),
        ]
      : [
          CLASSIFICATION_COL,
          ...periodLeafColumns('midterm', isLab, midQuizSlots.count, midActSlots.count),
          SEPARATOR_COL,
          ...periodLeafColumns('final', isLab, finQuizSlots.count, finActSlots.count),
        ]
  ), [isLab, isAttendance, attSheet.meetings, attSheet.slots, midQuizSlots, midActSlots, finQuizSlots, finActSlots])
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

  function slotsFor(period, group) {
    if (group === 'quizzes') return period === 'midterm' ? midQuizSlots : finQuizSlots
    return period === 'midterm' ? midActSlots : finActSlots
  }

  // "+" is the only thing that reveals a new blank column — recording Q1's score never implies
  // Q2 should show. Bumps this machine's revealedCounts (persisted in usePeriodScoreSheet), then
  // opens the newly-revealed column's max editor and scrolls it into view. Typing a value in and
  // blurring is a separate step from here on — it fills the slot, it doesn't create the next one.
  function addSlot(period, group) {
    const hook = periodHook[period]
    const slots = slotsFor(period, group)
    if (slots.atCap || !slots.nextKey) return
    const field = group === 'quizzes' ? 'quiz' : 'act'
    const cap = group === 'quizzes' ? QUIZ_CAP : ACT_CAP
    hook.setRevealedCounts(prev => ({ ...prev, [field]: Math.min(cap, (prev[field] || 1) + 1) }))
    setEditingMaxCell(`${period}:${slots.nextKey}`)
    // scoreColLeft reflects the PREVIOUS render's columns (the new one doesn't exist until the
    // revealedCounts update above re-renders), so this is best-effort — editingMaxCell above
    // still opens the right cell once it does exist, scrolling just might not have caught up yet.
    const left = scoreColLeft[`${period}_${slots.nextKey}`]
    if (left !== undefined && scrollBodyRef.current) scrollBodyRef.current.scrollLeft = left
  }

  // "−" always targets the trailing VISIBLE column, whichever of the two things it is: a revealed-
  // but-never-configured blank slot (nothing to protect, just un-reveal it) or the last configured
  // one (clear its max/date too — but only once it holds no real scores, same "can't shrink past
  // real data" guard useAttendanceSheet's canRemoveSlot uses for meetings).
  function canRemoveSlot(period, group) {
    const slots = slotsFor(period, group)
    if (slots.count <= 1) return false
    const keys = group === 'quizzes' ? QUIZ_KEYS : ACT_KEYS
    const field = keys[slots.count - 1]
    const isConfigured = slots.count <= slots.configured
    return !isConfigured || !hasRealScores(periodHook[period], field)
  }
  function removeSlot(period, group) {
    if (!canRemoveSlot(period, group)) return
    const hook = periodHook[period]
    const slots = slotsFor(period, group)
    const keys = group === 'quizzes' ? QUIZ_KEYS : ACT_KEYS
    const field = keys[slots.count - 1]
    if (slots.count <= slots.configured) {
      // setLocalMaxes/setDates haven't committed yet when saveHeaderSettings runs right below, so
      // the next maxes/dates are built explicitly and handed in as overrides rather than read back
      // from hook state (same reasoning saveHeaderSettings's own datesOverride param documents).
      const nextMaxes = { ...hook.localMaxes, [field]: 0 }
      const nextDates = { ...hook.dates, [field]: '' }
      hook.setLocalMaxes(nextMaxes)
      hook.setDates(nextDates)
      hook.saveHeaderSettings(nextDates, nextMaxes)
    }
    const revealedKey = group === 'quizzes' ? 'quiz' : 'act'
    hook.setRevealedCounts(prev => ({ ...prev, [revealedKey]: Math.max(1, (prev[revealedKey] || 1) - 1) }))
  }

  // Toggles whether the No. column is showing eligibility checkboxes. Entering or exiting
  // doesn't send anything by itself — auto-notify already fires on its own after every score
  // save, for both periods independently (usePeriodScoreSheet's doAutoSave); this just
  // opens/closes editing of which students it currently includes.
  // Checking/unchecking students while this mode is open only updates notifyEligibility locally
  // (instant visual feedback) and records the change in notifyPendingChanges — nothing is written
  // to the database until the bell button is clicked again to close the mode, at which point
  // every change made during this session is saved together in one go.
  const notifyPendingChanges = useRef({})

  function toggleNotifyEditMode() {
    if (notifyEditMode) {
      commitNotifyChanges()
    } else {
      setAnnouncementSelectMode(false) // mutually exclusive with the announcement button's mode
    }
    setNotifyEditMode(v => !v)
  }

  function toggleStudentNotifyEnabled(studentId) {
    const next = !(notifyEligibility[studentId] ?? true)
    setNotifyEligibility(prev => ({ ...prev, [studentId]: next }))
    notifyPendingChanges.current[studentId] = next
  }

  function toggleNotifyEnabledAll() {
    const realStudents = students.filter(s => !s.isPlaceholder)
    const allOn = realStudents.length > 0 && realStudents.every(s => notifyEligibility[s.studentId] ?? true)
    const next = !allOn
    setNotifyEligibility(prev => {
      const copy = { ...prev }
      realStudents.forEach(s => { copy[s.studentId] = next })
      return copy
    })
    realStudents.forEach(s => { notifyPendingChanges.current[s.studentId] = next })
  }

  async function commitNotifyChanges() {
    const changes = Object.entries(notifyPendingChanges.current)
    notifyPendingChanges.current = {}
    if (changes.length === 0) return
    try {
      // Flush any pending score autosave in EITHER period first, so it saves (and its notify
      // step decides whether to skip) under whatever eligibility was current before this batch
      // of changes commits, rather than racing it and reading the NEW values for an edit that
      // was actually made under the old ones. Deliberately NOT tracked in
      // notifyEligibilityInFlight: that flushed doAutoSave itself awaits notifyEligibilityInFlight
      // before it notifies — if this flush were in there too, it would end up waiting on its own
      // completion. Only the actual eligibility writes below (which only start once the flush is
      // fully done) belong in that tracking.
      await Promise.all([mid.flushPendingSave(), fin.flushPendingSave()])
      const task = Promise.all(changes.map(([studentId, enabled]) => setStudentNotifyEnabled(classOfferingId, studentId, enabled)))
        .finally(() => {
          notifyEligibilityInFlight.current = notifyEligibilityInFlight.current.filter(t => t !== task)
        })
      notifyEligibilityInFlight.current.push(task)
      await task
    } catch (e) {
      mid.setError(`Could not save notify settings: ${e.message}`)
    }
  }

  // First click: open an empty selection (mutually exclusive with notifyEditMode). Second click:
  // close the checkbox mode and hand whoever's checked off to the compose modal — but only if
  // someone's actually checked; with nobody selected, there's nothing to compose, so it just
  // closes the checkbox mode instead of popping up a modal with nothing useful in it. This
  // button never sends anything by itself either way, only the modal's own Send button does.
  function toggleAnnouncementSelectMode() {
    if (announcementSelectMode) {
      setAnnouncementSelectMode(false)
      if (announcementSelection.size > 0) setAnnouncementModalOpen(true)
      return
    }
    setNotifyEditMode(false)
    setAnnouncementSelection(new Set())
    setAnnouncementSelectMode(true)
  }

  function toggleStudentAnnouncementChecked(studentId) {
    setAnnouncementSelection(prev => {
      const next = new Set(prev)
      if (next.has(studentId)) next.delete(studentId)
      else next.add(studentId)
      return next
    })
  }

  function toggleAnnouncementSelectAll() {
    const realIds = students.filter(s => !s.isPlaceholder).map(s => s.studentId)
    const allChecked = realIds.length > 0 && realIds.every(id => announcementSelection.has(id))
    setAnnouncementSelection(allChecked ? new Set() : new Set(realIds))
  }

  async function sendAnnouncement(text) {
    const studentIds = Array.from(announcementSelection)
    if (!text.trim() || studentIds.length === 0) return
    setAnnouncementSending(true)
    setAnnouncementError('')
    try {
      const title = classLabel ? `Announcement from ${classLabel}` : 'Announcement from your teacher'
      const count = await sendCustomAnnouncement(classOfferingId, studentIds, title, text.trim())
      setAnnouncementModalOpen(false)
      setAnnouncementSelection(new Set())
      mid.showNotifyResult(count > 0 ? `Announcement sent to ${count} student${count === 1 ? '' : 's'}.` : 'No students have a linked account to receive the announcement.')
    } catch (e) {
      setAnnouncementError(`Could not send: ${e.message}`)
    } finally {
      setAnnouncementSending(false)
    }
  }

  // Both views share one scroll surface but have completely different column sets, so a
  // scrollLeft carried over from the other lands somewhere arbitrary — reset it, and drop any
  // half-finished edit, since editingCell's row/field key means nothing in the other view.
  const toggleView = useCallback(() => {
    setView(v => (v === 'scores' ? 'attendance' : 'scores'))
    setEditingCell(null)
    setEditingMaxCell(null)
    setPickingCol(null)
    setMeetingMenu(null)
    if (scrollBodyRef.current) scrollBodyRef.current.scrollLeft = 0
    gridRef.current?.focus()
  }, [])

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
        <button
          className={`${styles.viewToggleBtn} ${isAttendance ? styles.viewToggleBtnActive : ''}`}
          onClick={toggleView}
          title={isAttendance ? 'Back to the score columns' : 'Show the attendance columns instead'}
        >
          {isAttendance ? 'Scores' : 'Attendance'}
        </button>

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
        {(mid.autoSaving || fin.autoSaving || attSheet.saving) && <span className={styles.autoSavingChip}>Saving…</span>}
        {isAttendance && pendingCount > 0 && (
          <span className={styles.pendingChip}>
            {pendingCount} unsaved {pendingCount === 1 ? 'meeting' : 'meetings'}
          </span>
        )}
        {isAttendance && attSheet.error && <span className={styles.errorChip}>{attSheet.error}</span>}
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
                  <div className={styles.idHeaderBox} style={{ width: FROZEN_COLS[0].width }}>
                    <div className={styles.idHeaderBoxStack}>
                      {!isAttendance && !isLocked && (
                        <div className={styles.idHeaderBoxBtnGroup}>
                          <button
                            className={`${styles.notifyIconBtn} ${notifyEditMode ? styles.notifyBtnActive : ''}`}
                            disabled={announcementSelectMode}
                            onClick={toggleNotifyEditMode}
                            title={notifyEditMode
                              ? 'Done — the No. column goes back to numbers'
                              : 'Auto-Notify Students — check/uncheck who auto-notify should include, for both Midterm and Final Term'}
                          >
                            <BellIcon />
                          </button>
                          <button
                            className={`${styles.notifyIconBtn} ${announcementSelectMode ? styles.announcementBtnActive : ''}`}
                            disabled={notifyEditMode}
                            onClick={toggleAnnouncementSelectMode}
                            title={announcementSelectMode
                              ? `Done selecting — compose the announcement (${announcementSelection.size} selected)`
                              : 'Announce to Students — check who should receive a one-off announcement'}
                          >
                            <AnnouncementIcon />
                          </button>
                        </div>
                      )}
                      {notifyEditMode ? (
                        <input
                          type="checkbox"
                          className={styles.notifyCheckbox}
                          title="Turn auto-notify on / off for everyone"
                          checked={students.length > 0 && students.every(s => notifyEligibility[s.studentId] ?? true)}
                          onChange={() => toggleNotifyEnabledAll()}
                        />
                      ) : announcementSelectMode ? (
                        <input
                          type="checkbox"
                          className={`${styles.notifyCheckbox} ${styles.announcementCheckbox}`}
                          title="Select / deselect everyone for this announcement"
                          checked={students.length > 0 && students.every(s => announcementSelection.has(s.studentId))}
                          onChange={() => toggleAnnouncementSelectAll()}
                        />
                      ) : (
                        <span>{FROZEN_COLS[0].label}</span>
                      )}
                    </div>
                  </div>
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
                              {isAttendance
                                ? (r.key === 'midterm' ? 'MIDTERM' : 'FINAL TERM')
                                : repeatedPeriodLabel(r.key === 'midterm' ? 'MIDTERM' : 'FINAL TERM')}
                            </span>
                          )}
                          {isAttendance && r.key && !isLocked && (
                            <span className={styles.colCtrls}>
                              <button
                                className={styles.colCtrlBtn}
                                onClick={e => { e.stopPropagation(); attSheet.addSlot(r.key) }}
                                title={`Add a meeting column to ${r.key === 'midterm' ? 'Midterm' : 'Final Term'}`}
                              >+</button>
                              {/* Hidden at exactly the 15 Excel rules in. Disabled rather than
                                  hidden when the last column holds a meeting — removing that would
                                  destroy real attendance, which is the right-click menu's job. */}
                              {attSheet.slots[r.key] !== ATT_SLOTS && (
                                <button
                                  className={styles.colCtrlBtn}
                                  disabled={!attSheet.canRemoveSlot(r.key)}
                                  onClick={e => { e.stopPropagation(); attSheet.removeSlot(r.key) }}
                                  title={attSheet.canRemoveSlot(r.key)
                                    ? 'Remove the last meeting column'
                                    : 'The last column has a meeting — delete it from its own right-click menu first'}
                                >−</button>
                              )}
                            </span>
                          )}
                        </div>
                      )
                    ))}
                  </div>

                  {isAttendance ? (
                    <AttendanceHeaderCols
                      columns={scrollColumns}
                      gridTemplateColumns={scrollGridTemplateColumns}
                      colLeft={scoreColLeft}
                      locked={isLocked}
                      pickingCol={pickingCol}
                      onStartPick={setPickingCol}
                      onStopPick={() => setPickingCol(null)}
                      onPickDate={(period, date, oldDate) => {
                        setPickingCol(null)
                        if (oldDate) attSheet.moveMeeting(period, oldDate, date)
                        else attSheet.createMeeting(period, date)
                      }}
                      onContextMenu={setMeetingMenu}
                      onSaveMeeting={(period, date) => attSheet.saveMeeting(period, date)}
                    />
                  ) : (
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
                        const isSlotGroup = c.group === 'quizzes' || c.group === 'activity'
                        const slots = isSlotGroup ? slotsFor(c.period, c.group) : null
                        const removable = isSlotGroup && canRemoveSlot(c.period, c.group)
                        return (
                          <div key={c.id + '_g'} className={styles.groupCell} style={{ gridColumn: `span ${r.span}` }}>
                            {GROUP_LABEL[c.group]}
                            {isSlotGroup && !isLocked && (
                              <span className={styles.colCtrls}>
                                {slots.count > 1 && (
                                  <button
                                    className={styles.colCtrlBtn}
                                    disabled={!removable}
                                    onClick={e => { e.stopPropagation(); removeSlot(c.period, c.group) }}
                                    title={removable
                                      ? `Remove the last ${c.group === 'quizzes' ? 'quiz' : 'activity'} column`
                                      : 'That column has scores — clear them first to remove it'}
                                  >−</button>
                                )}
                                <button
                                  className={styles.colCtrlBtn}
                                  disabled={slots.atCap}
                                  onClick={e => { e.stopPropagation(); addSlot(c.period, c.group) }}
                                  title={slots.atCap
                                    ? `Maximum of ${c.group === 'quizzes' ? QUIZ_CAP : ACT_CAP} reached`
                                    : `Add another ${c.group === 'quizzes' ? 'quiz' : 'activity'} column to ${c.period === 'midterm' ? 'Midterm' : 'Final Term'}`}
                                >+</button>
                              </span>
                            )}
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
                          const dateCellKey = `${c.period}:${c.dateKey}`
                          return (
                            <div key={c.id + '_d'} className={styles.itemCell}>
                              <ItemDateCell
                                value={hook.dates[c.dateKey] ?? ''}
                                disabled={!settings}
                                locked={isLocked}
                                isEditing={editingDateCell === dateCellKey}
                                onStartEdit={() => setEditingDateCell(dateCellKey)}
                                onStopEdit={() => setEditingDateCell(null)}
                                onPick={iso => {
                                  // setDates hasn't committed yet, so the new map is handed to the
                                  // save directly rather than letting it read stale state.
                                  const next = { ...hook.dates, [c.dateKey]: iso }
                                  hook.setDates(next)
                                  hook.saveHeaderSettings(next)
                                }}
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
                              onBlur={() => {
                                const isSlotField = c.group === 'quizzes' || c.group === 'activity'
                                if (isSlotField && Number(hook.localMaxes[maxKey]) <= 0 && hasRealScores(hook, maxKey)) {
                                  // Clearing this column's max would hide real recorded scores —
                                  // snap back to the last saved value instead of silently losing
                                  // the column (same guard the group header's "−" control uses).
                                  hook.setLocalMaxes(prev => ({ ...prev, [maxKey]: hook.committedMaxes[maxKey] }))
                                  return
                                }
                                hook.saveHeaderSettings()
                              }}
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
                  )}
                </div>
              </div>
            </div>

            {/* ── Body section — frozen No./Student Name pane + horizontally-scrolling score
                pane, both driven by the same vertical scroll (this component's own overflow-y),
                row-for-row height-matched via the shared .row min-height.

                A search matching nobody replaces only THIS half, never the header above it: the
                search box lives up there, so blanking the whole grid used to leave the teacher no
                way to clear the query except leaving the sheet and coming back in. ── */}
            {filteredStudents.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyTitle}>No results</span>
              <span className={styles.emptyMsg}>No students match "{searchQuery}".</span>
            </div>
            ) : (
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
                        {notifyEditMode ? (
                          s.isPlaceholder ? null : (
                            <input
                              type="checkbox"
                              className={styles.notifyCheckbox}
                              title={`Auto-notify is ${(notifyEligibility[s.studentId] ?? true) ? 'on' : 'off'} for ${fullName(s)}`}
                              checked={notifyEligibility[s.studentId] ?? true}
                              onClick={e => e.stopPropagation()}
                              onChange={() => toggleStudentNotifyEnabled(s.studentId)}
                            />
                          )
                        ) : announcementSelectMode ? (
                          s.isPlaceholder ? null : (
                            <input
                              type="checkbox"
                              className={`${styles.notifyCheckbox} ${styles.announcementCheckbox}`}
                              title={`${announcementSelection.has(s.studentId) ? 'Selected' : 'Not selected'} for this announcement — ${fullName(s)}`}
                              checked={announcementSelection.has(s.studentId)}
                              onClick={e => e.stopPropagation()}
                              onChange={() => toggleStudentAnnouncementChecked(s.studentId)}
                            />
                          )
                        ) : (
                          <span className={`${styles.idxBadge} ${isSelected ? styles.idxBadgeSelected : ''}`}>{i + 1}</span>
                        )}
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

                          if (c.kind === 'attMeeting') {
                            // A column with no date isn't a meeting yet, so there is nothing to
                            // record against it — those cells stay inert until the teacher
                            // double-clicks the header and picks one.
                            if (s.isPlaceholder || !c.meetingDate) {
                              return <div key={c.id} className={`${styles.scoreCell} ${!c.meetingDate ? styles.attCellNoDate : ''}`} />
                            }
                            // null here is "nobody has reviewed this student for this day yet",
                            // which renders blank exactly like a confirmed Present does — the tint
                            // is the only thing separating what's done from what's left.
                            const ded = attSheet.deductionAt(s.studentId, c.period, c.meetingDate)
                            const cellKey = `${c.period}:${c.meetingDate}:${i}`
                            return (
                              <div key={c.id} className={`${styles.scoreCell} ${ded === null ? styles.attCellUnreviewed : ''}`}>
                                <AttDeductionInput
                                  deduction={ded}
                                  locked={isLocked}
                                  isEditing={editingCell === cellKey}
                                  onStartEdit={() => { setSelectedIdx(i); setEditingCell(cellKey) }}
                                  onStopEdit={() => setEditingCell(null)}
                                  onAdvance={() => {
                                    const nextIdx = i + 1
                                    if (nextIdx >= filteredStudents.length || filteredStudents[nextIdx]?.isPlaceholder) { setEditingCell(null); return }
                                    setSelectedIdx(nextIdx)
                                    setEditingCell(`${c.period}:${c.meetingDate}:${nextIdx}`)
                                  }}
                                  onCommit={d => attSheet.setDeduction(s.studentId, c.period, c.meetingDate, d)}
                                />
                              </div>
                            )
                          }
                          if (c.kind === 'attMeetTotal') {
                            // A student with nothing recorded has lost nothing yet, so Excel's
                            // 100 − SUM(blanks) shows a full 100 for them — matched here rather
                            // than blanking the cell out.
                            const t = s.isPlaceholder ? null : (attSheet.totals[s.studentId]?.[c.period] ?? 100)
                            // Thresholds are the template's conditional formatting on ATT!S6:S81
                            // and AJ6:AJ81 — dark red under 41, yellow under 70. The green above
                            // that is ours: Excel leaves a passing total unfilled, but a bare cell
                            // reads as "not computed yet" next to two coloured ones. Excel fills
                            // the CELL, so this can't go through ComputedCell, which only ever
                            // recolors the text. Placeholder rows stay unfilled either way.
                            const tone = t === null ? ''
                              : t < 41 ? styles.attTotalRed
                              : t < 70 ? styles.attTotalYellow
                              : styles.attTotalGreen
                            return (
                              <div key={c.id} className={`${styles.scoreCell} ${tone}`}>
                                <span className={styles.attTotalValue}>{t !== null ? t : '—'}</span>
                              </div>
                            )
                          }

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
            )}
          </>
        )}
      </div>

      {meetingMenu && (
        <MeetingContextMenu
          menu={meetingMenu}
          dateLabel={formatMeetingDate(meetingMenu.meetingDate)}
          onEdit={() => setPickingCol(meetingMenu.colId)}
          onDelete={() => attSheet.deleteMeeting(meetingMenu.period, meetingMenu.meetingDate)}
          onClose={() => setMeetingMenu(null)}
        />
      )}

      {announcementModalOpen && (
        <AnnouncementDialog
          students={students}
          selectedIds={announcementSelection}
          sending={announcementSending}
          error={announcementError}
          onSend={sendAnnouncement}
          onCancel={() => { setAnnouncementModalOpen(false); setAnnouncementSelection(new Set()); setAnnouncementError('') }}
        />
      )}

    </div>
  )
}
