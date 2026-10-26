# Schema Migrations Log

`GradusTableStructure.sql` is a read-only dump — never edit it directly. This file logs the actual `ALTER`/`CREATE`/`DROP` statements applied by hand in the Supabase SQL editor, per `README.md`'s "drop a query so I can paste it in Supabase SQL editor" convention.

## Dynamic Quiz/Activity columns (5 → 10 slots)
**Date:** 2026-10-26
**Status:** Not yet applied — run this in the Supabase SQL editor before the matching code ships to a teacher's machine.

### Problem
Quizzes and Activities were hardcoded to exactly 5 columns each (`q1_score..q5_score`/`a1_score..a5_score` on `grade_components`, `q1_max..q5_max`/`q1_date..q5_date` + activity twins on `grade_period_settings`), with no way for a teacher to add a 6th. Widened the cap to 10 of each so the Scores sheet can start at 1 column per group and let the teacher add more, mirroring how Attendance meeting columns already grow.

Purely additive — no existing data touched, no RLS changes needed (RLS is row-scoped, not column-scoped, so it already covers the new columns). `grade_sheet_settings` (legacy class-wide duplicate) was deliberately left alone — nothing ever writes a teacher-edited value into its `q*_max`/`a*_max` columns.

### What Was Added
```sql
-- grade_components: new score columns — nullable numeric, matching q1_score..q5_score exactly.
-- NOT "NOT NULL DEFAULT 0" — an unscored student must stay NULL, never coerced to 0.
ALTER TABLE public.grade_components
  ADD COLUMN q6_score numeric, ADD COLUMN q7_score numeric, ADD COLUMN q8_score numeric,
  ADD COLUMN q9_score numeric, ADD COLUMN q10_score numeric,
  ADD COLUMN a6_score numeric, ADD COLUMN a7_score numeric, ADD COLUMN a8_score numeric,
  ADD COLUMN a9_score numeric, ADD COLUMN a10_score numeric;

-- grade_period_settings: new max + date columns — matching q1_max..q5_max / q1_date..q5_date exactly.
ALTER TABLE public.grade_period_settings
  ADD COLUMN q6_max numeric NOT NULL DEFAULT 0, ADD COLUMN q7_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN q8_max numeric NOT NULL DEFAULT 0, ADD COLUMN q9_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN q10_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN a6_max numeric NOT NULL DEFAULT 0, ADD COLUMN a7_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN a8_max numeric NOT NULL DEFAULT 0, ADD COLUMN a9_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN a10_max numeric NOT NULL DEFAULT 0,
  ADD COLUMN q6_date text, ADD COLUMN q7_date text, ADD COLUMN q8_date text,
  ADD COLUMN q9_date text, ADD COLUMN q10_date text,
  ADD COLUMN a6_date text, ADD COLUMN a7_date text, ADD COLUMN a8_date text,
  ADD COLUMN a9_date text, ADD COLUMN a10_date text;
```

### Code changed to match
- `src/features/Gradebook/services/scoreBreakdownHelpers.js` — `QUIZ_KEYS`/`ACT_KEYS` widened from 5 to `QUIZ_CAP`/`ACT_CAP` (10) generated entries; single source of truth for the cap.
- `src/features/Gradebook/ComponentScores/hooks/usePeriodScoreSheet.js` — reads/writes all 10 slots; added `committedMaxes` (only updates on save, not every keystroke) so the Scores sheet's column count can't shift mid-type.
- `src/features/Gradebook/ComponentScores/ComponentScoresPage.jsx` — column count per period/group is now derived from how many slots are actually configured (always exactly one trailing blank "add" column, capped at 10); added a "+"/"−" control in the Quizzes/Activity header band, matching Attendance's existing meeting-column control.
- `src/features/Gradebook/ComponentScores/services/componentScoresService.js`, `src/features/Gradebook/GradingSettings/services/gradingSettingsService.js` — `.select()`/record-builder field lists generated from `QUIZ_KEYS`/`ACT_KEYS` instead of hand-typed.

### Notes
- Raising the cap further later: one more additive `ALTER TABLE` batch (same shape, next numbers) + bump `QUIZ_CAP`/`ACT_CAP` in `scoreBreakdownHelpers.js`. No other redesign needed.
- `grades`, `grade_audit_logs`, and the offline-sync/notification pipelines were confirmed to reference none of these columns by name — unaffected by this migration.

## Per-student auto-notify eligibility (`notify_enabled`)
**Date:** 2026-10-26
**Status:** Not yet applied — run this in the Supabase SQL editor before the matching code ships to a teacher's machine.

### Problem
The Scores sheet auto-notifies students about score changes right after every autosave (unchanged core behavior). The teacher wanted the ability to exclude specific students from that automatic notify, without turning the automation off entirely — and wanted it to be ONE flag per student shared across Midterm and Final Term, not two separate ones. Since that's a per-enrollment preference rather than per-period grade data, it lives on `class_students` (one row per student per class offering already) rather than on `grade_components` (one row per student per PERIOD — would have meant two separate flags per student, which was explicitly rejected).

### What Was Added
```sql
ALTER TABLE public.class_students
  ADD COLUMN notify_enabled boolean NOT NULL DEFAULT true;
```

Purely additive, no data migration, no RLS changes (row-scoped, not column-scoped).

### Code changed to match
- `src/features/Attendance/services/attendanceService.js` — `fetchActiveStudents` (the shared roster fetch used by both the Attendance and Scores pages) now selects `notify_enabled` alongside the existing student fields and returns it as `notifyEnabled`.
- `src/features/Gradebook/ComponentScores/services/componentScoresService.js` — `computeNotificationCandidates` now also fetches each student's `class_students.notify_enabled` and skips anyone whose flag is `false` before building that period's notification/dedup-log entries. New `setStudentNotifyEnabled(classOfferingId, studentId, enabled)` / `applyStudentNotifyEnabledOnline(...)` — a direct, immediate `UPDATE` on `class_students` (not bundled into any score-save cycle, since that table isn't deleted/reinserted the way `grade_components` is), queued offline via a new `QUEUE_OP.SET_STUDENT_NOTIFY_ENABLED` (`src/constants/syncStatus.js`, replayed in `src/services/syncRunner.js`). `doAutoSave` (`usePeriodScoreSheet.js`) still fires the automatic notify after every save, same as it always has — this is the only thing that changed about who it includes.
- `src/features/Gradebook/ComponentScores/ComponentScoresPage.jsx` — a single "Auto-Notify Students" toggle swaps the frozen No. column between row numbers and per-student checkboxes bound to this one shared flag (header checkbox = select/deselect all; applies to both periods at once). Toggling the button does not send anything by itself — it only opens/closes editing of who the next automatic notify (either period) will include. A `notifyEligibilityInFlight` ref, passed into both `usePeriodScoreSheet` instances, is awaited before either period's auto-notify reads eligibility — same reasoning `maxSaveInFlight` already has for header-settings saves — so a just-flipped checkbox is never read as stale.

### Notes
- A student excluded this way is skipped entirely in the diff for BOTH periods — neither logged nor sent — so re-enabling them later surfaces everything that piled up while they were off, instead of it having been silently marked "seen."
- A score edit made while unchecked is debounced (~600ms), same as any score edit — if the teacher re-checks the student before that save actually fires, the save would otherwise run AFTER the toggle and read the NEW eligibility, auto-notifying an edit that was genuinely made while they were supposed to be silenced. Fixed by having the eligibility toggle (`applyStudentNotifyEnabled`, `ComponentScoresPage.jsx`) flush any pending autosave in both periods (`flushPendingSave`, new on `usePeriodScoreSheet.js`, forces `doAutoSave` to run immediately instead of waiting out its timer) *before* writing the new eligibility — so that pending save is always evaluated under whatever eligibility was current right before the toggle, never the one right after.
- **Reverted (2026-10-26):** an earlier version of this feature also cleared the student's `grade_finalize_notifications` rows on uncheck, meaning to fix one narrow case — a grade edited while unchecked, then reverted to exactly its old logged value after re-checking, stays silent since nothing looks "changed." That's actually correct behavior, not a bug: if the current grade matches what the student was already told, there's nothing new to say. The clear's real effect was much bigger than intended — it wiped EVERY item's history for that student (all quizzes/activities/recitation/exam, both periods), not just the one being edited, so editing a single quiz after any uncheck made every OTHER already-known, unchanged item look "new" too and get renotified alongside it. See `applyStudentNotifyEnabledOnline`'s comment in `componentScoresService.js` for the full reasoning.
