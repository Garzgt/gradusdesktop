# Handoff: Editable Max Score Row in Gradebook → Scores Tab

## What This Feature Is

In **Gradebook → Scores** tab, the teacher needs to be able to set the **max score** for each quiz/activity column directly inside the scores table — as an editable row pinned just below the column headers. When the teacher types a value and presses **Enter** (or tabs away), it saves immediately to `grade_sheet_settings` in Supabase. No separate Settings page visit required.

---

## Current State (already implemented, do not rewrite)

### DB: `grade_sheet_settings` table columns
```
class_offering_id  uuid  (PK / unique)
class_type         text  ('lab' | 'non_lab')
weight_attendance, weight_quizzes, weight_activities,
weight_recitation, weight_laboratory, weight_major_exam  numeric
q1_max, q2_max, q3_max, q4_max, q5_max                  numeric  ← new
a1_max, a2_max, a3_max, a4_max, a5_max                  numeric  ← new
recitation_max, lab_max, exam_max                        numeric  ← new
is_locked          boolean
```
> If the new columns don't exist yet (migration not run), the fetch service returns `{ ...data, _migrationNeeded: true }`. Check `settings?.q1Max` — if 0 and you suspect migration hasn't run, show a warning.

### Files already written (stable, correct logic — do NOT rewrite unless fixing a bug)

| File | Status |
|------|--------|
| `src/features/Gradebook/utils/gradeCompute.js` | Done |
| `src/features/Gradebook/GradingSettings/services/gradingSettingsService.js` | Done |
| `src/features/Gradebook/GradingSettings/GradingSettingsPage.jsx` | Done |
| `src/features/Gradebook/GradingSettings/GradingSettingsPage.module.css` | Done |
| `src/features/Gradebook/ComponentScores/services/componentScoresService.js` | Done |
| `src/features/Gradebook/ComponentScores/ComponentScoresPage.jsx` | Done — needs max row added |
| `src/features/Gradebook/ComponentScores/ComponentScoresPage.module.css` | Done — needs max row styles added |
| `src/features/Gradebook/GradebookPage.jsx` | Done |

### `settings` prop shape (passed from GradebookPage into ComponentScoresPage)
```js
{
  classType: 'lab' | 'non_lab',
  weightAttendance, weightQuizzes, weightActivities,
  weightRecitation, weightLaboratory, weightMajorExam,
  q1Max, q2Max, q3Max, q4Max, q5Max,    // quiz max scores per item
  a1Max, a2Max, a3Max, a4Max, a5Max,    // activity max scores per item
  recitationMax,   // default 100
  labMax,          // default 30
  examMax,         // default 100
}
```

### Grid column layout (already in ComponentScoresPage)
```js
const fixedLeft  = '28px 88px 1fr'           // # | StudentNo | Name
const quizCols   = '54px 54px 54px 54px 54px' // Q1–Q5
const actCols    = '54px 54px 54px 54px 54px'  // A1–A5
// Non-lab right: '70px 70px 70px 80px'       // Att | Rec | Exam | Grade
// Lab right:     '70px 70px 70px 70px 80px'  // Att | Rec | Lab | Exam | Grade
```

---

## Feature to Implement

### The Max Row

Add a **pinned editable row** immediately below `.tableHead`, before the student rows. It spans the same grid as the header and student rows.

**What each column shows:**

| Column | Max Row content |
|--------|----------------|
| `#` | blank |
| Student No. | blank |
| Full Name | label: `"Max Score"` (small, muted) |
| Q1–Q5 | `<input>` — editable, shows current `q1Max..q5Max` from local state |
| A1–A5 | `<input>` — editable, shows current `a1Max..a5Max` from local state |
| Att. | blank (attendance has no max input — it's auto-computed) |
| Rec. | `<input>` — editable, shows `recitationMax` |
| Lab (lab only) | `<input>` — editable, shows `labMax` |
| Exam | `<input>` — editable, shows `examMax` |
| Grade | blank |

**Behaviour:**
- Teacher types a new value → updates local `localMaxes` state (does NOT save yet)
- Teacher presses **Enter** OR **Tab** away (onBlur) → saves immediately
- On save: call `saveMaxScoresOnly(classOfferingId, localMaxes)` (new service function — see below)
- After save: call `onMaxesSaved()` prop callback (GradebookPage increments `settingsKey` to reload settings)
- Show a small inline `"Saved"` chip near the row for 2 seconds (or reuse the existing `savedChip` style)
- If `settings` is null (no grading settings configured yet): show the max row disabled with placeholder dashes

---

## Implementation Steps

### Step 1 — New service function in `gradingSettingsService.js`

Add at the bottom of the existing file:

```js
export async function saveMaxScoresOnly(classOfferingId, maxScores) {
  const { error } = await supabase
    .from('grade_sheet_settings')
    .update({
      q1_max: maxScores.q1, q2_max: maxScores.q2, q3_max: maxScores.q3,
      q4_max: maxScores.q4, q5_max: maxScores.q5,
      a1_max: maxScores.a1, a2_max: maxScores.a2, a3_max: maxScores.a3,
      a4_max: maxScores.a4, a5_max: maxScores.a5,
      recitation_max: maxScores.recitation,
      lab_max:        maxScores.lab,
      exam_max:       maxScores.exam,
    })
    .eq('class_offering_id', classOfferingId)
  if (error) throw error
}
```

> Uses `.update()` not `.upsert()` — only updates max columns, leaves weights/class_type untouched.
> This requires a row to already exist in `grade_sheet_settings`. If the teacher hasn't saved Settings yet, this will silently update 0 rows. Add a guard: if save returns no error but nothing was updated, show "Save Grading Settings first."

### Step 2 — Update `ComponentScoresPage` props

Add `onMaxesSaved` as an optional prop:

```jsx
export default function ComponentScoresPage({ classOfferingId, settings, onMaxesSaved })
```

### Step 3 — Local max state in `ComponentScoresPage`

Add state initialized from `settings`:

```js
const [localMaxes, setLocalMaxes] = useState({
  q1:0, q2:0, q3:0, q4:0, q5:0,
  a1:0, a2:0, a3:0, a4:0, a5:0,
  recitation:100, lab:30, exam:100,
})
const [maxSaved, setMaxSaved] = useState(false)
const [maxSaving, setMaxSaving] = useState(false)
```

Sync from settings when settings prop changes:

```js
useEffect(() => {
  if (!settings) return
  setLocalMaxes({
    q1: settings.q1Max ?? 0,   q2: settings.q2Max ?? 0,
    q3: settings.q3Max ?? 0,   q4: settings.q4Max ?? 0,
    q5: settings.q5Max ?? 0,
    a1: settings.a1Max ?? 0,   a2: settings.a2Max ?? 0,
    a3: settings.a3Max ?? 0,   a4: settings.a4Max ?? 0,
    a5: settings.a5Max ?? 0,
    recitation: settings.recitationMax ?? 100,
    lab:        settings.labMax        ?? 30,
    exam:       settings.examMax       ?? 100,
  })
}, [settings])
```

### Step 4 — Save handler

```js
async function handleMaxSave() {
  if (maxSaving || !classOfferingId) return
  setMaxSaving(true)
  try {
    await saveMaxScoresOnly(classOfferingId, localMaxes)
    setMaxSaved(true)
    setTimeout(() => setMaxSaved(false), 2000)
    onMaxesSaved?.()
  } catch (e) {
    setError(`Max save failed: ${e.message}`)
  } finally {
    setMaxSaving(false)
  }
}
```

### Step 5 — Max row JSX

Insert this between the `tableHead` div and the student rows `filteredStudents.map(...)`:

```jsx
{/* ── Max Score Row ── */}
<div className={styles.maxRow} style={{ gridTemplateColumns: gridCols }}>
  <span />
  <span />
  <span className={styles.maxRowLabel}>
    Max Score
    {maxSaved && <span className={styles.maxSavedChip}>Saved</span>}
  </span>

  {/* Quiz maxes */}
  {QUIZ_KEYS.map((_, i) => (
    <div key={i} className={`${styles.maxCell} ${i === 0 ? styles.groupStartCell : ''}`}>
      <input
        type="number"
        className={styles.maxCellInput}
        min="0" step="1"
        value={localMaxes[`q${i+1}`] || ''}
        placeholder="0"
        disabled={!settings}
        onChange={e => setLocalMaxes(prev => ({ ...prev, [`q${i+1}`]: e.target.value === '' ? 0 : Number(e.target.value) }))}
        onBlur={handleMaxSave}
        onKeyDown={e => { if (e.key === 'Enter') { e.target.blur() } }}
      />
    </div>
  ))}

  {/* Activity maxes */}
  {ACT_KEYS.map((_, i) => (
    <div key={i} className={`${styles.maxCell} ${i === 0 ? styles.groupStartCell : ''}`}>
      <input
        type="number"
        className={styles.maxCellInput}
        min="0" step="1"
        value={localMaxes[`a${i+1}`] || ''}
        placeholder="0"
        disabled={!settings}
        onChange={e => setLocalMaxes(prev => ({ ...prev, [`a${i+1}`]: e.target.value === '' ? 0 : Number(e.target.value) }))}
        onBlur={handleMaxSave}
        onKeyDown={e => { if (e.key === 'Enter') { e.target.blur() } }}
      />
    </div>
  ))}

  {/* Attendance — no max */}
  <div className={`${styles.maxCell} ${styles.groupStartCell}`} />

  {/* Recitation max */}
  <div className={styles.maxCell}>
    <input
      type="number"
      className={styles.maxCellInput}
      min="1" step="1"
      value={localMaxes.recitation || ''}
      placeholder="100"
      disabled={!settings}
      onChange={e => setLocalMaxes(prev => ({ ...prev, recitation: e.target.value === '' ? 100 : Number(e.target.value) }))}
      onBlur={handleMaxSave}
      onKeyDown={e => { if (e.key === 'Enter') { e.target.blur() } }}
    />
  </div>

  {/* Lab max (lab only) */}
  {isLab && (
    <div className={styles.maxCell}>
      <input
        type="number"
        className={styles.maxCellInput}
        min="1" step="1"
        value={localMaxes.lab || ''}
        placeholder="30"
        disabled={!settings}
        onChange={e => setLocalMaxes(prev => ({ ...prev, lab: e.target.value === '' ? 30 : Number(e.target.value) }))}
        onBlur={handleMaxSave}
        onKeyDown={e => { if (e.key === 'Enter') { e.target.blur() } }}
      />
    </div>
  )}

  {/* Exam max */}
  <div className={styles.maxCell}>
    <input
      type="number"
      className={styles.maxCellInput}
      min="1" step="1"
      value={localMaxes.exam || ''}
      placeholder="100"
      disabled={!settings}
      onChange={e => setLocalMaxes(prev => ({ ...prev, exam: e.target.value === '' ? 100 : Number(e.target.value) }))}
      onBlur={handleMaxSave}
      onKeyDown={e => { if (e.key === 'Enter') { e.target.blur() } }}
    />
  </div>

  {/* Grade column — blank */}
  <span />
</div>
```

### Step 6 — Update column header to read from `localMaxes` (not `settings`)

The headers currently show `qMaxes[i]` (derived from `settings`). After adding local state, derive from `localMaxes` instead so the header updates immediately when teacher types, before saving:

```js
// Replace these lines:
const qMaxes = getQMaxes(settings)
const aMaxes = getAMaxes(settings)

// With:
const qMaxes = QUIZ_KEYS.map((_, i) => Number(localMaxes[`q${i+1}`]) || 0)
const aMaxes = ACT_KEYS.map((_, i)  => Number(localMaxes[`a${i+1}`]) || 0)
```

Also update the `liveGrade` and `buildSaveRow` calls to pass `localMaxes`-based settings instead of the raw `settings` prop, OR pass `localMaxes` separately:

```js
// Build a merged settings object for grade computation
const effectiveSettings = settings ? {
  ...settings,
  q1Max: localMaxes.q1, q2Max: localMaxes.q2, q3Max: localMaxes.q3,
  q4Max: localMaxes.q4, q5Max: localMaxes.q5,
  a1Max: localMaxes.a1, a2Max: localMaxes.a2, a3Max: localMaxes.a3,
  a4Max: localMaxes.a4, a5Max: localMaxes.a5,
  recitationMax: localMaxes.recitation,
  labMax:        localMaxes.lab,
  examMax:       localMaxes.exam,
} : null
```

Then replace all `settings` references in `liveGrade(...)` and `buildSaveRow(...)` with `effectiveSettings`.

### Step 7 — Wire `onMaxesSaved` in `GradebookPage.jsx`

The parent already has `settingsKey` for triggering a settings reload. Pass `onMaxesSaved`:

```jsx
{subTab === 'scores' && (
  <ComponentScoresPage
    key={activeOfferingId}
    classOfferingId={activeOfferingId}
    settings={settings}
    onMaxesSaved={() => setSettingsKey(k => k + 1)}
  />
)}
```

---

### Step 8 — CSS additions to `ComponentScoresPage.module.css`

Add these classes:

```css
/* ── Max score row ───────────────────────────────────────────── */
.maxRow {
  display: grid;
  align-items: center;
  padding: 5px 16px;
  background: #f0f4ff;
  border-bottom: 2px solid #dbeafe;
  gap: 8px;
  flex-shrink: 0;
  min-width: max-content;
  width: 100%;
}

.maxRowLabel {
  font-size: 0.65rem;
  font-weight: 700;
  color: #1e3a8a;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  display: flex;
  align-items: center;
  gap: 8px;
}

.maxSavedChip {
  font-size: 0.62rem;
  font-weight: 700;
  color: #15803d;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 20px;
  padding: 1px 8px;
}

.maxCell {
  display: flex;
  align-items: center;
  justify-content: center;
}

.maxCellInput {
  width: 100%;
  max-width: 52px;
  padding: 3px 4px;
  border: 1px solid #bfdbfe;
  border-radius: 5px;
  font-size: 0.75rem;
  font-family: inherit;
  font-weight: 700;
  color: #1e3a8a;
  background: #eff6ff;
  outline: none;
  text-align: center;
  transition: border-color 0.13s, background 0.13s;
}
.maxCellInput:focus { border-color: #1e3a8a; background: #ffffff; }
.maxCellInput:disabled { opacity: 0.4; cursor: not-allowed; }
```

---

## Import to Add

In `ComponentScoresPage.jsx`, add `saveMaxScoresOnly` to the service import:

```js
import {
  fetchActiveStudents,
  fetchComponentScores,
  fetchAttendancePcts,
  saveComponentScores,
} from './services/componentScoresService'
import { saveMaxScoresOnly } from '../GradingSettings/services/gradingSettingsService'
```

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| No `grade_sheet_settings` row yet | `saveMaxScoresOnly` does `.update()` which affects 0 rows silently. Show error "Save Grading Settings first." |
| Teacher clears an input (empty string) | Default back to 0 (quizzes/activities) or the column default (rec=100, lab=30, exam=100) |
| `is_locked = true` | Max inputs should be read-only. Check `settings?.isLocked` and add `readOnly={settings?.isLocked}` to each max input |
| Multiple quick blurs | `maxSaving` flag prevents concurrent saves |

---

## Summary of Files to Touch

| File | Change |
|------|--------|
| `GradingSettings/services/gradingSettingsService.js` | Add `saveMaxScoresOnly()` export |
| `ComponentScores/ComponentScoresPage.jsx` | Add `localMaxes` state + max row JSX + `effectiveSettings` merge + `onMaxesSaved` prop |
| `ComponentScores/ComponentScoresPage.module.css` | Add `.maxRow`, `.maxCell`, `.maxCellInput`, `.maxRowLabel`, `.maxSavedChip` |
| `GradebookPage.jsx` | Pass `onMaxesSaved={() => setSettingsKey(k => k + 1)}` to `ComponentScoresPage` |
