import { useState, useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import { fetchSubmissionStatus, exportAndLog } from './services/submissionCenterService'
import styles from './SubmissionCenterPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)
const IconMinus = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
)
const IconAlert = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r="0.5" fill="currentColor"/>
  </svg>
)
const IconDownload = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="7 10 12 15 17 10"/>
    <line x1="12" y1="15" x2="12" y2="3"/>
  </svg>
)
const IconHistory = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="12 8 12 12 14 14"/>
    <path d="M3.05 11a9 9 0 1 0 .5-4.5"/>
    <polyline points="3 3 3 9 9 9"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatDateTime(d) {
  if (!d) return '—'
  return new Date(d).toLocaleString('en-PH', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function CheckItem({ status, label, sub }) {
  const isDone    = status === 'done'
  const isPartial = status === 'partial'
  const isWarn    = status === 'warn'

  return (
    <div className={styles.checkItem}>
      <span
        className={`${styles.checkIcon} ${
          isDone ? styles.checkDone : isPartial || isWarn ? styles.checkPartial : styles.checkPending
        }`}
      >
        {isDone ? <IconCheck /> : isPartial || isWarn ? <IconAlert /> : <IconMinus />}
      </span>
      <div className={styles.checkText}>
        <span className={`${styles.checkLabel} ${isDone ? styles.checkLabelDone : ''}`}>{label}</span>
        {sub && <span className={styles.checkSub}>{sub}</span>}
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function SubmissionCenterPage({ classOfferingId }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [status, setStatus]     = useState(null)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)
  const [dataKey, setDataKey]   = useState(0)

  const [exportingMid, setExportingMid] = useState(false)
  const [exportingFin, setExportingFin] = useState(false)
  const [exportError, setExportError]   = useState(null)

  // Load submission status
  useEffect(() => {
    if (!classOfferingId) { setStatus(null); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchSubmissionStatus(classOfferingId)
      .then(data => { if (!cancelled) setStatus(data) })
      .catch(e => { if (!cancelled) setError(`Failed to load: ${e.message}`) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [classOfferingId, dataKey])

  async function handleExport(period) {
    if (!classOfferingId || !userId) return
    setExportError(null)
    if (period === 'midterm') setExportingMid(true)
    else setExportingFin(true)
    try {
      await exportAndLog(classOfferingId, userId, period)
      setDataKey(k => k + 1)
    } catch (e) {
      setExportError(`Export failed: ${e.message}`)
    } finally {
      if (period === 'midterm') setExportingMid(false)
      else setExportingFin(false)
    }
  }

  // Compute checklist statuses
  function getChecklist(s) {
    if (!s) return null
    const { totalStudents, settingsConfigured, midtermDone, finalDone, isLocked, lockedAt, gradesPosted, postedAt } = s

    const midStatus = totalStudents === 0 ? 'pending'
      : midtermDone === totalStudents ? 'done'
      : midtermDone > 0 ? 'partial' : 'pending'

    const finStatus = totalStudents === 0 ? 'pending'
      : finalDone === totalStudents ? 'done'
      : finalDone > 0 ? 'partial' : 'pending'

    return [
      {
        status: settingsConfigured ? 'done' : 'pending',
        label: 'Grade settings configured',
        sub: settingsConfigured ? 'Weights and max scores are set' : 'Go to Gradebook → Settings',
      },
      {
        status: midStatus,
        label: 'Midterm grades computed',
        sub: totalStudents > 0
          ? `${midtermDone} of ${totalStudents} students`
          : 'No students enrolled',
      },
      {
        status: finStatus,
        label: 'Final term grades computed',
        sub: totalStudents > 0
          ? `${finalDone} of ${totalStudents} students`
          : 'No students enrolled',
      },
      {
        status: isLocked ? 'done' : 'warn',
        label: 'Grade sheet locked',
        sub: isLocked
          ? `Locked ${formatDateTime(lockedAt)}`
          : 'Go to Gradebook → Settings to lock',
      },
      {
        status: gradesPosted ? 'done' : 'pending',
        label: 'Grades finalized',
        sub: gradesPosted
          ? `Finalized ${formatDateTime(postedAt)}`
          : 'Go to Finalize Grades tab to finalize',
      },
    ]
  }

  const checklist = getChecklist(status)
  const allDone = checklist?.every(c => c.status === 'done') ?? false
  const doneCnt = checklist?.filter(c => c.status === 'done').length ?? 0

  if (!classOfferingId) return null

  return (
    <div className={styles.page}>

      {/* ── Controls ── */}
      <div className={styles.controls}>
        <span className={styles.pageLabel}>Submission Center</span>

        <span className={styles.controlSpacer} />

        {!loading && checklist && (
          <span className={`${styles.statusChip} ${allDone ? styles.statusChipDone : ''}`}>
            {allDone ? 'Fully Submitted' : `${doneCnt} of ${checklist.length} complete`}
          </span>
        )}
      </div>

      {/* ── Error ── */}
      {error && (
        <div className={styles.errorBanner}>
          {error}
          <button className={styles.errorClose} onClick={() => setError(null)}>×</button>
        </div>
      )}

      {/* ── Body ── */}
      <div className={styles.body}>

        {loading ? (
          <div className={styles.loadingWrap}>
            {[1, 2, 3].map(i => (
              <div key={i} className={styles.skeletonCard} style={{ opacity: 1 - (i - 1) * 0.3 }} />
            ))}
          </div>
        ) : !status ? null : (
          <>

            {/* ── Readiness card ── */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <span className={styles.cardTitle}>Submission Readiness</span>
                <span className={`${styles.readinessBadge} ${allDone ? styles.readinessDone : ''}`}>
                  {doneCnt}/{checklist.length}
                </span>
              </div>
              <div className={styles.cardBody}>
                {checklist.map((item, i) => (
                  <CheckItem key={i} {...item} />
                ))}
              </div>
            </div>

            {/* ── Export card ── */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <span className={styles.cardTitle}>Export Grade Sheet</span>
                <span className={styles.cardNote}>PSU official template required</span>
              </div>
              <div className={styles.cardBody}>
                {exportError && (
                  <div className={styles.exportError}>
                    {exportError}
                    <button className={styles.errorClose} onClick={() => setExportError(null)}>×</button>
                  </div>
                )}
                {!status.isLocked && (
                  <div className={styles.exportWarning}>
                    Grade sheet is not locked. Exported grades may still change.
                  </div>
                )}
                <div className={styles.exportRow}>
                  <div className={styles.exportCard}>
                    <div className={styles.exportCardTop}>
                      <span className={styles.exportPeriodTag}>Midterm</span>
                      <span className={styles.exportDesc}>
                        Midterm grade sheet for official department submission
                      </span>
                    </div>
                    <button
                      className={styles.exportBtn}
                      disabled={exportingMid || status.totalStudents === 0}
                      onClick={() => handleExport('midterm')}
                    >
                      <IconDownload />
                      {exportingMid ? 'Exporting…' : 'Download Midterm'}
                    </button>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardTop}>
                      <span className={`${styles.exportPeriodTag} ${styles.exportPeriodFinal}`}>Final</span>
                      <span className={styles.exportDesc}>
                        Final grade sheet for official department submission
                      </span>
                    </div>
                    <button
                      className={`${styles.exportBtn} ${styles.exportBtnFinal}`}
                      disabled={exportingFin || status.totalStudents === 0}
                      onClick={() => handleExport('final')}
                    >
                      <IconDownload />
                      {exportingFin ? 'Exporting…' : 'Download Final'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* ── History card ── */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <span className={styles.cardTitle}>Export History</span>
                <span className={styles.cardHistoryIcon}><IconHistory /></span>
              </div>
              <div className={styles.cardBody}>
                {status.exportLogs.length === 0 ? (
                  <div className={styles.historyEmpty}>No exports yet for this class.</div>
                ) : (
                  <div className={styles.historyTable}>
                    <div className={styles.historyHead}>
                      <span>#</span>
                      <span>Type</span>
                      <span>File Name</span>
                      <span>Students</span>
                      <span>Exported</span>
                    </div>
                    {status.exportLogs.map((log, i) => (
                      <div key={log.id} className={styles.historyRow}>
                        <span className={styles.historyIdx}>{i + 1}</span>
                        <span>
                          <span className={`${styles.historyPill} ${log.export_type === 'final' ? styles.historyPillFinal : ''}`}>
                            {log.export_type === 'midterm' ? 'Midterm' : 'Final'}
                          </span>
                        </span>
                        <span className={styles.historyFile} title={log.file_name}>{log.file_name}</span>
                        <span className={styles.historyCount}>{log.student_count}</span>
                        <span className={styles.historyDate}>{formatDateTime(log.exported_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

          </>
        )}
      </div>
    </div>
  )
}
