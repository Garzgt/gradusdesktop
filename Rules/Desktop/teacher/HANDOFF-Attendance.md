# Gradus Desktop — Attendance Feature Handoff

This document is the context transfer for a new chat session continuing the Gradus Desktop teacher app build.
The Class Roster feature is fully complete. The next feature to build is **Attendance**.

---

## Read These Files First (In Order)

1. `Rules/FinalDatabase/GradusTableStructure.sql` — authoritative DB schema for all tables
2. `Rules/Desktop/teacher/README.md` — full teacher workflow (encode → compute → validate → post → student view)
3. `Rules/Desktop/teacher/Sidebar.md` — nav structure and sub-menu definitions
4. `Rules/Desktop/teacher/Blank-GradeSheet-Implementation.md` — formula logic, ATT sheet behavior, DRP/FA rules
5. `Rules/paper/gradus-concept.txt` — broader product context
6. `Rules/RulesAndGuidelines.txt` — dev principles and conventions

---

## Tech Stack (Non-Negotiable)

- **Electron + React + Vite** via `electron-vite`
- **CSS Modules only** — zero Tailwind, zero styled-components
- **Brand colors**: dark blue `#1e3a8a` / `#163172` (primary), red `#b91c1c` (danger)
- **Supabase** (PostgREST + RLS) — `@/config/supabase` alias
- **Auth hook**: `useAuthSession()` → `{ session, profile }` — `session.user.id` is the auth UID
- **No inline styles** unless truly dynamic (e.g., column widths computed from data)
- Teacher data access is RLS-scoped — all queries must filter by `teacher_id` or `class_offering_id`

---

## Selected Assignment Prop Shape

Every page in the teacher app receives `selectedAssignment` from the parent layout:

```js
selectedAssignment = {
  teacher_id,          // UUID — the teacher's row in public.teachers
  subject_id,          // UUID
  program_id,          // UUID
  term_id,             // UUID
  subjects: {
    subject_code,      // e.g. "CS 101"
    title,
    year_level,        // 1–4
    semester           // 1 or 2
  },
  programs: { code }   // e.g. "BSIT"
}
```

`class_offering_id` is NOT in this prop — it must be resolved via `ensureClassOffering(...)` from `classRosterService.js`.

---

## Class Roster Feature — Completed Files

All files are under `src/features/ClassRoster/`.

| File | Purpose |
|------|---------|
| `OfficialRosterPage.jsx` | Main roster page — sections list, student grid, inline CRUD |
| `OfficialRosterPage.module.css` | Full grid styles, action buttons, confirm rows, header buttons |
| `AddStudentModal.jsx` | Add student form — lookup-or-create + enroll |
| `AddStudentModal.module.css` | Modal overlay/dialog, 2-col form grid, done state |
| `EditStudentModal.jsx` | Edit student names/sex — student number is read-only |
| `EditStudentModal.module.css` | Matches AddStudentModal pattern |
| `ImportHistoryPanel.jsx` | Slide-in import log panel with undo/restore per batch |
| `ImportHistoryPanel.module.css` | Panel styles, state badges, safe-note bar |
| `ClearRosterModal.jsx` | Danger-zone hard-delete modal with type-to-confirm |
| `ClearRosterModal.module.css` | Red-themed modal, wrong/ok input states, error banner |
| `ClasslistImportModal.jsx` | Excel import (.xlsx) parser and import flow |
| `services/classRosterService.js` | All Supabase calls for roster operations |

### Key Service Functions (classRosterService.js)

```js
fetchSectionsForProgram(termId, programId, yearLevel?)
ensureClassOffering({ teacherId, subjectId, termId, programId, sectionId })
fetchClassOffering(teacherId, subjectId, termId)
fetchRosterStudents(classOfferingIds)
importClasslist({ classOfferingId, students, teacherUserId, fileName, ... })
removeStudentFromRoster(classStudentId, reason)
restoreStudentToRoster(classStudentId)
lookupStudentByNumber(studentNumber)
enrollStudent({ classOfferingId, studentId })
createAndEnrollStudent({ studentNumber, firstName, ..., classOfferingId })
updateStudent(studentId, { firstName, middleName, lastName, sex })
fetchImportHistory(classOfferingId)
undoImportBatch(importBatchId)     // soft-delete: is_active=false, remove_reason='Import undone'
restoreImportBatch(importBatchId)  // reverses undo only
hardDeleteRoster(classOfferingId)  // hard delete, throws if count===0 (RLS block)
```

### Important Patterns From Roster

**Two-effect split** (for pages with both section-switch UI reset and refresh-triggered data reload):

```js
// Effect 1: reset UI state when section changes
useEffect(() => {
  setSearchQuery(''); setConfirmRow(null); // etc.
}, [activeOfferingId])

// Effect 2: fetch data on section change OR manual refresh
useEffect(() => {
  if (!activeOfferingId) { setStudents([]); return }
  // fetch...
}, [activeOfferingId, refreshKey])
```

Then `setRefreshKey(k => k + 1)` triggers a reload without changing `activeOfferingId`.

**Supabase hard delete silent RLS block** — `.delete()` with no `{ count: 'exact' }` silently deletes 0 rows when RLS blocks. Always use `{ count: 'exact' }` and check `if (count === 0) throw new Error(...)`.

**Soft delete pattern** — `class_students` rows are never physically deleted (except Clear Roster). Removal = `is_active: false, removed_at: now(), remove_reason: reason`.

---

## Attendance Feature — What to Build Next

### Sub-pages (from Sidebar.md §2.4)

1. **Attendance Encoder** — per-meeting attendance entry grid
2. **Midterm Attendance Summary** — totals and computed percentage for midterm period
3. **Final Attendance Summary** — totals and computed percentage for final period

### DB Tables

#### `grade_attendance_entries`

```sql
id                uuid  PK
class_offering_id uuid  FK → class_offerings
student_id        uuid  FK → students
meeting_date      date  NOT NULL
period            enum  NOT NULL   -- 'midterm' | 'final'
attendance_value  numeric NOT NULL -- 10 = present, 5 = late, 0 = absent (confirm exact scale)
meeting_number    integer NOT NULL DEFAULT 1  CHECK >= 1
created_by        uuid  FK → profiles(user_id)
created_at        timestamptz
updated_at        timestamptz
```

No unique constraint is documented — assume `(class_offering_id, student_id, meeting_date, period)` is the logical unique key. Check for upsert behavior.

#### `grade_sheet_settings`

```sql
class_offering_id uuid  PK  FK → class_offerings
semester          smallint  -- 1 or 2
academic_year     text
subject_code      text
subject_description text
class_section     text
class_type        enum      -- 'non_lab' | 'lab'
weight_attendance numeric
weight_quizzes    numeric
weight_activities numeric
weight_recitation numeric
weight_laboratory numeric
weight_major_exam numeric
total_weight      numeric   -- computed column (auto-summed)
is_locked         boolean   DEFAULT false
total_meetings_midterm integer DEFAULT 0
total_meetings_final   integer DEFAULT 0
exam_date_midterm date
exam_date_final   date
```

`total_meetings_midterm` and `total_meetings_final` define the denominator for attendance percentage.

### Attendance Business Logic (from Blank-GradeSheet-Implementation.md)

**ATT Sheet behavior:**
- Midterm attendance entries → sum per student → `midterm_attendance_total`
- Final attendance entries → sum per student → `final_attendance_total`
- `midterm_remainder = 100 - midterm_total` (the ATT!S column logic)
- Final remainder = `midterm_remainder - final_total` (the ATT!AJ column logic)

**DRP/FA trigger:**
- If midterm attendance `<= 40%` → midterm grade = `DRP`
- If final attendance `<= 40%` → final term grade = `FA`
- If midterm = `DRP` → final term grade also = `DRP` (propagated)

**Attendance percentage formula:**
- `attendance_pct = (sum of attendance_value entries / total_meetings) * 100`
- Confirm attendance_value scale: `10 = present`, `5 = late/half`, `0 = absent` — or check existing code

**Transmuted/weighted attendance:**
- `attendance_transmuted = attendance_pct` (the raw % IS the transmuted value for attendance)
- `attendance_weighted = attendance_transmuted * (weight_attendance / 100)`

### Existing Attendance Stubs (Empty Files)

These files exist but are completely empty — build into them:

```
src/features/Attendance/AttendancePage.jsx           (empty)
src/features/Attendance/AttendancePage.module.css    (empty)
src/features/Attendance/components/AttendanceEncoderGrid.jsx    (empty)
src/features/Attendance/components/AttendanceEncoderGrid.module.css (empty)
src/features/Attendance/components/AttendanceSummaryPanel.jsx   (empty)
src/features/Attendance/components/AttendanceSummaryPanel.module.css (empty)
src/features/Attendance/services/attendanceService.js           (empty)
```

### Recommended Attendance Encoder UI Behavior

- Teacher selects: **section** (same pattern as OfficialRosterPage — sections dropdown)
- Teacher selects or enters a **meeting date** + **period** (midterm | final) + **meeting number**
- Grid shows all active students as rows, attendance value as a dropdown/button per row
- Values: `P = 10 (Present)`, `L = 5 (Late)`, `A = 0 (Absent)` — confirm with actual grade sheet
- Auto-save per-row (no submit button) or batch save with one "Save" button
- If a date already has entries, load them (upsert on save)
- Show today's date as default

### Recommended Attendance Summary UI Behavior

- Shows each student + their total absences/lates + computed attendance %
- Flag students at risk (attendance approaching ≤40% threshold)
- Read-only; sourced from `grade_attendance_entries` aggregated by student

---

## DB Access Patterns to Know

**Get teacher row from auth UID:**

```js
// public.teachers table (NOT teacher_profiles — that table doesn't exist)
const { data } = await supabase
  .from('teachers')
  .select('id, user_id')
  .eq('user_id', session.user.id)
  .single()
```

**Resolving class_offering_id** (use `ensureClassOffering` from classRosterService — it upserts):

```js
import { ensureClassOffering } from '../ClassRoster/services/classRosterService'
const classOfferingId = await ensureClassOffering({
  teacherId, subjectId, termId, programId, sectionId
})
```

**Fetching active students for a class offering:**

```js
const { data } = await supabase
  .from('class_students')
  .select('student_id, students(id, first_name, middle_name, last_name, student_number)')
  .eq('class_offering_id', classOfferingId)
  .eq('is_active', true)
  .order('students(last_name)', { ascending: true })
```

---

## Conventions to Follow

- File naming: `PascalCase` for components, `camelCase` for service files
- CSS class naming: `camelCase` (`.cardHeader`, `.tableRow`, `.actionBtn`)
- Never show raw Supabase error messages to teacher — wrap in friendly UI
- All teacher queries must be RLS-safe — teacher only sees their own `class_offering_id` rows
- `useAuthSession()` is the only auth hook — never use `supabase.auth.getSession()` directly
- Keep service functions pure: one DB operation per function, throw on error
- No `console.log` left in production code
