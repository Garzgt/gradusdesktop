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
