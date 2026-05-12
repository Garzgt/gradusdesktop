import React, { useState } from 'react'
import { TEACHER_ROUTES } from './TeacherRouteConfig'
import { ROUTES } from './routeKeys'
import { useAuthSession } from '@/hooks/useAuthSession'
import LogoutPage from '@/AuthSession/LogoutPage'
import styles from './TeacherDesktopNavigator.module.css'

export default function TeacherDesktopNavigator() {
  const { profile } = useAuthSession()
  const [currentRoute, setCurrentRoute] = useState(ROUTES.MY_CLASSES)
  const [showLogout, setShowLogout]     = useState(false)

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.logo}>GRADUS</span>
        <span className={styles.headerSub}>Teacher Desktop</span>
        <div className={styles.headerRight}>
          <span className={styles.userName}>{profile?.full_name ?? 'Teacher'}</span>
          <button className={styles.signOutBtn} onClick={() => setShowLogout(true)}>
            Sign out
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <nav className={styles.sidebar}>
          {TEACHER_ROUTES.map(route => (
            <button
              key={route.key}
              className={[styles.navItem, currentRoute === route.key ? styles.active : ''].filter(Boolean).join(' ')}
              onClick={() => setCurrentRoute(route.key)}
            >
              <span className={styles.navIcon}>{route.icon}</span>
              <span className={styles.navLabel}>{route.label}</span>
            </button>
          ))}
        </nav>

        <main className={styles.content}>
          <PlaceholderPage route={currentRoute} />
        </main>
      </div>

      {showLogout && <LogoutPage onCancel={() => setShowLogout(false)} />}
    </div>
  )
}

function PlaceholderPage({ route }) {
  const found = TEACHER_ROUTES.find(r => r.key === route)
  return (
    <div className={styles.placeholder}>
      <h2 className={styles.placeholderTitle}>{found?.icon} {found?.label}</h2>
      <p className={styles.placeholderMsg}>This section is under construction.</p>
    </div>
  )
}
