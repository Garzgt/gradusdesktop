# Gradus Desktop — Handoff (Session 2)

## What Was Built This Session

### 1. Dashboard Page — fully connected to Supabase
- **File:** `src/features/Dashboard/DashboardPage.jsx`
- **CSS:** `src/features/Dashboard/DashboardPage.module.css`
- **Service:** `src/features/Dashboard/services/dashboardService.js`

**UI layout:**
- Term card (top) — shows active academic term: school_year, semester, start/end dates, Active badge
- 4 Stat cards — Assigned Subjects, Draft Grades, Posted Grades, Total Students
  - Layout: icon left (rounded square), uppercase label, big number, subtitle text
- Two-column body: My Classes This Term (left) + Notifications (right)
- Skeleton shimmer loading state on all cards

**Data sources (real queries):**
- `academic_terms` → `.eq('is_active', true)` — columns: `school_year`, `semester`, `start_date`, `end_date`, `is_locked`
- `teachers` → `.eq('user_id', userId)` — gets teacher record
- `teacher_subject_assignments` → `.eq('teacher_id', teacherId).eq('term_id', termId)` — joined with `subjects(subject_code, title, credit_units, year_level, semester)` and `programs(code)`

**Stubbed (no RLS yet — returns defaults to avoid 404 errors):**
- `fetchGradeStatusCounts()` → returns `{ draft: 0, posted: 0, noGrades: 0 }`
- `fetchStudentCount()` → returns `0`
- `fetchRecentNotifications()` → returns `[]`
- Reason: `class_offerings` and `notifications` tables return 404 because teacher role has no RLS grants yet. The `notifications` RLS policy also references a non-existent `public.admin_profile` table causing a DB error.

**Navigator wired:** `TeacherDesktopNavigator.jsx` renders `<DashboardPage />` for `ROUTES.DASHBOARD`.

---

### 2. Key DB Schema Facts Discovered
- `academic_terms` has `school_year` (text) + `semester` (smallint 1 or 2) — NOT `name`/`academic_year`
- `class_offerings` is **never written to** by any current code — the publish action only sets `academic_terms.is_locked = true`
- Schedule data lives in `schedule_entries` (teacher_id, section_id, subject_id, day_of_week, start_time, end_time)
- Teacher subject assignments live in `teacher_subject_assignments` (teacher_id, subject_id, term_id, program_id)
- `notifications` table uses `recipient_user_id` (not `teacher_id`)
- `subjects` table uses `subject_code` + `title` (not `code`/`description`)
- `sections` table uses `section_code` (not `name`)

---

### 3. Navigator Shell (done in previous session, stable)
- **File:** `src/navigation/TeacherDesktopNavigator.jsx`
- **CSS:** `src/navigation/TeacherDesktopNavigator.module.css`
- Header: logo | divider | "Teacher Platform" | teacher name | Sign out
- Sidebar: accordion nav with SVG icons, all submenus, logout pinned at bottom
- Active state: white text + subtle bg highlight (NO colored left border)
- Breadcrumbs: route-config-driven, all pages covered
- All other routes still render `<PlaceholderPage />`

---

## What Needs To Be Built Next (in order)

### Priority 1 — My Classes
**Route:** `ROUTES.ACTIVE_CLASSES` (under My Classes)
- List of subjects assigned to the teacher for the active term
- Source: `teacher_subject_assignments` joined with `subjects`, `programs`
- Each row: subject code, title, program, year level, semester, credit units
- Click a class → navigate to that class's sub-pages (roster, gradebook, etc.)
- Need a selected class context (store selected offering ID in state or context)

**Route:** `ROUTES.ARCHIVED_CLASSES`
- Same but filter by past/inactive terms — read-only view

### Priority 2 — Class Roster
**Route:** `ROUTES.OFFICIAL_ROSTER`
- Source: `class_students` joined with `students`
- Requires a class to be selected first
- Columns: student number, name, program, year level, status

**Route:** `ROUTES.ENROLLMENT_CHANGES`
- Students added/removed manually

### Priority 3 — Gradebook
1. `ROUTES.GRADING_SETTINGS` — weights per component, uses `grade_sheet_settings`
2. `ROUTES.COMPONENT_SCORES` — enter scores per student, uses `grade_components`
3. `ROUTES.MIDTERM_COMPUTATION` — computed midterm grades
4. `ROUTES.FINAL_COMPUTATION` — final term computation
5. `ROUTES.FINAL_GRADE_VIEW` — final grade summary, uses `grades` table
6. `ROUTES.FORMULA_TRACE` — formula breakdown per student

### Priority 4 — Grade Posting
- `ROUTES.DRAFT_RECORDS`, `ROUTES.POSTED_RECORDS`, `ROUTES.REOPEN_REQUESTS`

### Priority 5 — Submission Center
- `ROUTES.TERM_SUBMISSION`, `ROUTES.SUBMISSION_HISTORY`

### Priority 6 — Attendance
- `ROUTES.ATTENDANCE_ENCODER` — uses `grade_attendance_entries`
- `ROUTES.MIDTERM_ATTENDANCE`, `ROUTES.FINAL_ATTENDANCE` — summary views

### Priority 7 — Reports, Notifications, Profile

---

## Important Patterns To Follow

### No Tailwind — CSS Modules only
All styling uses `*.module.css` files. No Tailwind classes anywhere in the desktop app.

### Colors
- Brand maroon: `#701d0b` (header bg, sidebar)
- Sidebar bg: `#28303b`
- Page bg: `#f4f6f9`
- Card bg: `#ffffff`, border: `#e5e9ef`
- Text primary: `#111827`, secondary: `#6b7280`, muted: `#9ca3af`
- **No colored left borders on cards** — user prefers clean neutral cards with no color accents inside pages

### Supabase client
```js
import { supabase } from '@/config/supabase'
```

### Auth session
```js
import { useAuthSession } from '@/hooks/useAuthSession'
const { session, profile } = useAuthSession()
const userId = session?.user?.id
```

### Adding a new page to the navigator
Import the component and add a condition in `TeacherDesktopNavigator.jsx` content area:
```jsx
{currentRoute === ROUTES.ACTIVE_CLASSES
  ? <ActiveClassesPage />
  : currentRoute === ROUTES.DASHBOARD
  ? <DashboardPage />
  : <PlaceholderPage routeKey={currentRoute} />
}
```

### Safe parallel fetching
```js
const [aR, bR] = await Promise.allSettled([fetchA(), fetchB()])
if (aR.status === 'fulfilled') setStateA(aR.value)
if (bR.status === 'fulfilled') setStateB(bR.value)
```

---

## File Structure
```
src/
  features/
    Dashboard/
      DashboardPage.jsx           done
      DashboardPage.module.css    done
      services/
        dashboardService.js       done
  navigation/
    TeacherDesktopNavigator.jsx   done
    TeacherDesktopNavigator.module.css  done
    TeacherRouteConfig.js         done
    routeKeys.js                  done
  AuthSession/
    LoginPage.jsx                 done
    ForgotPasswordPage.jsx        done
    LogoutPage.jsx                done
  context/
    AuthContext.jsx               done
  hooks/
    useAuthSession.js             done
  config/
    supabase.js                   done
  assets/
    images/logo/gradus-logo-new.png

Rules/FinalDatabase/GradusTableStructure.sql   full DB schema reference
```
