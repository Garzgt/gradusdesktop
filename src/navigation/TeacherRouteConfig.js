import { ROUTES } from './routeKeys'

export const TEACHER_ROUTES = [
  {
    key: ROUTES.DASHBOARD,
    label: 'Dashboard',
    icon: 'dashboard',
  },
  {
    key: ROUTES.MY_CLASSES,
    label: 'My Classes',
    icon: 'classes',
    children: [
      { key: ROUTES.ACTIVE_CLASSES,   label: 'Active Term Classes' },
      { key: ROUTES.ARCHIVED_CLASSES, label: 'Archived Classes' },
    ],
  },
  {
    key: ROUTES.CLASS_ROSTER,
    label: 'Class Roster',
    icon: 'roster',
    children: [
      { key: ROUTES.OFFICIAL_ROSTER,    label: 'Official Roster' },
      { key: ROUTES.ENROLLMENT_CHANGES, label: 'Enrollment Changes' },
    ],
  },
  {
    key: ROUTES.ATTENDANCE,
    label: 'Attendance',
    icon: 'attendance',
    children: [
      { key: ROUTES.ATTENDANCE_ENCODER, label: 'Attendance Encoder' },
      { key: ROUTES.MIDTERM_ATTENDANCE, label: 'Midterm Summary' },
      { key: ROUTES.FINAL_ATTENDANCE,   label: 'Final Summary' },
    ],
  },
  {
    key: ROUTES.GRADEBOOK,
    label: 'Gradebook',
    icon: 'gradebook',
    children: [
      { key: ROUTES.GRADING_SETTINGS,    label: 'Grading Settings' },
      { key: ROUTES.COMPONENT_SCORES,    label: 'Component Scores' },
      { key: ROUTES.MIDTERM_COMPUTATION, label: 'Midterm Computation' },
      { key: ROUTES.FINAL_COMPUTATION,   label: 'Final Term Computation' },
      { key: ROUTES.FINAL_GRADE_VIEW,    label: 'Final Grade View' },
      { key: ROUTES.FORMULA_TRACE,       label: 'Formula Trace' },
    ],
  },
  {
    key: ROUTES.POSTING,
    label: 'Grade Posting',
    icon: 'posting',
    children: [
      { key: ROUTES.DRAFT_RECORDS,   label: 'Draft Records' },
      { key: ROUTES.POSTED_RECORDS,  label: 'Posted Records' },
      { key: ROUTES.REOPEN_REQUESTS, label: 'Reopen Requests' },
    ],
  },
  {
    key: ROUTES.SUBMISSION,
    label: 'Submission Center',
    icon: 'submission',
    children: [
      { key: ROUTES.TERM_SUBMISSION,    label: 'End-of-Term Submission' },
      { key: ROUTES.SUBMISSION_HISTORY, label: 'Submission History' },
    ],
  },
  {
    key: ROUTES.NOTIFICATIONS,
    label: 'Notifications',
    icon: 'notifications',
  },
  {
    key: ROUTES.REPORTS,
    label: 'Reports & Exports',
    icon: 'reports',
    children: [
      { key: ROUTES.GRADE_SHEET_EXPORT, label: 'Grade Sheet Export' },
      { key: ROUTES.ATTENDANCE_EXPORT,  label: 'Attendance Report' },
      { key: ROUTES.SUBMISSION_SUMMARY, label: 'Submission Summary' },
    ],
  },
  {
    key: ROUTES.PROFILE,
    label: 'Profile',
    icon: 'profile',
  },
]
