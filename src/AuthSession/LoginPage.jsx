import React, { useState } from 'react'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/feedback/InlineAlert'
import { useAuthSession } from '@/hooks/useAuthSession'
import styles from './LoginPage.module.css'

export default function LoginPage({ onForgotPassword }) {
  const { signIn, loading, error } = useAuthSession()
  const [email, setEmail]           = useState('')
  const [password, setPassword]     = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe]     = useState(() => localStorage.getItem('gradus_remember_me') === 'true')
  const [fieldErrors, setFieldErrors]   = useState({})

  function validate() {
    const errs = {}
    if (!email.trim()) errs.email    = 'Email is required.'
    if (!password)     errs.password = 'Password is required.'
    return errs
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length) { setFieldErrors(errs); return }
    setFieldErrors({})
    try {
      await signIn(email.trim(), password, rememberMe)
    } catch {
      // error displayed via AuthContext state
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <span className={styles.brandName}>GRADUS</span>
          <span className={styles.brandSub}>Teacher Desktop</span>
        </div>
        <p className={styles.campus}>PSU Sto. Tomas Campus</p>

        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          {error && <InlineAlert variant="error">{error}</InlineAlert>}

          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            error={fieldErrors.email}
            placeholder="your.email@psu.edu.ph"
          />

          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            error={fieldErrors.password}
            placeholder="••••••••"
            endAdornment={
              <button
                type="button"
                className={styles.eyeBtn}
                onClick={() => setShowPassword(p => !p)}
                tabIndex={-1}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            }
          />

          <div className={styles.bottomRow}>
            <label className={styles.rememberLabel}>
              <input
                type="checkbox"
                className={styles.rememberCheck}
                checked={rememberMe}
                onChange={e => setRememberMe(e.target.checked)}
              />
              Remember me
            </label>
            <button
              type="button"
              className={styles.forgotLink}
              onClick={onForgotPassword}
            >
              Forgot password?
            </button>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={loading}
            className={styles.submitBtn}
          >
            Sign in
          </Button>
        </form>
      </div>
    </div>
  )
}
