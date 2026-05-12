import React from 'react'
import styles from './App.module.css'

export default function App() {
  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <span className={styles.logo}>GRADUS</span>
        <span className={styles.subtitle}>Teacher Desktop</span>
      </div>
      <div className={styles.body}>
        <p className={styles.message}>App shell is running. Auth and layout coming next.</p>
      </div>
    </div>
  )
}
