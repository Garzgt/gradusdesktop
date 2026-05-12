import React from 'react'
import styles from './InlineAlert.module.css'

export function InlineAlert({ variant = 'error', children }) {
  return (
    <div className={[styles.alert, styles[variant]].join(' ')} role="alert">
      {children}
    </div>
  )
}
