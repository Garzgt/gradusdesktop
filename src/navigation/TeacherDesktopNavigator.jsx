import React, { useState } from 'react'
import { TEACHER_ROUTES } from './TeacherRouteConfig'
import { ROUTES } from './routeKeys'
import { useAuthSession } from '@/hooks/useAuthSession'
import LogoutPage from '@/AuthSession/LogoutPage'
import gradusLogo from '@/assets/images/logo/gradus-logo-new.png'
import DashboardPage from '@/features/Dashboard/DashboardPage'
import ActiveClassesPage from '@/features/MyClasses/ActiveClassesPage'
import ArchivedClassesPage from '@/features/MyClasses/ArchivedClassesPage'
import OfficialRosterPage from '@/features/ClassRoster/OfficialRosterPage'
import styles from './TeacherDesktopNavigator.module.css'

// ── SVG icon set ─────────────────────────────────────────────────────────────
const ICONS = {
  dashboard: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
      <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
    </svg>
  ),
  classes: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
    </svg>
  ),
  roster: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  ),
  attendance: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
      <path d="M9 16l2 2 4-4"/>
    </svg>
  ),
  gradebook: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="14"/>
    </svg>
  ),
  posting: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
    </svg>
  ),
  submission: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 11 12 14 22 4"/>
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
    </svg>
  ),
  notifications: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    </svg>
  ),
  reports: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  ),
  profile: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
    </svg>
  ),
  logout: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
      <polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
    </svg>
  ),
}

const ChevronIcon = ({ open }) => (
  <svg
    width="13" height="13" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    style={{ transition: 'transform 0.2s', transform: open ? 'rotate(180deg)' : 'rotate(0deg)', flexShrink: 0 }}
  >
    <polyline points="6 9 12 15 18 9"/>
  </svg>
)

// ── Breadcrumb helpers ────────────────────────────────────────────────────────
function getBreadcrumbs(routeKey) {
  const home = { label: 'Home', key: ROUTES.DASHBOARD }

  if (routeKey === ROUTES.DASHBOARD) {
    return [home, { label: 'Dashboard', key: null }]
  }

  // Check top-level routes with no children
  const topLevel = TEACHER_ROUTES.find(r => r.key === routeKey && !r.children)
  if (topLevel) {
    return [home, { label: topLevel.label, key: null }]
  }

  // Check child routes
  for (const route of TEACHER_ROUTES) {
    if (!route.children) continue
    const child = route.children.find(c => c.key === routeKey)
    if (child) {
      return [
        home,
        { label: route.label, key: route.children[0].key },
        { label: child.label, key: null },
      ]
    }
  }

  return [home]
}

// ── Helper: find parent key for a child route ─────────────────────────────────
function findParentKey(routeKey) {
  for (const route of TEACHER_ROUTES) {
    if (route.children?.some(c => c.key === routeKey)) return route.key
  }
  return null
}

// ── Breadcrumb component ──────────────────────────────────────────────────────
function Breadcrumb({ routeKey, onNavigate }) {
  const crumbs = getBreadcrumbs(routeKey)
  return (
    <div className={styles.breadcrumbBar}>
      {crumbs.map((crumb, i) => {
        const isLast = i === crumbs.length - 1
        return (
          <React.Fragment key={crumb.label}>
            {i === 0 ? (
              <button
                className={styles.breadcrumbHome}
                onClick={() => crumb.key && onNavigate(crumb.key)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                  <polyline points="9 22 9 12 15 12 15 22"/>
                </svg>
                {crumb.label}
              </button>
            ) : crumb.key ? (
              <button
                className={styles.breadcrumbLink}
                onClick={() => onNavigate(crumb.key)}
              >
                {crumb.label}
              </button>
            ) : (
              <span className={styles.breadcrumbCurrent}>{crumb.label}</span>
            )}
            {!isLast && (
              <svg className={styles.breadcrumbSep} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            )}
          </React.Fragment>
        )
      })}
    </div>
  )
}

// ── Main navigator ────────────────────────────────────────────────────────────
export default function TeacherDesktopNavigator() {
  const { profile } = useAuthSession()
  const [currentRoute, setCurrentRoute]         = useState(ROUTES.DASHBOARD)
  const [expandedKey, setExpandedKey]           = useState(null)
  const [showLogout, setShowLogout]             = useState(false)
  const [selectedAssignment, setSelectedAssignment] = useState(null)

  function navigate(routeKey) {
    setCurrentRoute(routeKey)
    const parent = findParentKey(routeKey)
    if (parent) setExpandedKey(parent)
    else {
      const route = TEACHER_ROUTES.find(r => r.key === routeKey)
      if (route?.children) setExpandedKey(routeKey)
      else setExpandedKey(null)
    }
  }

  function handleParentClick(route) {
    if (!route.children) { navigate(route.key); return }
    setExpandedKey(prev => prev === route.key ? null : route.key)
  }

  const activeParent = findParentKey(currentRoute)

  return (
    <div className={styles.shell}>
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <img src={gradusLogo} alt="Gradus" className={styles.logo} />
          <div className={styles.headerDivider} />
          <span className={styles.headerTitle}>Teacher Platform</span>
        </div>
        <div className={styles.headerRight}>
          <span className={styles.userName}>{profile?.full_name ?? 'Teacher'}</span>
          <button className={styles.signOutBtn} onClick={() => setShowLogout(true)}>Sign out</button>
        </div>
      </header>

      <div className={styles.body}>
        {/* Sidebar */}
        <nav className={styles.sidebar}>
          <div className={styles.navList}>
            {TEACHER_ROUTES.map(route => {
              const hasChildren  = !!route.children
              const isExpanded   = expandedKey === route.key
              const isParentActive  = activeParent === route.key
              const isDirectActive  = !hasChildren && currentRoute === route.key

              return (
                <div key={route.key}>
                  <button
                    className={[
                      styles.navItem,
                      (isDirectActive || isParentActive) ? styles.active : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => handleParentClick(route)}
                  >
                    <span className={styles.navIcon}>{ICONS[route.icon]}</span>
                    <span className={styles.navLabel}>{route.label}</span>
                    {hasChildren && <ChevronIcon open={isExpanded} />}
                  </button>

                  {hasChildren && isExpanded && (
                    <div className={styles.subMenu}>
                      {route.children.map(child => (
                        <button
                          key={child.key}
                          className={[
                            styles.subItem,
                            currentRoute === child.key ? styles.subActive : '',
                          ].filter(Boolean).join(' ')}
                          onClick={() => navigate(child.key)}
                        >
                          <span className={styles.subDot} />
                          {child.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className={styles.navFooter}>
            <div className={styles.navDivider} />
            <button className={styles.navItem} onClick={() => setShowLogout(true)}>
              <span className={styles.navIcon}>{ICONS.logout}</span>
              <span className={styles.navLabel}>Logout</span>
            </button>
          </div>
        </nav>

        {/* Content */}
        <main className={styles.content}>
          <Breadcrumb routeKey={currentRoute} onNavigate={navigate} />
          {currentRoute === ROUTES.DASHBOARD
            ? <DashboardPage />
            : currentRoute === ROUTES.ACTIVE_CLASSES
            ? (
              <ActiveClassesPage
                onClassSelect={(assignment) => {
                  setSelectedAssignment(assignment)
                  navigate(ROUTES.OFFICIAL_ROSTER)
                }}
              />
            )
            : currentRoute === ROUTES.ARCHIVED_CLASSES
            ? <ArchivedClassesPage />
            : currentRoute === ROUTES.OFFICIAL_ROSTER
            ? <OfficialRosterPage selectedAssignment={selectedAssignment} />
            : <PlaceholderPage routeKey={currentRoute} />
          }
        </main>
      </div>

      {showLogout && <LogoutPage onCancel={() => setShowLogout(false)} />}
    </div>
  )
}

function PlaceholderPage({ routeKey }) {
  let label = routeKey
  for (const r of TEACHER_ROUTES) {
    if (r.key === routeKey) { label = r.label; break }
    const child = r.children?.find(c => c.key === routeKey)
    if (child) { label = child.label; break }
  }
  return (
    <div className={styles.placeholder}>
      <h2 className={styles.placeholderTitle}>{label}</h2>
      <p className={styles.placeholderMsg}>This section is under construction.</p>
    </div>
  )
}
