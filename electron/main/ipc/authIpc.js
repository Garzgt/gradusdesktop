import https from 'https'
import crypto from 'crypto'

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '')
const SVC_KEY      = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY || ''
const BREVO_KEY    = import.meta.env.BREVO_API_KEY || ''
const BREVO_EMAIL  = import.meta.env.BREVO_SENDER_EMAIL || ''
const BREVO_NAME   = import.meta.env.BREVO_SENDER_NAME  || ''

// Step 1 → Step 2 store: { otp, userId, expiresAt }
const pendingOtps = new Map()
// Step 2 → Step 3 store: { userId, expiresAt }
const verifiedResets = new Map()

const OTP_TTL  = 15 * 60 * 1000  // 15 minutes
const SESS_TTL = 10 * 60 * 1000  // 10 minutes

// ── HTTP helper ──────────────────────────────────────────────────────────────

function httpRequest(method, url, extraHeaders, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : ''
    const parsed  = new URL(url)
    const req = https.request(
      {
        hostname: parsed.hostname,
        path:     parsed.pathname + parsed.search,
        method,
        headers: {
          'Content-Type':   'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...extraHeaders,
        },
      },
      res => {
        let data = ''
        res.on('data', chunk => (data += chunk))
        res.on('end', () => resolve({ status: res.statusCode, body: data }))
      },
    )
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function parseJson(raw) {
  try { return JSON.parse(raw) } catch { return null }
}

// ── Supabase Admin REST ──────────────────────────────────────────────────────

// Verify that the email has a Supabase auth account; returns the user's UUID.
async function lookupUserId(email) {
  const res = await httpRequest(
    'POST',
    `${SUPABASE_URL}/auth/v1/admin/generate_link`,
    { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}` },
    { type: 'recovery', email },
  )
  const data = parseJson(res.body)
  if (!data || res.status >= 400) return { error: 'No account found with that email address.' }

  // GoTrue embeds the User struct at the top level; id is the user UUID
  const userId = data.id || data.user?.id
  if (!userId) return { error: 'Could not identify account.' }

  return { userId }
}

// Update a user's password using the service-role key (no session needed).
async function adminSetPassword(userId, newPassword) {
  const res = await httpRequest(
    'PUT',   // Supabase Admin user update uses PUT, not PATCH
    `${SUPABASE_URL}/auth/v1/admin/users/${userId}`,
    { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}` },
    { password: newPassword },
  )
  const data = parseJson(res.body)
  if (!data || res.status >= 400) {
    console.error('[authIpc] adminSetPassword failed:', res.status, res.body)
    return { error: data?.msg || data?.error_code || 'Failed to update password.' }
  }
  return { success: true }
}

// ── Generate 4-digit OTP ─────────────────────────────────────────────────────

function generate4DigitOtp() {
  // Use crypto for an unbiased random 4-digit number (1000–9999)
  const n = crypto.randomInt(1000, 10000)
  return String(n)
}

// ── Brevo email ──────────────────────────────────────────────────────────────

async function sendOtpEmail(toEmail, otp) {
  const html = `
    <div style="font-family:sans-serif;max-width:480px;margin:40px auto;padding:0 16px">
      <h2 style="color:#701d0b;letter-spacing:0.06em;margin-bottom:4px">GRADUS</h2>
      <p style="color:#606c7d;margin-top:0;margin-bottom:24px">Teacher Desktop — PSU Sto. Tomas Campus</p>
      <p style="color:#333;margin-bottom:8px">Your password reset code is:</p>
      <p style="font-size:3rem;font-weight:700;letter-spacing:0.4em;color:#2a7ab6;
                margin:20px 0;text-align:center;font-family:monospace">${otp}</p>
      <p style="color:#9aa3af;font-size:13px;line-height:1.6">
        Enter this 4-digit code in the GRADUS desktop app to reset your password.
        This code expires in <strong>15 minutes</strong>. If you did not request this,
        you can safely ignore this email.
      </p>
    </div>
  `

  const res = await httpRequest(
    'POST',
    'https://api.brevo.com/v3/smtp/email',
    { 'api-key': BREVO_KEY },
    {
      sender:      { name: BREVO_NAME, email: BREVO_EMAIL },
      to:          [{ email: toEmail }],
      subject:     'Your GRADUS verification code',
      htmlContent: html,
    },
  )

  if (res.status >= 400) throw new Error(`Brevo ${res.status}: ${res.body}`)
}

// ── IPC handlers ─────────────────────────────────────────────────────────────

export function registerAuthIpc(ipcMain) {

  // Step 1 — confirm account exists, generate 4-digit OTP, send via Brevo
  ipcMain.handle('auth:send-otp', async (_event, { email }) => {
    if (!email) return { success: false, error: 'Email is required.' }

    const { userId, error } = await lookupUserId(email)
    if (error) return { success: false, error }

    const otp = generate4DigitOtp()
    pendingOtps.set(email, { otp, userId, expiresAt: Date.now() + OTP_TTL })

    try {
      await sendOtpEmail(email, otp)
    } catch (err) {
      pendingOtps.delete(email)
      console.error('[authIpc] Brevo send failed:', err.message)
      return { success: false, error: 'Failed to send code. Try again later.' }
    }

    return { success: true }
  })

  // Step 2 — verify the 4-digit code the teacher typed
  ipcMain.handle('auth:verify-otp', async (_event, { email, otp }) => {
    if (!email || !otp) return { success: false, error: 'Email and code are required.' }

    const pending = pendingOtps.get(email)

    if (!pending)                      return { success: false, error: 'No code was sent to this email. Please start over.' }
    if (Date.now() > pending.expiresAt) {
      pendingOtps.delete(email)
      return { success: false, error: 'Code has expired. Please request a new one.' }
    }
    if (pending.otp !== otp) return { success: false, error: 'Incorrect code. Please try again.' }

    // Code is correct — promote to verified
    pendingOtps.delete(email)
    verifiedResets.set(email, { userId: pending.userId, expiresAt: Date.now() + SESS_TTL })

    return { success: true }
  })

  // Step 3 — set new password via Supabase Admin (no session token needed)
  ipcMain.handle('auth:reset-password', async (_event, { email, newPassword }) => {
    if (!email || !newPassword) return { success: false, error: 'All fields are required.' }

    const verified = verifiedResets.get(email)
    if (!verified || Date.now() > verified.expiresAt) {
      verifiedResets.delete(email)
      return { success: false, error: 'Session expired. Please start over.' }
    }

    const { success, error } = await adminSetPassword(verified.userId, newPassword)
    verifiedResets.delete(email)

    if (error) return { success: false, error }
    return { success: true }
  })
}
