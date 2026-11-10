import { useState, useEffect, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchActiveTerm,
  fetchTeacherRecord,
  fetchActiveAssignments,
  fetchSchedulePublicationStatus,
  formatUnits,
} from './services/classesService'
import {
  fetchTeacherScheduledSections,
  ensureClassOffering,
} from '@/features/ClassRoster/services/classRosterService'
import styles from './ActiveClassesPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconClasses = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
  </svg>
)

const ChevronRight = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 18 15 12 9 6"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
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
export default function ActiveClassesPage({ onClassSelect }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [term, setTerm]               = useState(null)
  const [isPublished, setIsPublished] = useState(false)
  const [assignments, setAssignments] = useState([])
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState(null)

  // Accordion
  const [expandedId, setExpandedId]     = useState(null)
  const [sectionsMap, setSectionsMap]   = useState({}) // assignmentId → sections[]
  const [loadingMap, setLoadingMap]     = useState({}) // assignmentId → bool
  const [enteringSection, setEnteringSection] = useState(null) // section.id being entered
  const [enterError, setEnterError]     = useState(null)

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    setError(null)
    try {
      const [activeTerm, teacherRec] = await Promise.all([
        fetchActiveTerm(),
        fetchTeacherRecord(userId),
      ])
      setTerm(activeTerm)
      if (activeTerm) {
        fetchSchedulePublicationStatus(activeTerm.id)
          .then(setIsPublished)
          .catch(() => setIsPublished(false))
      } else {
        setIsPublished(false)
      }
      if (activeTerm && teacherRec) {
        const data = await fetchActiveAssignments(teacherRec.id, activeTerm.id)
        setAssignments(data)
      }
    } catch (e) {
      console.error('Active classes load error:', e)
      setError('Failed to load class assignments.')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  // Pre-cache scheduled sections for every assignment so they load offline
  useEffect(() => {
    if (!assignments.length || !isPublished) return
    assignments.forEach(a => {
      fetchTeacherScheduledSections(a.term_id, a.subject_id, a.teacher_id).catch(() => {})
    })
  }, [assignments, isPublished])

  function handleRowClick(assignment) {
    const id = assignment.id
    if (expandedId === id) { setExpandedId(null); return }
    setExpandedId(id)
    if (!isPublished) return
    if (!sectionsMap[id]) {
      setLoadingMap(m => ({ ...m, [id]: true }))
      fetchTeacherScheduledSections(assignment.term_id, assignment.subject_id, assignment.teacher_id)
        .then(data => setSectionsMap(m => ({ ...m, [id]: data })))
        .catch(() => setSectionsMap(m => ({ ...m, [id]: [] })))
        .finally(() => setLoadingMap(m => ({ ...m, [id]: false })))
    }
  }

  async function handleSectionClick(e, assignment, section) {
    e.stopPropagation()
    if (enteringSection) return
    setEnteringSection(section.id)
    setEnterError(null)
    try {
      const offeringId = await ensureClassOffering({
        teacherId: assignment.teacher_id,
        subjectId: assignment.subject_id,
        termId:    assignment.term_id,
        programId: assignment.program_id,
        sectionId: section.id,
      })
      onClassSelect?.(assignment, offeringId, section)
    } catch (err) {
      setEnterError(err.message ?? 'Failed to open class.')
      setTimeout(() => setEnterError(null), 4000)
    } finally {
      setEnteringSection(null)
    }
  }

  const termName = term
    ? `${term.school_year} — ${term.is_summer ? 'Summer Term' : (term.semester === 1 ? '1st Semester' : '2nd Semester')}`
    : null

  return (
    <div className={styles.page}>

      {/* ── Term banner ── */}
      <div className={styles.termBanner}>
        <div className={styles.termInfo}>
          <span className={styles.termLabel}>Active Academic Term</span>
          {loading ? (
            <span className={styles.termName} style={{ opacity: 0.4 }}>Loading…</span>
          ) : termName ? (
            <span className={styles.termName}>{termName}</span>
          ) : (
            <span className={styles.termName} style={{ opacity: 0.5 }}>No active term</span>
          )}
        </div>
        <div className={styles.termBadge}>
          <span className={styles.termDot} />
          Active
        </div>
      </div>

      {enterError && (
        <div style={{ margin: '0 0 8px', padding: '8px 16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, color: '#b91c1c', fontSize: '0.8rem' }}>
          {enterError}
        </div>
      )}

      {/* ── Classes card ── */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <span className={styles.cardIcon}><IconClasses /></span>
            <span className={styles.cardTitle}>My Classes This Term</span>
          </div>
          {!loading && (
            <span className={styles.countBadge}>
              {assignments.length} {assignments.length === 1 ? 'subject' : 'subjects'}
            </span>
          )}
        </div>

        <div className={styles.cardBody}>
          {loading ? (
            <SkeletonRows count={5} />
          ) : error ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyMsg}>{error}</span>
            </div>
          ) : assignments.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><IconClasses /></span>
              <span className={styles.emptyMsg}>No subjects assigned for this term.</span>
            </div>
          ) : (
            <>
              {/* Column headers */}
              <div className={styles.tableHead}>
                <span className={styles.colIndex}>#</span>
                <span className={styles.colCode}>Code</span>
                <span className={styles.colTitle}>Subject</span>
                <span className={styles.colProgram}>Program</span>
                <span className={styles.colMeta}>Year / Sem</span>
                <span className={styles.colUnits}>Units</span>
                <span className={styles.colAction} />
              </div>

              {assignments.map((a, i) => {
                const sub        = a.subjects ?? {}
                const prog       = a.programs ?? {}
                const yr         = sub.year_level ? `Year ${sub.year_level}` : '—'
                const sem        = semLabel(sub.semester)
                const isExpanded = expandedId === a.id
                const sections   = sectionsMap[a.id] ?? []
                const isLoading  = loadingMap[a.id] ?? false

                return (
                  <div key={a.id} className={styles.rowGroup}>
                    {/* Subject row */}
                    <button
                      className={`${styles.row} ${isExpanded ? styles.rowExpanded : ''}`}
                      onClick={() => handleRowClick(a)}
                    >
                      <span className={styles.colIndex}>
                        <span className={`${styles.indexBadge} ${isExpanded ? styles.indexBadgeActive : ''}`}>{i + 1}</span>
                      </span>
                      <span className={styles.colCode}>
                        <span className={styles.subjectCode}>{sub.subject_code ?? '—'}</span>
                      </span>
                      <span className={styles.colTitle}>
                        <span className={styles.subjectTitle}>{sub.title ?? '—'}</span>
                      </span>
                      <span className={styles.colProgram}>
                        {prog.code ? (
                          <span className={styles.programBadge}>{prog.code}</span>
                        ) : '—'}
                      </span>
                      <span className={styles.colMeta}>
                        <span className={styles.metaText}>{[yr, sem].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className={styles.colUnits}>
                        {formatUnits(sub) != null
                          ? <span className={styles.unitsBadge}>{formatUnits(sub)} units</span>
                          : '—'
                        }
                      </span>
                      <span className={styles.colAction}>
                        <span className={`${styles.chevron} ${isExpanded ? styles.chevronDown : ''}`}>
                          <ChevronRight />
                        </span>
                      </span>
                    </button>

                    {/* Section expansion panel */}
                    {isExpanded && (
                      <div className={styles.sectionPanel}>
                        <span className={styles.sectionPanelLabel}>Select section:</span>
                        {!isPublished ? (
                          <span className={styles.sectionMsg}>Schedule not yet published for this term.</span>
                        ) : isLoading ? (
                          <span className={styles.sectionMsg}>Loading…</span>
                        ) : sections.length === 0 ? (
                          <span className={styles.sectionMsg}>You are not scheduled for any section of this subject yet.</span>
                        ) : (
                          <div className={styles.sectionChips}>
                            {sections.map(sec => {
                              const isEntering = enteringSection === sec.id
                              return (
                                <button
                                  key={sec.id}
                                  className={styles.sectionChip}
                                  disabled={!!enteringSection}
                                  onClick={e => handleSectionClick(e, a, sec)}
                                >
                                  {isEntering ? 'Opening…' : sec.section_code}
                                  {!isEntering && <span className={styles.sectionChipArrow}><ChevronRight /></span>}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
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
