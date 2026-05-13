import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchTeacherRecord,
  fetchArchivedTerms,
  fetchActiveAssignments,
} from './services/classesService'
import styles from './ArchivedClassesPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconArchive = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="21 8 21 21 3 21 3 8"/>
    <rect x="1" y="3" width="22" height="5"/>
    <line x1="10" y1="12" x2="14" y2="12"/>
  </svg>
)

const IconEmpty = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="21 8 21 21 3 21 3 8"/>
    <rect x="1" y="3" width="22" height="5"/>
    <line x1="10" y1="12" x2="14" y2="12"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function termLabel(term) {
  const sem = term.semester === 1 ? '1st Semester' : '2nd Semester'
  return `${term.school_year} — ${sem}`
}

function semLabel(sem) {
  if (sem === 1) return '1st Sem'
  if (sem === 2) return '2nd Sem'
  return ''
}

function SkeletonRows({ count = 5 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.18 }} />
      ))}
    </>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function ArchivedClassesPage() {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [teacherRec, setTeacherRec]   = useState(null)
  const [terms, setTerms]             = useState([])
  const [selectedTerm, setSelectedTerm] = useState(null)
  const [assignments, setAssignments] = useState([])
  const [loadingTerms, setLoadingTerms]   = useState(true)
  const [loadingClasses, setLoadingClasses] = useState(false)
  const [error, setError]             = useState(null)

  // Load teacher + past terms
  const loadTerms = useCallback(async () => {
    if (!userId) return
    setLoadingTerms(true)
    setError(null)
    try {
      const rec = await fetchTeacherRecord(userId)
      setTeacherRec(rec)
      if (rec) {
        const pastTerms = await fetchArchivedTerms(rec.id)
        setTerms(pastTerms)
        if (pastTerms.length > 0) setSelectedTerm(pastTerms[0])
      }
    } catch (e) {
      console.error('Archived terms load error:', e)
      setError('Failed to load archived terms.')
    } finally {
      setLoadingTerms(false)
    }
  }, [userId])

  useEffect(() => { loadTerms() }, [loadTerms])

  // Load classes whenever selectedTerm changes
  useEffect(() => {
    if (!teacherRec || !selectedTerm) { setAssignments([]); return }
    setLoadingClasses(true)
    fetchActiveAssignments(teacherRec.id, selectedTerm.id)
      .then(data => setAssignments(data))
      .catch(e => {
        console.error('Archived classes load error:', e)
        setAssignments([])
      })
      .finally(() => setLoadingClasses(false))
  }, [teacherRec, selectedTerm])

  return (
    <div className={styles.page}>

      {/* ── Term selector ── */}
      <div className={styles.termBar}>
        <div className={styles.termBarLeft}>
          <span className={styles.termBarLabel}>Past Term</span>
          {loadingTerms ? (
            <span className={styles.termSkeleton} />
          ) : terms.length === 0 ? (
            <span className={styles.termNone}>No archived terms found</span>
          ) : (
            <select
              className={styles.termSelect}
              value={selectedTerm?.id ?? ''}
              onChange={e => {
                const found = terms.find(term => term.id === e.target.value)
                setSelectedTerm(found ?? null)
              }}
            >
              {terms.map(t => (
                <option key={t.id} value={t.id}>{termLabel(t)}</option>
              ))}
            </select>
          )}
        </div>
        <span className={styles.readOnlyBadge}>Read-only</span>
      </div>

      {/* ── Classes card ── */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <span className={styles.cardIcon}><IconArchive /></span>
            <span className={styles.cardTitle}>Archived Classes</span>
            {selectedTerm && (
              <span className={styles.cardTermChip}>{termLabel(selectedTerm)}</span>
            )}
          </div>
          {!loadingClasses && assignments.length > 0 && (
            <span className={styles.countBadge}>
              {assignments.length} {assignments.length === 1 ? 'subject' : 'subjects'}
            </span>
          )}
        </div>

        <div className={styles.cardBody}>
          {loadingTerms || loadingClasses ? (
            <SkeletonRows count={5} />
          ) : error ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyMsg}>{error}</span>
            </div>
          ) : terms.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><IconEmpty /></span>
              <span className={styles.emptyTitle}>No archived classes</span>
              <span className={styles.emptyMsg}>Past term records will appear here once a term closes.</span>
            </div>
          ) : assignments.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><IconEmpty /></span>
              <span className={styles.emptyMsg}>No subjects found for this term.</span>
            </div>
          ) : (
            <>
              <div className={styles.tableHead}>
                <span className={styles.colIndex}>#</span>
                <span className={styles.colCode}>Code</span>
                <span className={styles.colTitle}>Subject</span>
                <span className={styles.colProgram}>Program</span>
                <span className={styles.colMeta}>Year / Sem</span>
                <span className={styles.colUnits}>Units</span>
              </div>

              {assignments.map((a, i) => {
                const sub  = a.subjects ?? {}
                const prog = a.programs ?? {}
                const yr   = sub.year_level ? `Year ${sub.year_level}` : '—'
                const sem  = semLabel(sub.semester)

                return (
                  <div key={a.id} className={styles.row}>
                    <span className={styles.colIndex}>
                      <span className={styles.indexBadge}>{i + 1}</span>
                    </span>
                    <span className={styles.colCode}>
                      <span className={styles.subjectCode}>{sub.subject_code ?? '—'}</span>
                    </span>
                    <span className={styles.colTitle}>
                      <span className={styles.subjectTitle}>{sub.title ?? '—'}</span>
                    </span>
                    <span className={styles.colProgram}>
                      {prog.code
                        ? <span className={styles.programBadge}>{prog.code}</span>
                        : '—'}
                    </span>
                    <span className={styles.colMeta}>
                      <span className={styles.metaText}>{[yr, sem].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className={styles.colUnits}>
                      {sub.credit_units != null
                        ? <span className={styles.unitsBadge}>{sub.credit_units} units</span>
                        : '—'}
                    </span>
                  </div>
                )
              })}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
