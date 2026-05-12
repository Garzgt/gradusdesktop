import React, { createContext, useCallback, useReducer } from 'react'

export const ToastContext = createContext(null)

let nextId = 1

function reducer(toasts, action) {
  switch (action.type) {
    case 'ADD':    return [...toasts, action.toast]
    case 'REMOVE': return toasts.filter(t => t.id !== action.id)
    default:       return toasts
  }
}

const VARIANT_BG = {
  error:   'var(--app-danger)',
  success: 'var(--app-success)',
  warning: '#b8860b',
  info:    'var(--app-info)',
}

function ToastList({ toasts, onDismiss }) {
  if (!toasts.length) return null
  return (
    <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 9999, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {toasts.map(t => (
        <div
          key={t.id}
          role="alert"
          onClick={() => onDismiss(t.id)}
          style={{
            padding: '10px 16px',
            borderRadius: 6,
            background: VARIANT_BG[t.variant] ?? VARIANT_BG.info,
            color: '#fff',
            fontSize: 14,
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            maxWidth: 320,
            lineHeight: 1.5,
          }}
        >
          {t.message}
        </div>
      ))}
    </div>
  )
}

export function ToastProvider({ children }) {
  const [toasts, dispatch] = useReducer(reducer, [])

  const toast = useCallback((message, variant = 'info', duration = 4000) => {
    const id = nextId++
    dispatch({ type: 'ADD', toast: { id, message, variant } })
    setTimeout(() => dispatch({ type: 'REMOVE', id }), duration)
  }, [])

  return (
    <ToastContext.Provider value={{ toasts, toast }}>
      {children}
      <ToastList toasts={toasts} onDismiss={id => dispatch({ type: 'REMOVE', id })} />
    </ToastContext.Provider>
  )
}
