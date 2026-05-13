import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { fetchTeacherProfile, changePassword } from './services/teacherProfileService'
import styles from './ProfilePage.module.css'

// ── Helpers ───────────────────────────────────────────────────────────────────
function initials(first, last) {
  return `${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase()
}

function employmentLabel(type) {
  if (type === 'full_time') return 'Full-time'
  if (type === 'part_time') return 'Part-time'
  return type ?? '—'
}

function fullName(t) {
  if (!t) return '—'
  return [t.first_name, t.middle_name, t.last_name].filter(Boolean).join(' ')
}

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconLock = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
)

const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)

const IconEye = ({ off }) => off ? (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
    <line x1="1" y1="1" x2="23" y2="23"/>
  </svg>
) : (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
    <circle cx="12" cy="12" r="3"/>
  </svg>
)

// ── Password field ────────────────────────────────────────────────────────────
function PasswordInput({ label, value, onChange, placeholder }) {
  const [show, setShow] = useState(false)
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel}>{label}</label>
      <div className={styles.passwordWrap}>
        <input
          type={show ? 'text' : 'password'}
          className={styles.input}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="new-password"
        />
        <button
          type="button"
          className={styles.eyeBtn}
          onClick={() => setShow(s => !s)}
          tabIndex={-1}
        >
          <IconEye off={show} />
        </button>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function ProfilePage() {
  const { session, profile } = useAuthSession()
  const userId = session?.user?.id
  const email  = session?.user?.email ?? profile?.email ?? ''

  const [teacher, setTeacher]   = useState(null)
  const [loading, setLoading]   = useState(true)

  // password form
  const [current, setCurrent]   = useState('')
  const [next, setNext]         = useState('')
  const [confirm, setConfirm]   = useState('')
  const [saving, setSaving]     = useState(false)
  const [pwError, setPwError]   = useState(null)
  const [pwSuccess, setPwSuccess] = useState(false)

  useEffect(() => {
    if (!userId) return
    fetchTeacherProfile(userId)
      .then(setTeacher)
      .catch(e => console.error('Profile load error:', e))
      .finally(() => setLoading(false))
  }, [userId])

  async function handleChangePassword(e) {
    e.preventDefault()
    setPwError(null)
    setPwSuccess(false)

    if (next.length < 8) {
      setPwError('New password must be at least 8 characters.')
      return
    }
    if (next !== confirm) {
      setPwError('Passwords do not match.')
      return
    }

    setSaving(true)
    try {
      await changePassword(email, current, next)
      setPwSuccess(true)
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (err) {
      setPwError(err.message ?? 'Failed to change password.')
    } finally {
      setSaving(false)
    }
  }

  const avatarUrl = teacher?.avatar_url ?? profile?.avatar_url ?? null
  const name      = fullName(teacher) || profile?.full_name || 'Teacher'
  const empType   = teacher?.employment_type
  const tags      = teacher?.department_tags ?? []

  return (
    <div className={styles.page}>

      {/* ── Profile hero ── */}
      <div className={styles.hero}>
        <div className={styles.avatarWrap}>
          {loading ? (
            <div className={styles.avatarSkeleton} />
          ) : avatarUrl ? (
            <img src={avatarUrl} alt={name} className={styles.avatarImg} />
          ) : (
            <div className={styles.avatarInitials}>
              {initials(teacher?.first_name ?? profile?.full_name, teacher?.last_name)}
            </div>
          )}
        </div>

        <div className={styles.heroInfo}>
          {loading ? (
            <>
              <div className={styles.skeletonLine} style={{ width: 200, height: 22 }} />
              <div className={styles.skeletonLine} style={{ width: 140, height: 14, marginTop: 6 }} />
            </>
          ) : (
            <>
              <div className={styles.heroName}>{name}</div>
              <div className={styles.heroEmail}>{email}</div>
              <div className={styles.heroBadges}>
                <span className={styles.roleBadge}>Teacher</span>
                {empType && (
                  <span className={`${styles.empBadge} ${empType === 'full_time' ? styles.empFull : styles.empPart}`}>
                    {employmentLabel(empType)}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <div className={styles.columns}>

        {/* ── Account info ── */}
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>Account Information</span>
          </div>
          <div className={styles.cardBody}>
            <InfoRow label="Employee No."
              value={loading ? null : (teacher?.employee_no ?? null)}
              placeholder="Not assigned yet"
            />
            <InfoRow label="Full Name"
              value={loading ? null : name}
            />
            <InfoRow label="Email"
              value={loading ? null : email}
            />
            <InfoRow label="Employment"
              value={loading ? null : employmentLabel(empType)}
            />
            <InfoRow label="Max Load"
              value={loading ? null : (teacher?.max_load_units != null ? `${teacher.max_load_units} units` : null)}
            />
            <InfoRow label="Max Teaching Days"
              value={loading ? null : (teacher?.max_teaching_days != null ? `${teacher.max_teaching_days} days / week` : null)}
            />
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>Departments</span>
              <span className={styles.infoValue}>
                {loading ? (
                  <span className={styles.skeletonInline} />
                ) : tags.length > 0 ? (
                  <span className={styles.tagRow}>
                    {tags.map(tag => (
                      <span key={tag} className={styles.tag}>{tag}</span>
                    ))}
                  </span>
                ) : (
                  <span className={styles.muted}>—</span>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* ── Change password ── */}
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardIcon}><IconLock /></span>
            <span className={styles.cardTitle}>Change Password</span>
          </div>
          <div className={styles.cardBody}>
            <form onSubmit={handleChangePassword} className={styles.pwForm}>
              <PasswordInput
                label="Current Password"
                value={current}
                onChange={setCurrent}
                placeholder="Enter current password"
              />
              <PasswordInput
                label="New Password"
                value={next}
                onChange={setNext}
                placeholder="At least 8 characters"
              />
              <PasswordInput
                label="Confirm New Password"
                value={confirm}
                onChange={setConfirm}
                placeholder="Repeat new password"
              />

              {pwError && (
                <div className={styles.errorMsg}>{pwError}</div>
              )}

              {pwSuccess && (
                <div className={styles.successMsg}>
                  <IconCheck /> Password changed successfully.
                </div>
              )}

              <button
                type="submit"
                className={styles.saveBtn}
                disabled={saving || !current || !next || !confirm}
              >
                {saving ? 'Saving…' : 'Update Password'}
              </button>
            </form>
          </div>
        </div>

      </div>
    </div>
  )
}

// ── InfoRow ───────────────────────────────────────────────────────────────────
function InfoRow({ label, value, placeholder }) {
  return (
    <div className={styles.infoRow}>
      <span className={styles.infoLabel}>{label}</span>
      <span className={styles.infoValue}>
        {value === null ? (
          <span className={styles.skeletonInline} />
        ) : value ? (
          value
        ) : (
          <span className={styles.muted}>{placeholder ?? '—'}</span>
        )}
      </span>
    </div>
  )
}
