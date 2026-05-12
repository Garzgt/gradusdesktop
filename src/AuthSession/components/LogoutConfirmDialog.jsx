import React from 'react'
import { Button } from '@/components/ui/Button'
import styles from './LogoutConfirmDialog.module.css'

export function LogoutConfirmDialog({ onConfirm, onCancel, loading }) {
  return (
    <div className={styles.dialog}>
      <h3 className={styles.title}>Sign out</h3>
      <p className={styles.message}>
        Are you sure you want to sign out? Any unsynced grades will be saved locally.
      </p>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} loading={loading}>
          Sign out
        </Button>
      </div>
    </div>
  )
}
