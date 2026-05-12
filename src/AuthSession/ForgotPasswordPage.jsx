import React, { useState } from 'react'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/feedback/InlineAlert'
import styles from './ForgotPasswordPage.module.css'

const STEP = { EMAIL: 'email', OTP: 'otp', PASSWORD: 'password', DONE: 'done' }

export default function ForgotPasswordPage({ onBack }) {
  const [step, setStep]       = useState(STEP.EMAIL)
  const [email, setEmail]     = useState('')
  const [otp, setOtp]         = useState('')
  const [newPass, setNewPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showNew, setShowNew]         = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState(null)

  function clearError() { setError(null) }

  // ── Step 1: send OTP ────────────────────────────────────────────────────
  async function handleSendOtp(e) {
    e.preventDefault()
    if (!email.trim()) { setError('Email is required.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.sendOtp(email.trim())
      if (res.success) { setStep(STEP.OTP) }
      else             { setError(res.error ?? 'Something went wrong. Try again.') }
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  // ── Step 2: verify OTP ──────────────────────────────────────────────────
  async function handleVerifyOtp(e) {
    e.preventDefault()
    if (otp.length !== 4) { setError('Enter the full 4-digit code.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.verifyOtp(email, otp)
      if (res.success) { setStep(STEP.PASSWORD) }
      else             { setError(res.error ?? 'Invalid or expired code.') }
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  async function handleResend() {
    clearError()
    setOtp('')
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.sendOtp(email)
      if (!res.success) setError(res.error ?? 'Failed to resend code.')
    } catch {
      setError('Failed to resend code.')
    } finally {
      setLoading(false)
    }
  }

  // ── Step 3: set new password ────────────────────────────────────────────
  async function handleResetPassword(e) {
    e.preventDefault()
    if (!newPass)             { setError('New password is required.'); return }
    if (newPass.length < 8)   { setError('Password must be at least 8 characters.'); return }
    if (newPass !== confirm)  { setError('Passwords do not match.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.resetPassword(email, newPass)
      if (res.success) { setStep(STEP.DONE) }
      else             { setError(res.error ?? 'Failed to reset password.') }
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>

        {/* Brand */}
        <div className={styles.brand}>
          <span className={styles.brandName}>GRADUS</span>
          <span className={styles.brandSub}>Password Reset</span>
        </div>

        {/* ── Step 1: Email ── */}
        {step === STEP.EMAIL && (
          <form onSubmit={handleSendOtp} className={styles.form} noValidate>
            <p className={styles.hint}>
              Enter your PSU email and we'll send a 4-digit verification code.
            </p>
            {error && <InlineAlert variant="error">{error}</InlineAlert>}
            <Input
              label="Email address"
              type="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="your.email@psu.edu.ph"
            />
            <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
              Send code
            </Button>
            <button type="button" className={styles.backLink} onClick={onBack}>
              ← Back to sign in
            </button>
          </form>
        )}

        {/* ── Step 2: OTP ── */}
        {step === STEP.OTP && (
          <form onSubmit={handleVerifyOtp} className={styles.form} noValidate>
            <p className={styles.hint}>
              Enter the 4-digit code sent to <strong>{email}</strong>.
            </p>
            {error && <InlineAlert variant="error">{error}</InlineAlert>}

            <input
              className={styles.otpInput}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              value={otp}
              onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
              placeholder="0000"
              autoFocus
            />

            <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
              Verify code
            </Button>

            <div className={styles.resendRow}>
              <span className={styles.resendText}>Didn't receive it?</span>
              <button
                type="button"
                className={styles.resendBtn}
                onClick={handleResend}
                disabled={loading}
              >
                Resend code
              </button>
            </div>

            <button
              type="button"
              className={styles.backLink}
              onClick={() => { setStep(STEP.EMAIL); clearError(); setOtp('') }}
            >
              ← Back
            </button>
          </form>
        )}

        {/* ── Step 3: New password ── */}
        {step === STEP.PASSWORD && (
          <form onSubmit={handleResetPassword} className={styles.form} noValidate>
            <p className={styles.hint}>Choose a new password for your account.</p>
            {error && <InlineAlert variant="error">{error}</InlineAlert>}

            <Input
              label="New password"
              type={showNew ? 'text' : 'password'}
              value={newPass}
              onChange={e => setNewPass(e.target.value)}
              placeholder="At least 8 characters"
              endAdornment={
                <button
                  type="button"
                  className={styles.eyeBtn}
                  onClick={() => setShowNew(p => !p)}
                  tabIndex={-1}
                >
                  {showNew ? 'Hide' : 'Show'}
                </button>
              }
            />

            <Input
              label="Confirm password"
              type={showConfirm ? 'text' : 'password'}
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              placeholder="Repeat your password"
              endAdornment={
                <button
                  type="button"
                  className={styles.eyeBtn}
                  onClick={() => setShowConfirm(p => !p)}
                  tabIndex={-1}
                >
                  {showConfirm ? 'Hide' : 'Show'}
                </button>
              }
            />

            <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
              Reset password
            </Button>
          </form>
        )}

        {/* ── Step 4: Done ── */}
        {step === STEP.DONE && (
          <div className={styles.successBox}>
            <div className={styles.successIcon}>✓</div>
            <p className={styles.successTitle}>Password reset!</p>
            <p className={styles.successMsg}>
              Your password has been updated. Sign in with your new password.
            </p>
            <Button variant="primary" size="md" onClick={onBack} className={styles.backBtn}>
              Sign in
            </Button>
          </div>
        )}

      </div>
    </div>
  )
}
