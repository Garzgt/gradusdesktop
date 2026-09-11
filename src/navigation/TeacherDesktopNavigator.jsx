import React, { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { useSyncStatus } from '@/hooks/useSyncStatus'
import LogoutPage from '@/AuthSession/LogoutPage'
import gradusLogo from '@/assets/images/logo/gradus-logo-new.png'
import DashboardPage from '@/features/Dashboard/DashboardPage'
import ActiveClassesPage from '@/features/MyClasses/ActiveClassesPage'
import ArchivedClassesPage from '@/features/MyClasses/ArchivedClassesPage'
import { fetchTermLockStatus } from '@/features/MyClasses/services/classesService'
import { fetchGradingSettings } from '@/features/Gradebook/GradingSettings/services/gradingSettingsService'
import OfficialRosterPage from '@/features/ClassRoster/OfficialRosterPage'
import AttendancePage from '@/features/Attendance/AttendancePage'
import GradebookPage, { normalizeSettings, isSettingsConfigured } from '@/features/Gradebook/GradebookPage'
import ComponentScoresPage from '@/features/Gradebook/ComponentScores/ComponentScoresPage'
import GradePostingPage from '@/features/GradePosting/GradePostingPage'
import SubmissionCenterPage from '@/features/SubmissionCenter/SubmissionCenterPage'
import ProfilePage from '@/features/Profile/ProfilePage'
import styles from './TeacherDesktopNavigator.module.css'

// ── SVG Icons ─────────────────────────────────────────────────────────────────
const ICONS = {
  dashboard: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
      <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
    </svg>
  ),
  classes: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
    </svg>
  ),
  roster: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  ),
  scores: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <path d="M3 9h18M3 15h18M9 3v18"/>
    </svg>
  ),
  attendance: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
      <path d="M9 16l2 2 4-4"/>
    </svg>
  ),
  gradebook: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="14"/>
    </svg>
  ),
  posting: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
    </svg>
  ),
  submission: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 11 12 14 22 4"/>
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
    </svg>
  ),
  profile: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
    </svg>
  ),
  back: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6"/>
    </svg>
  ),
}

// ── Tab configs ───────────────────────────────────────────────────────────────
const APP_TABS = [
  { key: 'dashboard',     label: 'Dashboard',     icon: 'dashboard'     },
  { key: 'classes',       label: 'My Classes',    icon: 'classes'       },
  { key: 'profile',       label: 'Profile',       icon: 'profile'       },
]

const WORKSPACE_TABS = [
  { key: 'roster',     label: 'Roster',        icon: 'roster'     },
  // Unlike every other tab, this one doesn't swap what <main> renders underneath the workspace
  // chrome — it opens the full-screen sheet over everything (see scoresFullScreen below), which
  // leaves whatever tab was last active still selected so the sheet's back control returns there.
  { key: 'scores',     label: 'Scores',        icon: 'scores', fullScreen: true },
  // Summary only — the encoding it used to hold moved to the Scores sheet's Attendance view.
  { key: 'attendance', label: 'Attendance Summary', icon: 'attendance' },
  { key: 'gradebook',  label: 'Gradebook',     icon: 'gradebook'  },
  { key: 'posting',    label: 'Finalize Grades', icon: 'posting'    },
  { key: 'submission', label: 'Submission',    icon: 'submission' },
]

// ── My Classes sub-tabs ───────────────────────────────────────────────────────
function MyClassesView({ classesTab, onTabChange, onClassSelect, onArchivedClassSelect }) {
  return (
    <div className={styles.myClassesWrap}>
      <div className={styles.classesSubNav}>
        <button
          className={`${styles.subNavBtn} ${classesTab === 'active' ? styles.subNavActive : ''}`}
          onClick={() => onTabChange('active')}
        >
          Active Term
        </button>
        <button
          className={`${styles.subNavBtn} ${classesTab === 'archived' ? styles.subNavActive : ''}`}
          onClick={() => onTabChange('archived')}
        >
          Archived
        </button>
      </div>

      <div className={styles.myClassesContent}>
        {classesTab === 'active'
          ? <ActiveClassesPage onClassSelect={onClassSelect} />
          : <ArchivedClassesPage onClassSelect={onArchivedClassSelect} />
        }
      </div>
    </div>
  )
}

// ── Workspace placeholder ─────────────────────────────────────────────────────
function WorkspacePlaceholder({ tab, assignment }) {
  const found = WORKSPACE_TABS.find(t => t.key === tab)
  const label = found?.label ?? tab
  const sub   = assignment?.subjects ?? {}
  return (
    <div className={styles.wplaceholder}>
      <div className={styles.wplaceholderIcon}>{ICONS[found?.icon] ?? null}</div>
      <div className={styles.wplaceholderLabel}>{label}</div>
      {sub.title && (
        <div className={styles.wplaceholderClass}>{sub.subject_code} — {sub.title}</div>
      )}
      <div className={styles.wplaceholderMsg}>This section is under construction.</div>
    </div>
  )
}

// ── Failed sync panel ────────────────────────────────────────────────────────
const OP_TYPE_LABELS = {
  save_components:           'Component scores',
  save_attendance:           'Attendance',
  save_settings:             'Grading settings',
  post_grades:               'Finalize grades',
  unpost_grades:             'Unfinalize grades',
  save_max_scores:           'Max scores',
  save_lock_state:           'Lock/unlock grades',
  save_period_settings:      'Period settings',
  save_incentive:            'SOG incentive',
  save_grade_incentive:      'Grade incentive',
  delete_attendance_meeting: 'Delete attendance meeting',
  add_student:               'Add student',
  remove_student:            'Remove student',
  restore_student:           'Restore student',
}

function formatFailedDate(iso) {
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}

function FailedSyncPanel({ fetchFailedItems, retryFailedItem, dismissFailedItem, onClose }) {
  const [items, setItems]     = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId]   = useState(null)

  useEffect(() => {
    let cancelled = false
    fetchFailedItems().then(data => { if (!cancelled) { setItems(data); setLoading(false) } })
    return () => { cancelled = true }
  }, [fetchFailedItems])

  async function handleRetry(id) {
    setBusyId(id)
    await retryFailedItem(id)
    setItems(prev => prev.filter(i => i.id !== id))
    setBusyId(null)
  }

  async function handleDismiss(id) {
    setBusyId(id)
    await dismissFailedItem(id)
    setItems(prev => prev.filter(i => i.id !== id))
    setBusyId(null)
  }

  return (
    <div className={styles.failedPanelOverlay} onClick={onClose}>
      <div className={styles.failedPanel} onClick={e => e.stopPropagation()}>
        <div className={styles.failedPanelHeader}>
          <span>Sync failures</span>
          <button className={styles.failedPanelClose} onClick={onClose}>×</button>
        </div>
        <div className={styles.failedPanelBody}>
          {loading ? (
            <div className={styles.failedPanelEmpty}>Loading…</div>
          ) : items.length === 0 ? (
            <div className={styles.failedPanelEmpty}>Nothing here.</div>
          ) : (
            items.map(item => (
              <div key={item.id} className={styles.failedItem}>
                <div className={styles.failedItemInfo}>
                  <span className={styles.failedItemType}>{OP_TYPE_LABELS[item.op_type] ?? item.op_type}</span>
                  <span className={styles.failedItemDate}>{formatFailedDate(item.created_at)}</span>
                </div>
                <div className={styles.failedItemActions}>
                  <button
                    className={styles.failedItemRetry}
                    disabled={busyId === item.id}
                    onClick={() => handleRetry(item.id)}
                  >
                    Retry
                  </button>
                  <button
                    className={styles.failedItemDismiss}
                    disabled={busyId === item.id}
                    onClick={() => handleDismiss(item.id)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        <div className={styles.failedPanelFooter}>
          These changes couldn't reach the server after 3 attempts and stopped retrying automatically.
          Retry once you're back online, or dismiss and redo the work manually.
        </div>
      </div>
    </div>
  )
}

// ── App placeholder ───────────────────────────────────────────────────────────
function AppPlaceholder({ tab }) {
  const found = APP_TABS.find(t => t.key === tab)
  const label = found?.label ?? tab
  return (
    <div className={styles.wplaceholder}>
      <div className={styles.wplaceholderIcon}>{ICONS[found?.icon] ?? null}</div>
      <div className={styles.wplaceholderLabel}>{label}</div>
      <div className={styles.wplaceholderMsg}>This section is under construction.</div>
    </div>
  )
}

// ── Main navigator ────────────────────────────────────────────────────────────
export default function TeacherDesktopNavigator() {
  const { profile } = useAuthSession()
  const {
    isOnline, pendingCount, failedCount, isSyncing, syncResult,
    fetchFailedItems, retryFailedItem, dismissFailedItem,
  } = useSyncStatus()
  const [showFailedPanel, setShowFailedPanel] = useState(false)

  const [zone, setZone]               = useState('app')
  const [appTab, setAppTab]           = useState('dashboard')
  const [classesTab, setClassesTab]   = useState('active')
  const [workspaceTab, setWorkspaceTab] = useState('roster')
  const [selectedAssignment, setSelectedAssignment] = useState(null)
  const [selectedOfferingId, setSelectedOfferingId] = useState(null)
  const [selectedSection, setSelectedSection]       = useState(null)
  const [isArchivedView, setIsArchivedView] = useState(false)
  const [isTermLocked, setIsTermLocked] = useState(false)
  const [isGradeSheetLocked, setIsGradeSheetLocked] = useState(false)
  const [isGradeSettingsConfigured, setIsGradeSettingsConfigured] = useState(true)
  const [showLogout, setShowLogout]   = useState(false)

  // The full-screen Scores sheet breaks out of the entire workspace chrome (class bar, workspace
  // tab bar) — it renders as the sole content of <main>, keeping only the persistent top header
  // (sync status, sign-out) reachable. It's opened from the Scores entry in WORKSPACE_TABS, which
  // is why this is a separate flag rather than a workspaceTab value: workspaceTab keeps pointing
  // at the ordinary tab underneath, and onBack just clears this to reveal it again. Settings are
  // fetched here rather than shared with GradebookPage because that component isn't mounted while
  // this is up (and no longer sits between the tab bar and this sheet at all).
  const [scoresFullScreen, setScoresFullScreen] = useState(false)
  const [scoresSettings, setScoresSettings]     = useState(null)
  const [scoresSettingsKey, setScoresSettingsKey] = useState(0)

  useEffect(() => {
    if (!scoresFullScreen || !selectedOfferingId) return
    let cancelled = false
    fetchGradingSettings(selectedOfferingId)
      .then(data => { if (!cancelled) setScoresSettings(normalizeSettings(data)) })
      .catch(() => { if (!cancelled) setScoresSettings(null) })
    return () => { cancelled = true }
  }, [scoresFullScreen, selectedOfferingId, scoresSettingsKey])

  function enterWorkspace(assignment, offeringId, section, archived = false) {
    setSelectedAssignment(assignment)
    setSelectedOfferingId(offeringId)
    setSelectedSection(section ?? null)
    setIsArchivedView(archived)
    setIsTermLocked(false)
    setIsGradeSheetLocked(false)
    setIsGradeSettingsConfigured(true)
    setWorkspaceTab('roster')
    setScoresFullScreen(false)
    setZone('workspace')
  }

  function exitWorkspace() {
    setZone('app')
    setAppTab('classes')
    setSelectedOfferingId(null)
    setSelectedSection(null)
    setIsArchivedView(false)
    setIsTermLocked(false)
    setIsGradeSheetLocked(false)
    setIsGradeSettingsConfigured(true)
    setScoresFullScreen(false)
  }

  // Single point of truth for the whole workspace: an admin locking the class's academic term
  // (Website's "Lock Term" control, academic_terms.is_locked) closes grading/editing exactly
  // like an archived class does — every workspace tab already respects readOnly, so combining
  // the two here means none of them need their own separate term-lock fetch. Re-checks on every
  // tab switch (not just once on entry) — otherwise an admin unlocking the term mid-session, or
  // the teacher unfinalizing grades on a different tab, would leave this stuck stale until the
  // whole class is reopened.
  useEffect(() => {
    const termId = selectedAssignment?.term_id
    if (!termId || isArchivedView) { setIsTermLocked(false); return }
    let cancelled = false
    fetchTermLockStatus(termId)
      .then(locked => { if (!cancelled) setIsTermLocked(locked) })
      .catch(() => { if (!cancelled) setIsTermLocked(false) })
    return () => { cancelled = true }
  }, [selectedAssignment, isArchivedView, workspaceTab])

  // grade_sheet_settings.is_locked is set both by the teacher's own manual toggle (Grading
  // Settings) AND automatically by Finalize Grades — ComponentScoresPage/FinalGradeView/etc.
  // already respect it independently via their own fetch inside GradebookPage, but Attendance
  // never has, despite attendance directly feeding the grade computation those pages lock. This
  // is deliberately NOT folded into workspaceReadOnly below — doing that would also hide Finalize
  // Grades' own "Unfinalize" button (since finalizing is exactly what sets this flag), which
  // would permanently strand a teacher who wants to undo their own finalize. Also re-checks on
  // every tab switch — clicking Unfinalize on the Posting tab then switching to Attendance must
  // see the fresh value, not whatever was true when the teacher first opened the class.
  // Also checks whether the grading weights actually total 100% — attendance feeds directly into
  // the grade computation those weights drive, so entering it against an unconfigured (or
  // partially configured) split is just as meaningless as entering scores would be. Reuses this
  // same fetch (rather than a second one) since GradebookPage independently does its own for the
  // Scores/Final Grade/SOG side of the same check.
  useEffect(() => {
    if (!selectedOfferingId || isArchivedView) { setIsGradeSheetLocked(false); setIsGradeSettingsConfigured(true); return }
    let cancelled = false
    fetchGradingSettings(selectedOfferingId)
      .then(settings => {
        if (cancelled) return
        setIsGradeSheetLocked(!!settings?.is_locked)
        setIsGradeSettingsConfigured(isSettingsConfigured(normalizeSettings(settings)))
      })
      .catch(() => { if (!cancelled) { setIsGradeSheetLocked(false); setIsGradeSettingsConfigured(true) } })
    return () => { cancelled = true }
  }, [selectedOfferingId, isArchivedView, workspaceTab])

  const workspaceReadOnly  = isArchivedView || isTermLocked
  const attendanceReadOnly = workspaceReadOnly || isGradeSheetLocked || !isGradeSettingsConfigured
  // Lets Attendance show a specific reason instead of just going silently uneditable — checked
  // in priority order, matching which flag actually wins when more than one happens to be true.
  const attendanceReadOnlyReason = isArchivedView
    ? 'archived'
    : isTermLocked
      ? 'term-locked'
      : isGradeSheetLocked
        ? 'grade-locked'
        : !isGradeSettingsConfigured
          ? 'not-configured'
          : null

  const sub  = selectedAssignment?.subjects ?? {}
  const prog = selectedAssignment?.programs ?? {}

  return (
    <div className={styles.shell}>

      {/* ── Header ── */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <img src={gradusLogo} alt="Gradus" className={styles.logo} />
          <div className={styles.headerDivider} />
          <span className={styles.headerTitle}>Teacher Platform</span>
        </div>
        <div className={styles.headerRight}>
          <div className={styles.syncStatus}>
            <span className={`${styles.onlineDot} ${isOnline ? styles.dotOnline : styles.dotOffline}`} />
            {isSyncing ? (
              <span className={styles.syncIdle}>Syncing…</span>
            ) : syncResult ? (
              <span className={syncResult.failed > 0 && syncResult.synced === 0 ? styles.syncOffline : styles.syncDone}>
                {syncResult.failed === 0
                  ? 'All changes saved'
                  : syncResult.synced > 0
                  ? 'Synced — some changes retrying'
                  : 'Sync failed — retrying'}
              </span>
            ) : isOnline ? (
              pendingCount > 0
                ? <span className={styles.syncPending}>Saving changes…</span>
                : <span className={styles.syncIdle}>Online</span>
            ) : (
              <span className={styles.syncOffline}>
                {pendingCount > 0 ? 'Offline · changes saved locally' : 'Offline'}
              </span>
            )}
          </div>
          {failedCount > 0 && (
            <button className={styles.failedBadge} onClick={() => setShowFailedPanel(true)}>
              ⚠ Sync failures
            </button>
          )}
          <span className={styles.userName}>{profile?.full_name ?? 'Teacher'}</span>
          <button className={styles.signOutBtn} onClick={() => setShowLogout(true)}>
            Sign out
          </button>
        </div>
      </header>

      {showFailedPanel && (
        <FailedSyncPanel
          fetchFailedItems={fetchFailedItems}
          retryFailedItem={retryFailedItem}
          dismissFailedItem={dismissFailedItem}
          onClose={() => setShowFailedPanel(false)}
        />
      )}

      {/* ── Zone: App — top tab bar ── */}
      {zone === 'app' && (
        <div className={styles.appTabBar}>
          {APP_TABS.map(tab => (
            <button
              key={tab.key}
              className={`${styles.appTab} ${appTab === tab.key ? styles.appTabActive : ''}`}
              onClick={() => setAppTab(tab.key)}
            >
              <span className={styles.tabIcon}>{ICONS[tab.icon]}</span>
              <span className={styles.tabLabel}>{tab.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* ── Zone: Workspace — class bar + workspace tab bar (hidden while the full-screen Scores
           sheet has taken over <main>, since that view supplies its own back control) ── */}
      {zone === 'workspace' && !scoresFullScreen && (
        <>
          <div className={styles.classBar}>
            <button className={styles.backBtn} onClick={exitWorkspace}>
              {ICONS.back}
              <span>My Classes</span>
            </button>
            <div className={styles.classBarDivider} />
            <div className={styles.classInfo}>
              <span className={styles.classCode}>{sub.subject_code ?? '—'}</span>
              <span className={styles.classTitle}>{sub.title ?? '—'}</span>
              <span className={styles.classMeta}>
                {[
                  prog.code,
                  sub.year_level ? `Year ${sub.year_level}` : null,
                  sub.semester === 1 ? '1st Sem' : sub.semester === 2 ? '2nd Sem' : null,
                ].filter(Boolean).join(' · ')}
              </span>
              {selectedSection?.section_code && (
                <span className={styles.classSectionBadge}>
                  {selectedSection.section_code}
                </span>
              )}
              {isArchivedView && (
                <span className={styles.classReadOnlyBadge}>Read-only</span>
              )}
              {!isArchivedView && isTermLocked && (
                <span className={styles.classReadOnlyBadge} title="An admin has locked this term — grading is closed until it's unlocked.">
                  Term Locked
                </span>
              )}
            </div>
          </div>

          <div className={styles.workspaceTabBar}>
            {WORKSPACE_TABS.map(tab => (
              <button
                key={tab.key}
                className={`${styles.workspaceTab} ${workspaceTab === tab.key ? styles.workspaceTabActive : ''}`}
                onClick={() => tab.fullScreen ? setScoresFullScreen(true) : setWorkspaceTab(tab.key)}
              >
                <span className={styles.tabIcon}>{ICONS[tab.icon]}</span>
                <span className={styles.tabLabel}>{tab.label}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* ── Content ── */}
      <main className={styles.content}>
       {zone === 'workspace' && scoresFullScreen ? (
        <ComponentScoresPage
          classOfferingId={selectedOfferingId}
          settings={scoresSettings}
          onMaxesSaved={() => setScoresSettingsKey(k => k + 1)}
          readOnly={workspaceReadOnly || !isSettingsConfigured(scoresSettings)}
          onBack={() => setScoresFullScreen(false)}
          classLabel={sub.title ? `${sub.subject_code ?? ''} — ${sub.title}${selectedSection?.section_code ? ` (${selectedSection.section_code})` : ''}` : null}
        />
       ) : (
        <>
        {zone === 'app' && appTab === 'dashboard'     && <DashboardPage />}
        {zone === 'app' && appTab === 'classes'       && (
          <MyClassesView
            classesTab={classesTab}
            onTabChange={setClassesTab}
            onClassSelect={enterWorkspace}
            onArchivedClassSelect={(a, id, s) => enterWorkspace(a, id, s, true)}
          />
        )}
        {zone === 'app' && appTab === 'profile'       && <ProfilePage />}

        {zone === 'workspace' && workspaceTab === 'roster' && (
          <OfficialRosterPage selectedAssignment={selectedAssignment} classOfferingId={selectedOfferingId} selectedSection={selectedSection} readOnly={workspaceReadOnly} />
        )}
        {zone === 'workspace' && workspaceTab === 'attendance' && (
          <AttendancePage classOfferingId={selectedOfferingId} readOnly={attendanceReadOnly} readOnlyReason={attendanceReadOnlyReason} />
        )}
        {zone === 'workspace' && workspaceTab === 'gradebook' && (
          <GradebookPage classOfferingId={selectedOfferingId} readOnly={workspaceReadOnly} />
        )}
        {zone === 'workspace' && workspaceTab === 'posting' && (
          <GradePostingPage classOfferingId={selectedOfferingId} readOnly={workspaceReadOnly} />
        )}
        {zone === 'workspace' && workspaceTab === 'submission' && (
          <SubmissionCenterPage classOfferingId={selectedOfferingId} readOnly={workspaceReadOnly} />
        )}
        {zone === 'workspace' && workspaceTab !== 'roster' && workspaceTab !== 'attendance' && workspaceTab !== 'gradebook' && workspaceTab !== 'posting' && workspaceTab !== 'submission' && (
          <WorkspacePlaceholder tab={workspaceTab} assignment={selectedAssignment} />
        )}
        </>
       )}
      </main>

      {showLogout && <LogoutPage onCancel={() => setShowLogout(false)} />}
    </div>
  )
}
