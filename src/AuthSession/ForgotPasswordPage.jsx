import React, { useState } from 'react'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/feedback/InlineAlert'
import gradusLogo from '@/assets/images/logo/gradus-logo-new.png'
import styles from './ForgotPasswordPage.module.css'

const STEP = { EMAIL: 'email', OTP: 'otp', PASSWORD: 'password', DONE: 'done' }

const STEPS = [
  { key: STEP.EMAIL,    label: 'Email' },
  { key: STEP.OTP,      label: 'Verify' },
  { key: STEP.PASSWORD, label: 'Reset' },
]

const STEP_ORDER = [STEP.EMAIL, STEP.OTP, STEP.PASSWORD, STEP.DONE]

function getStepIndex(step) { return STEP_ORDER.indexOf(step) }

function Stepper({ current }) {
  const currentIdx = getStepIndex(current)
  return (
    <div className={styles.stepper}>
      {STEPS.map((s, i) => {
        const idx     = getStepIndex(s.key)
        const isDone  = idx < currentIdx
        const isActive = idx === currentIdx
        return (
          <React.Fragment key={s.key}>
            {i > 0 && (
              <div className={[styles.stepConnector, isDone ? styles.done : ''].join(' ')} />
            )}
            <div className={styles.stepItem}>
              <div className={[
                styles.stepCircle,
                isDone   ? styles.done   : '',
                isActive ? styles.active : '',
              ].join(' ')}>
                {isDone ? '✓' : i + 1}
              </div>
              <span className={[
                styles.stepLabel,
                isDone   ? styles.done   : '',
                isActive ? styles.active : '',
              ].join(' ')}>
                {s.label}
              </span>
            </div>
          </React.Fragment>
        )
      })}
    </div>
  )
}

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

  async function handleSendOtp(e) {
    e.preventDefault()
    if (!email.trim()) { setError('Email is required.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.sendOtp(email.trim())
      if (res.success) setStep(STEP.OTP)
      else             setError(res.error ?? 'Something went wrong. Try again.')
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault()
    if (otp.length !== 4) { setError('Enter the full 4-digit code.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.verifyOtp(email, otp)
      if (res.success) setStep(STEP.PASSWORD)
      else             setError(res.error ?? 'Invalid or expired code.')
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

  async function handleResetPassword(e) {
    e.preventDefault()
    if (!newPass)            { setError('New password is required.'); return }
    if (newPass.length < 8)  { setError('Password must be at least 8 characters.'); return }
    if (newPass !== confirm)  { setError('Passwords do not match.'); return }
    clearError()
    setLoading(true)
    try {
      const res = await window.gradusApi.auth.resetPassword(email, newPass)
      if (res.success) setStep(STEP.DONE)
      else             setError(res.error ?? 'Failed to reset password.')
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.page}>

      {/* ── Left branding panel (same as LoginPage) ── */}
      <div className={styles.panel}>
        <div className={styles.logoRing}>
          <img src={gradusLogo} alt="Gradus" className={styles.logo} />
        </div>
        <p className={styles.brandName}>GRADUS</p>
        <p className={styles.brandSub}>Teacher Platform</p>
        <div className={styles.panelDivider} />
        <p className={styles.campus}>
          Pampanga State University<br />Sto. Tomas Campus
        </p>
      </div>

      {/* ── Right form panel ── */}
      <div className={styles.formPanel}>
        <div className={styles.formCard}>

          {/* Step indicator — hidden on done screen */}
          {step !== STEP.DONE && <Stepper current={step} />}

          {/* ── Step 1: Email ── */}
          {step === STEP.EMAIL && (
            <>
              <div className={styles.headingBlock}>
                <h1 className={styles.formHeading}>Forgot your password?</h1>
                <p className={styles.hint}>Enter your PSU email and we'll send you a 4-digit verification code.</p>
              </div>
              <form onSubmit={handleSendOtp} className={styles.form} noValidate>
                {error && <InlineAlert variant="error">{error}</InlineAlert>}
                <Input
                  label="Email address"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="your.email@psu.edu.ph"
                />
                <div className={styles.formDivider} />
                <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
                  Send verification code
                </Button>
                <button type="button" className={styles.backLink} onClick={onBack}>
                  ← Back to sign in
                </button>
              </form>
            </>
          )}

          {/* ── Step 2: OTP ── */}
          {step === STEP.OTP && (
            <>
              <div className={styles.headingBlock}>
                <h1 className={styles.formHeading}>Check your email</h1>
                <p className={styles.hint}>We sent a 4-digit code to <strong>{email}</strong>. Enter it below to continue.</p>
              </div>
              <form onSubmit={handleVerifyOtp} className={styles.form} noValidate>
                {error && <InlineAlert variant="error">{error}</InlineAlert>}
                <div className={styles.otpWrap}>
                  <span className={styles.otpLabel}>Verification code</span>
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
                </div>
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
                <div className={styles.formDivider} />
                <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
                  Verify code
                </Button>
                <button
                  type="button"
                  className={styles.backLink}
                  onClick={() => { setStep(STEP.EMAIL); clearError(); setOtp('') }}
                >
                  ← Back
                </button>
              </form>
            </>
          )}

          {/* ── Step 3: New password ── */}
          {step === STEP.PASSWORD && (
            <>
              <div className={styles.headingBlock}>
                <h1 className={styles.formHeading}>Set a new password</h1>
                <p className={styles.hint}>Choose a strong password of at least 8 characters.</p>
              </div>
              <form onSubmit={handleResetPassword} className={styles.form} noValidate>
                {error && <InlineAlert variant="error">{error}</InlineAlert>}
                <Input
                  label="New password"
                  type={showNew ? 'text' : 'password'}
                  value={newPass}
                  onChange={e => setNewPass(e.target.value)}
                  placeholder="At least 8 characters"
                  endAdornment={
                    <button type="button" className={styles.eyeBtn}
                      onClick={() => setShowNew(p => !p)} tabIndex={-1}>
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
                    <button type="button" className={styles.eyeBtn}
                      onClick={() => setShowConfirm(p => !p)} tabIndex={-1}>
                      {showConfirm ? 'Hide' : 'Show'}
                    </button>
                  }
                />
                <div className={styles.formDivider} />
                <Button type="submit" variant="primary" size="lg" loading={loading} className={styles.fullBtn}>
                  Reset password
                </Button>
              </form>
            </>
          )}

          {/* ── Step 4: Done ── */}
          {step === STEP.DONE && (
            <div className={styles.successBox}>
              <div className={styles.successIconWrap}>
                <span className={styles.successIcon}>✓</span>
              </div>
              <p className={styles.successTitle}>Password updated!</p>
              <p className={styles.successMsg}>
                Your password has been reset successfully. You can now sign in with your new password.
              </p>
              <Button variant="primary" size="md" onClick={onBack} className={styles.backBtn}>
                Go to sign in
              </Button>
            </div>
          )}

        </div>
      </div>

    </div>
  )
}
