import React, { useState } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { LogoutConfirmDialog } from './components/LogoutConfirmDialog'
import styles from './LogoutPage.module.css'

export default function LogoutPage({ onCancel }) {
  const { signOut } = useAuthSession()
  const [loading, setLoading] = useState(false)

  async function handleConfirm() {
    setLoading(true)
    await signOut()
  }

  return (
    <div className={styles.overlay}>
      <LogoutConfirmDialog
        loading={loading}
        onConfirm={handleConfirm}
        onCancel={onCancel}
      />
    </div>
  )
}
