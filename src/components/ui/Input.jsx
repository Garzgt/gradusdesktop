import React, { useId } from 'react'
import styles from './Input.module.css'

export function Input({ label, error, id: idProp, className = '', endAdornment, ...props }) {
  const autoId = useId()
  const id = idProp ?? autoId
  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      {label && (
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
      )}
      <div className={styles.inputWrap}>
        <input
          id={id}
          className={[
            styles.input,
            endAdornment ? styles.withAdornment : '',
            error ? styles.hasError : '',
          ].filter(Boolean).join(' ')}
          {...props}
        />
        {endAdornment && (
          <span className={styles.adornment}>{endAdornment}</span>
        )}
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  )
}
