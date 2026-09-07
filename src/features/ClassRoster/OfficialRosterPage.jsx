import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuthSession } from '@/hooks/useAuthSession'
import {
  fetchRosterStudents,
  removeStudentFromRoster,
  restoreStudentToRoster,
} from './services/classRosterService'
import ClasslistImportModal from './ClasslistImportModal'
import AddStudentModal from './AddStudentModal'
import EditStudentModal from './EditStudentModal'
import ImportHistoryPanel from './ImportHistoryPanel'
import ClearRosterModal from './ClearRosterModal'
import styles from './OfficialRosterPage.module.css'

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconImport = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="17 8 12 3 7 8"/>
    <line x1="12" y1="3" x2="12" y2="15"/>
  </svg>
)
const IconRoster = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
    <circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
    <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
)
const IconSearch = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
  </svg>
)
const IconSelect = () => (
  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
  </svg>
)
const IconPlus = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"/>
    <line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
)
const IconTrash = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6"/>
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/>
    <path d="M9 6V4h6v2"/>
  </svg>
)
const IconRestore = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
    <path d="M3 3v5h5"/>
  </svg>
)
const IconPencil = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>
)
const IconAlertTriangle = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
    <line x1="12" y1="9" x2="12" y2="13"/>
    <line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>
)
const IconAppLinked = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="2" width="14" height="20" rx="2"/>
    <path d="M9 16l2 2 4-5"/>
  </svg>
)
const IconAppUnlinked = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="2" width="14" height="20" rx="2"/>
    <line x1="12" y1="18" x2="12.01" y2="18"/>
  </svg>
)
const IconHistory = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
    <path d="M3 3v5h5"/>
    <path d="M12 7v5l4 2"/>
  </svg>
)

// ── Helpers ───────────────────────────────────────────────────────────────────
function fullName(s) {
  if (!s) return '—'
  const parts = [s.last_name, s.first_name]
  if (s.middle_name) parts[1] += ` ${s.middle_name[0]}.`
  return parts.filter(Boolean).join(', ')
}

function SkeletonRows({ count = 6 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeletonRow} style={{ opacity: 1 - i * 0.15 }} />
      ))}
    </>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function OfficialRosterPage({ selectedAssignment, classOfferingId, selectedSection, readOnly = false }) {
  const { session } = useAuthSession()
  const userId = session?.user?.id

  const [effectiveId, setEffectiveId]           = useState(classOfferingId)
  const [students, setStudents]                 = useState([])
  const [loadingStudents, setLoadingStudents]   = useState(false)
  const [error, setError]                       = useState(null)
  const [refreshKey, setRefreshKey]             = useState(0)
  const [showImport, setShowImport]             = useState(false)
  const [showAdd, setShowAdd]                   = useState(false)
  const [searchQuery, setSearchQuery]           = useState('')
  const [typeFilter, setTypeFilter]             = useState('all')

  // Inline remove/restore confirm
  const [confirmRow, setConfirmRow]     = useState(null) // { id, name, action: 'remove'|'restore' }
  const [removeReason, setRemoveReason] = useState('Dropped')
  const [removing, setRemoving]         = useState(false)

  // Edit student
  const [editRow, setEditRow] = useState(null) // students sub-object

  // Import history
  const [showHistory, setShowHistory] = useState(false)

  // Clear roster
  const [showClear, setShowClear] = useState(false)

  const loading = loadingStudents

  const [selectedIdx, setSelectedIdx] = useState(null)
  const tableRef = useRef(null)
  const rowRefs  = useRef([])
  const filteredLengthRef = useRef(0)

  // Sync effectiveId when the navigator switches to a different offering
  useEffect(() => {
    setEffectiveId(classOfferingId)
    setSearchQuery('')
    setTypeFilter('all')
    setConfirmRow(null)
    setShowHistory(false)
    setSelectedIdx(null)
  }, [classOfferingId])

  useEffect(() => {
    if (selectedIdx !== null && rowRefs.current[selectedIdx]) {
      rowRefs.current[selectedIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIdx])

  const handleKeyDown = useCallback((e) => {
    if (filteredLengthRef.current === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.min(prev + 1, filteredLengthRef.current - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0))
    }
  }, [])

  // Reload students when effectiveId changes or data is refreshed
  useEffect(() => {
    if (!effectiveId) { setStudents([]); return }
    let cancelled = false
    setLoadingStudents(true)
    fetchRosterStudents([effectiveId])
      .then(data => { if (!cancelled) setStudents(data) })
      .catch(() => { if (!cancelled) setError('Failed to load students.') })
      .finally(() => { if (!cancelled) setLoadingStudents(false) })
    return () => { cancelled = true }
  }, [effectiveId, refreshKey])

  async function handleRemove() {
    if (!confirmRow || removing) return
    setRemoving(true)
    try {
      await removeStudentFromRoster(confirmRow.id, removeReason)
      setStudents(prev => prev.map(r =>
        r.id === confirmRow.id ? { ...r, is_active: false, remove_reason: removeReason } : r
      ))
      setConfirmRow(null)
    } catch (e) {
      setError(`Failed to remove: ${e.message}`)
      setConfirmRow(null)
    } finally {
      setRemoving(false)
    }
  }

  async function handleRestore() {
    if (!confirmRow || removing) return
    setRemoving(true)
    try {
      await restoreStudentToRoster(confirmRow.id)
      setStudents(prev => prev.map(r =>
        r.id === confirmRow.id ? { ...r, is_active: true, remove_reason: null, removed_at: null } : r
      ))
      setConfirmRow(null)
    } catch (e) {
      setError(`Failed to restore: ${e.message}`)
      setConfirmRow(null)
    } finally {
      setRemoving(false)
    }
  }

  function handleStudentSaved(updatedStudent) {
    setStudents(prev => prev.map(r =>
      r.students?.id === updatedStudent.id
        ? { ...r, students: { ...r.students, ...updatedStudent } }
        : r
    ))
    setEditRow(null)
  }

  // ── No class selected ───────────────────────────────────────────────────────
  if (!selectedAssignment) {
    return (
      <div className={styles.page}>
        <div className={styles.unselectedState}>
          <span className={styles.unselectedIcon}><IconSelect /></span>
          <span className={styles.unselectedTitle}>No class selected</span>
          <span className={styles.unselectedMsg}>
            Go to My Classes → Active Term Classes and select a class to view its roster.
          </span>
        </div>
      </div>
    )
  }

  const activeCount  = students.filter(s => s.is_active).length
  const removedCount = students.filter(s => !s.is_active).length

  const subjectYear = selectedAssignment.subjects?.year_level ?? null

  const q = searchQuery.trim().toLowerCase()
  const filteredStudents = students.filter(row => {
    const s = row.students ?? {}
    if (q) {
      const name = [s.last_name, s.first_name, s.middle_name].filter(Boolean).join(' ').toLowerCase()
      if (!name.includes(q) && !(s.student_number ?? '').toLowerCase().includes(q)) return false
    }
    if (typeFilter !== 'all') {
      // "Regular" for this class means the subject's own year level matches the student's
      // actual stored current_year_level -- the same on-schedule definition used everywhere
      // else in the system (auto_award_honors, get_student_rankings), not a batch-number guess.
      const isReg = subjectYear != null && s.current_year_level != null
        ? s.current_year_level === subjectYear
        : null
      if (typeFilter === 'regular'   && isReg !== true)  return false
      if (typeFilter === 'irregular' && isReg !== false) return false
    }
    return true
  })
  filteredLengthRef.current = filteredStudents.length

  return (
    <div className={styles.page}>

      {/* ── Roster card ── */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <span className={styles.cardIcon}><IconRoster /></span>
            <span className={styles.cardTitle}>Official Roster</span>
          </div>
          <div className={styles.headerRight}>
            {!loading && removedCount > 0 && (
              <span className={styles.removedNote}>{removedCount} removed</span>
            )}
            {!loading && students.length > 0 && (
              <span className={styles.countBadge}>
                {q ? `${filteredStudents.length} of ${students.length}` : `${students.length} total`}
              </span>
            )}
            {!readOnly && !loading && students.length > 0 && effectiveId && (
              <>
                <span className={styles.dangerDivider} />
                <button className={styles.clearBtn} onClick={() => setShowClear(true)}>
                  <IconAlertTriangle />
                  <span>Clear Roster</span>
                </button>
              </>
            )}
            {!loading && effectiveId && (
              <button
                className={`${styles.historyBtn} ${showHistory ? styles.historyBtnActive : ''}`}
                onClick={() => setShowHistory(h => !h)}
              >
                <IconHistory />
                <span>History</span>
              </button>
            )}
            {!readOnly && !loading && effectiveId && (
              <button className={styles.addBtn} onClick={() => setShowAdd(true)}>
                <IconPlus />
                <span>Add Student</span>
              </button>
            )}
            {!readOnly && !loading && (
              <button className={styles.importBtn} onClick={() => setShowImport(true)}>
                <IconImport />
                <span>Import Classlist</span>
              </button>
            )}
          </div>
        </div>

        {/* Search + filter + section tabs */}
        {!loading && (
          <div className={styles.cardSubHeader}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}><IconSearch /></span>
              <input
                className={styles.searchInput}
                type="text"
                placeholder="Search name or student no."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button className={styles.searchClear} onClick={() => setSearchQuery('')}>×</button>
              )}
            </div>
            <div className={styles.typeFilterBar}>
              {['all', 'regular', 'irregular'].map(f => (
                <button
                  key={f}
                  className={`${styles.typeFilterBtn} ${typeFilter === f ? styles.typeFilterActive : ''} ${f === 'regular' ? styles.typeFilterRegular : ''} ${f === 'irregular' ? styles.typeFilterIrregular : ''}`}
                  onClick={() => setTypeFilter(f)}
                >
                  {f === 'all' ? 'All' : f === 'regular' ? 'Regular' : 'Irregular'}
                </button>
              ))}
            </div>

          </div>
        )}

        {showHistory && effectiveId && (
          <ImportHistoryPanel
            classOfferingId={effectiveId}
            onUndone={() => { setRefreshKey(k => k + 1); }}
            onClose={() => setShowHistory(false)}
            readOnly={readOnly}
          />
        )}

        <div
          ref={tableRef}
          className={styles.cardBody}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          onClick={() => tableRef.current?.focus()}
        >
          {loading ? (
            <SkeletonRows count={6} />
          ) : error ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyMsg}>{error}</span>
            </div>
          ) : students.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><IconRoster /></span>
              <span className={styles.emptyTitle}>No students enrolled</span>
              <span className={styles.emptyMsg}>
                Import the PSU portal classlist to populate this roster.
              </span>
              {!readOnly && (
                <button className={styles.importBtnLarge} onClick={() => setShowImport(true)}>
                  <IconImport />
                  <span>Import Classlist</span>
                </button>
              )}
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyTitle}>No results</span>
              <span className={styles.emptyMsg}>No students match "{searchQuery}".</span>
            </div>
          ) : (
            <>
              <div className={styles.tableHead}>
                <span className={styles.colIndex}>#</span>
                <span className={styles.colStudentNo}>Student No.</span>
                <span className={styles.colName}>Full Name</span>
                <span className={styles.colApp}>App</span>
                <span className={styles.colSex}>Gender</span>
                <span className={styles.colContact}>Contact</span>
                <span className={styles.colProgram}>Program</span>
                <span className={styles.colYear}>Year</span>
                <span className={styles.colType}>Type</span>
                <span className={styles.colSource}>Source</span>
                <span className={styles.colStatus}>Status</span>
                <span className={styles.colActions}>Actions</span>
                <span className={styles.colHint}>↑↓</span>
              </div>

              {filteredStudents.map((row, i) => {
                const s          = row.students ?? {}
                const isActive   = row.is_active
                const isConfirming = confirmRow?.id === row.id
                const isRegular  = subjectYear != null && s.current_year_level != null
                  ? s.current_year_level === subjectYear
                  : null
                const displayYear = s.current_year_level ?? null

                // ── Inline confirm row ──────────────────────────────────────
                if (isConfirming) {
                  return (
                    <div
                      key={row.id}
                      className={`${styles.confirmRow} ${confirmRow.action === 'remove' ? styles.confirmRowRemove : styles.confirmRowRestore}`}
                    >
                      <span className={styles.confirmText}>
                        {confirmRow.action === 'remove' ? 'Remove' : 'Restore'}{' '}
                        <strong>{confirmRow.name}</strong>{' '}
                        {confirmRow.action === 'remove' ? 'from roster?' : 'to active roster?'}
                      </span>
                      {confirmRow.action === 'remove' && (
                        <select
                          className={styles.confirmReasonSelect}
                          value={removeReason}
                          onChange={e => setRemoveReason(e.target.value)}
                          disabled={removing}
                        >
                          <option value="Dropped">Dropped</option>
                          <option value="Transferred">Transferred</option>
                          <option value="Deceased">Deceased</option>
                          <option value="Added by error">Added by error</option>
                          <option value="Other">Other</option>
                        </select>
                      )}
                      <div className={styles.confirmActions}>
                        <button
                          className={styles.confirmCancelBtn}
                          onClick={() => setConfirmRow(null)}
                          disabled={removing}
                        >
                          Cancel
                        </button>
                        <button
                          className={`${styles.confirmActionBtn} ${confirmRow.action === 'remove' ? styles.confirmActionRemove : styles.confirmActionRestore}`}
                          onClick={confirmRow.action === 'remove' ? handleRemove : handleRestore}
                          disabled={removing}
                        >
                          {removing
                            ? (confirmRow.action === 'remove' ? 'Removing…' : 'Restoring…')
                            : (confirmRow.action === 'remove' ? 'Remove' : 'Restore')}
                        </button>
                      </div>
                    </div>
                  )
                }

                // ── Normal row ──────────────────────────────────────────────
                const isSelected = selectedIdx === i
                return (
                  <div
                    key={row.id}
                    ref={el => { rowRefs.current[i] = el }}
                    className={`${styles.row} ${!isActive ? styles.rowRemoved : ''} ${isSelected ? styles.rowSelected : ''}`}
                    onClick={() => { setSelectedIdx(i); tableRef.current?.focus() }}
                  >
                    <span className={styles.colIndex}>
                      <span className={`${styles.indexBadge} ${isSelected ? styles.indexBadgeSelected : ''}`}>{i + 1}</span>
                    </span>
                    <span className={styles.colStudentNo}>
                      <span className={styles.studentNo}>{s.student_number ?? '—'}</span>
                    </span>
                    <span className={styles.colName}>
                      <span className={styles.studentName}>{fullName(s)}</span>
                    </span>
                    <span className={styles.colApp} title={s.user_id ? 'Registered on the mobile app' : 'Has not registered on the mobile app yet'}>
                      {s.user_id
                        ? <span className={styles.appLinked}><IconAppLinked /></span>
                        : <span className={styles.appUnlinked}><IconAppUnlinked /></span>}
                    </span>
                    <span className={styles.colSex}>
                      <span className={styles.sexLabel}>{s.sex ?? '—'}</span>
                    </span>
                    <span className={styles.colContact}>
                      <span className={styles.contactText} title={s.contact_number ?? ''}>{s.contact_number ?? '—'}</span>
                    </span>
                    <span className={styles.colProgram}>
                      {s.programs?.code
                        ? <span className={styles.programBadge}>{s.programs.code}</span>
                        : '—'}
                    </span>
                    <span className={styles.colYear}>
                      {displayYear ? `Year ${displayYear}` : '—'}
                    </span>
                    <span className={styles.colType}>
                      {s.is_transferee ? (
                        <span className={`${styles.typeBadge} ${styles.typeTransferee}`}>Transferee</span>
                      ) : isRegular === null ? (
                        <span className={styles.muted}>—</span>
                      ) : isRegular ? (
                        <span className={`${styles.typeBadge} ${styles.typeRegular}`}>Regular</span>
                      ) : (
                        <span className={`${styles.typeBadge} ${styles.typeIrregular}`}>Irregular</span>
                      )}
                    </span>
                    <span className={styles.colSource}>
                      <span className={`${styles.sourceBadge} ${row.source === 'manual_add' ? styles.sourceManual : styles.sourceImport}`}>
                        {row.source === 'manual_add' ? 'Manual' : 'Import'}
                      </span>
                    </span>
                    <span className={styles.colStatus}>
                      <span className={`${styles.statusBadge} ${isActive ? styles.statusActive : styles.statusRemoved}`}>
                        {isActive ? 'Active' : 'Removed'}
                      </span>
                    </span>
                    <span className={styles.colActions}>
                      {!readOnly && (
                        <>
                          <button
                            className={`${styles.actionBtn} ${styles.actionBtnEdit}`}
                            onClick={e => { e.stopPropagation(); setEditRow(row.students) }}
                            title="Edit student info"
                          >
                            <IconPencil />
                          </button>
                          <button
                            className={`${styles.actionBtn} ${isActive ? styles.actionBtnRemove : styles.actionBtnRestore}`}
                            onClick={e => {
                              e.stopPropagation()
                              setConfirmRow({ id: row.id, name: fullName(s), action: isActive ? 'remove' : 'restore' })
                              setRemoveReason('Dropped')
                            }}
                            title={isActive ? 'Remove from roster' : 'Restore to roster'}
                          >
                            {isActive ? <IconTrash /> : <IconRestore />}
                          </button>
                        </>
                      )}
                    </span>
                    <span className={styles.colHint} />
                  </div>
                )
              })}
            </>
          )}
        </div>
      </div>

      {!readOnly && showImport && (
        <ClasslistImportModal
          selectedAssignment={selectedAssignment}
          selectedSection={selectedSection}
          existingOffering={effectiveId ? { id: effectiveId } : null}
          onImported={(newId) => {
            if (newId && !effectiveId) setEffectiveId(newId)
            setRefreshKey(k => k + 1)
          }}
          onClose={() => setShowImport(false)}
        />
      )}

      {!readOnly && showAdd && effectiveId && (
        <AddStudentModal
          selectedAssignment={selectedAssignment}
          activeOfferingId={effectiveId}
          onAdded={() => setRefreshKey(k => k + 1)}
          onClose={() => setShowAdd(false)}
        />
      )}

      {!readOnly && editRow && (
        <EditStudentModal
          student={editRow}
          onSaved={handleStudentSaved}
          onClose={() => setEditRow(null)}
        />
      )}

      {!readOnly && showClear && effectiveId && (
        <ClearRosterModal
          classOfferingId={effectiveId}
          sectionCode={selectedSection?.section_code ?? 'CONFIRM'}
          studentCount={students.length}
          onCleared={() => setRefreshKey(k => k + 1)}
          onClose={() => setShowClear(false)}
        />
      )}
    </div>
  )
}
