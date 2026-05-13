# RLS Policy Changes Log

## class_offerings — RLS Fix
**Date:** 2026-05-13

### Problem
The table had two broken policies (`class_offerings_select_policy` and `class_offerings_write_policy`) that called a function named `current_program_id()`. That function internally queries `public.admin_profile` which does not exist in the database. PostgreSQL evaluates all policies on a table — so even though the teacher-specific policy was correct, the broken function caused the entire query to fail with a 400 error.

### What Was Dropped
```sql
DROP POLICY IF EXISTS "class_offerings_select_policy" ON public.class_offerings;
DROP POLICY IF EXISTS "class_offerings_write_policy" ON public.class_offerings;
```

### What Was Added
```sql
-- Teachers can view class offerings assigned to them
CREATE POLICY "teacher_select_class_offerings"
  ON public.class_offerings
  FOR SELECT
  USING (
    teacher_id IN (
      SELECT id FROM public.teachers WHERE user_id = auth.uid()
    )
  );

-- Teachers can create class offerings for themselves
CREATE POLICY "teacher_insert_class_offerings"
  ON public.class_offerings
  FOR INSERT
  WITH CHECK (
    teacher_id IN (
      SELECT id FROM public.teachers WHERE user_id = auth.uid()
    )
  );
```

### Current Policies on class_offerings
| Policy Name                    | Command |
| ------------------------------ | ------- |
| teacher_select_class_offerings | SELECT  |
| teacher_insert_class_offerings | INSERT  |

### Notes
- Super admin (service_role key) is not affected — service_role bypasses RLS entirely.
- The broken `current_program_id()` function still exists in the database but is no longer called by any policy on this table. It can be dropped separately if needed.
