import React, { useEffect, useState } from 'react'
import { ToastProvider } from '@/context/ToastContext'
import { AuthProvider } from '@/context/AuthContext'
import { useAuthSession } from '@/hooks/useAuthSession'
import LoginPage from '@/AuthSession/LoginPage'
import ForgotPasswordPage from '@/AuthSession/ForgotPasswordPage'
import TeacherDesktopNavigator from '@/navigation/TeacherDesktopNavigator'

function AppContent() {
  const { session, profile, loading } = useAuthSession()
  const [authView, setAuthView] = useState('login') // 'login' | 'forgot'

  // Reset to login screen whenever the session is cleared
  useEffect(() => {
    if (!session) setAuthView('login')
  }, [session])

  if (loading) return <SplashScreen />

  if (!session) {
    if (authView === 'forgot') {
      return <ForgotPasswordPage onBack={() => setAuthView('login')} />
    }
    return <LoginPage onForgotPassword={() => setAuthView('forgot')} />
  }

  if (!profile?.is_active) return <InactiveScreen />

  return <TeacherDesktopNavigator />
}

function SplashScreen() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--app-bg-page)' }}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--app-shell-header)', letterSpacing: '0.1em', margin: 0 }}>
          GRADUS
        </p>
        <p style={{ color: 'var(--app-text-muted)', fontSize: '0.875rem', marginTop: 6 }}>Loading…</p>
      </div>
    </div>
  )
}

function InactiveScreen() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--app-bg-page)', flexDirection: 'column', gap: 12 }}>
      <p style={{ color: 'var(--app-danger)', fontWeight: 600, margin: 0 }}>Account inactive</p>
      <p style={{ color: 'var(--app-text-secondary)', fontSize: '0.875rem', margin: 0 }}>
        Your account has been deactivated. Contact the administrator.
      </p>
    </div>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ToastProvider>
  )
}
