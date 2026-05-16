import { useState, useEffect, useRef } from 'react'
import * as XLSX from 'xlsx'
import { useAuthSession } from '@/hooks/useAuthSession'
import { supabase } from '@/config/supabase'
import { fetchSectionsForProgram, ensureClassOffering, importClasslist } from './services/classRosterService'
import styles from './ClasslistImportModal.module.css'

// ── XLSX parser ───────────────────────────────────────────────────────────────
function parseXlsx(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' })
        const sheet = wb.Sheets['eClassRecord']
        if (!sheet) {
          reject(new Error('Sheet "eClassRecord" not found. Upload the PSU portal classlist (.xlsx).'))
          return
        }
        // Row 9 onward (0-indexed range: 8)
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, range: 8 })
        const students = []
        const warnings = []
        const seen = new Set()
        for (const row of rows) {
          const studentNumber = String(row[1] ?? '').trim()
          const name = String(row[2] ?? '').trim()
          const sex  = String(row[3] ?? '').trim().toUpperCase()
          if (!studentNumber) continue
          if (!name)               { warnings.push(`No name for ${studentNumber} — skipped`); continue }
          if (!['F','M'].includes(sex)) { warnings.push(`"${name}" — invalid sex "${sex}" — skipped`); continue }
          if (seen.has(studentNumber)) { warnings.push(`Duplicate ${studentNumber} — skipped`); continue }
          seen.add(studentNumber)
          students.push({ studentNumber, name, sex })
        }
        if (students.length === 0) { reject(new Error('No valid student rows found in the file.')); return }
        resolve({ students, warnings })
      } catch (err) {
        reject(new Error('Cannot read file: ' + err.message))
      }
    }
    reader.onerror = () => reject(new Error('Failed to read file.'))
    reader.readAsArrayBuffer(file)
  })
}

// ── Icons ─────────────────────────────────────────────────────────────────────
const IconX = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)
const IconUpload = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="17 8 12 3 7 8"/>
    <line x1="12" y1="3" x2="12" y2="15"/>
  </svg>
)
const IconCheck = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
)

// ── Modal ─────────────────────────────────────────────────────────────────────
export default function ClasslistImportModal({ selectedAssignment, existingOffering, onImported, onClose }) {
  const { session } = useAuthSession()
  const fileInputRef = useRef(null)

  const [sections, setSections]             = useState([])
  const [sectionsLoading, setSectionsLoading] = useState(false)
  const [sectionId, setSectionId]           = useState(existingOffering?.section_id ?? '')

  const [file, setFile]       = useState(null)
  const [parsed, setParsed]   = useState(null)
  const [parseErr, setParseErr] = useState(null)
  const [parsing, setParsing] = useState(false)

  const [importing, setImporting] = useState(false)
  const [result, setResult]       = useState(null)
  const [importErr, setImportErr] = useState(null)

  const subjectYearLevel = selectedAssignment.subjects?.year_level ?? null

  useEffect(() => {
    setSectionsLoading(true)
    fetchSectionsForProgram(selectedAssignment.term_id, selectedAssignment.program_id, subjectYearLevel)
      .then(setSections)
      .catch(e => console.error('Sections error:', e))
      .finally(() => setSectionsLoading(false))
  }, [selectedAssignment.term_id, selectedAssignment.program_id, subjectYearLevel])

  async function handleFileChange(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setFile(f)
    setParsed(null)
    setParseErr(null)
    setParsing(true)
    try {
      const res = await parseXlsx(f)
      setParsed(res)
    } catch (err) {
      setParseErr(err.message)
    } finally {
      setParsing(false)
    }
  }

  async function handleImport() {
    if (!parsed || importing) return
    setImporting(true)
    setImportErr(null)
    try {
      const offeringId = await ensureClassOffering({
        teacherId:  selectedAssignment.teacher_id,
        subjectId:  selectedAssignment.subject_id,
        termId:     selectedAssignment.term_id,
        programId:  selectedAssignment.program_id,
        sectionId,
      })

      // Save original .xlsx as template for grade export
      try {
        const arrayBuffer = await file.arrayBuffer()
        await supabase.storage
          .from('class-templates')
          .upload(`${offeringId}/template.xlsx`, arrayBuffer, {
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            upsert: true,
          })
      } catch (uploadErr) {
        console.warn('Template upload failed (export may not work):', uploadErr)
      }

      const res = await importClasslist({
        classOfferingId:   offeringId,
        students:          parsed.students,
        teacherUserId:     session.user.id,
        fileName:          file.name,
        portalClassId:     file.name.split('_')[0] ?? null,
        portalSubjectCode: file.name.split('_').slice(1).join('_').replace(/\.xlsx$/i, '') || null,
        programId:         selectedAssignment.program_id,
        yearLevel:         selectedAssignment.subjects?.year_level ?? null,
      })
      setResult(res)
      onImported(offeringId)
    } catch (err) {
      setImportErr(err.message ?? 'Import failed.')
    } finally {
      setImporting(false)
    }
  }

  const canImport = !!parsed && !parsing && !parseErr && !!sectionId
  const sub = selectedAssignment.subjects ?? {}

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget && !importing) onClose() }}>
      <div className={styles.dialog}>

        {/* Header */}
        <div className={styles.dialogHeader}>
          <span className={styles.dialogTitle}>Import Classlist</span>
          <button className={styles.closeBtn} onClick={onClose} disabled={importing}><IconX /></button>
        </div>

        {/* Body */}
        <div className={styles.dialogBody}>

          {/* Class label */}
          <div className={styles.classLabel}>
            <span className={styles.classCode}>{sub.subject_code}</span>
            <span className={styles.classTitle}>{sub.title}</span>
          </div>

          {/* Section */}
          <div className={styles.field}>
            <label className={styles.fieldLabel}>
              Class Section <span className={styles.req}>*</span>
            </label>
            {sectionsLoading ? (
              <span className={styles.hint}>Loading sections…</span>
            ) : (
              <>
                <select
                  className={styles.select}
                  value={sectionId}
                  onChange={e => setSectionId(e.target.value)}
                  disabled={importing || !!result}
                >
                  <option value="">— Select section —</option>
                  {sections.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.section_code}
                    </option>
                  ))}
                </select>
                {subjectYearLevel != null && sections.length > 0 && (
                  <span className={styles.sectionHint}>
                    Showing Year {subjectYearLevel} sections only — matches subject year level
                  </span>
                )}
                {sections.length === 0 && (
                  <span className={styles.sectionWarn}>
                    No Year {subjectYearLevel} sections found for this term.
                  </span>
                )}
              </>
            )}
          </div>

          {/* File picker */}
          {!result && (
            <div className={styles.field}>
              <label className={styles.fieldLabel}>Classlist File (.xlsx)</label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx"
                onChange={handleFileChange}
                style={{ display: 'none' }}
                disabled={importing}
              />
              <div
                className={`${styles.dropZone} ${file ? styles.dropZoneFilled : ''}`}
                onClick={() => !importing && !result && fileInputRef.current?.click()}
              >
                {!file ? (
                  <>
                    <span className={styles.dropIcon}><IconUpload /></span>
                    <span className={styles.dropLabel}>Click to browse or drop .xlsx file</span>
                    <span className={styles.dropHint}>Use the PSU portal eClassRecord file</span>
                  </>
                ) : (
                  <div className={styles.fileInfo}>
                    <span className={styles.fileName}>{file.name}</span>
                    {parsing  && <span className={styles.hint}>Parsing…</span>}
                    {parsed   && <span className={styles.parsedNote}>{parsed.students.length} students found</span>}
                    {parseErr && <span className={styles.parseErrNote}>{parseErr}</span>}
                    {!importing && (
                      <button
                        className={styles.changeFileBtn}
                        onClick={e => { e.stopPropagation(); fileInputRef.current?.click() }}
                      >
                        Change file
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Parse warnings */}
          {parsed?.warnings?.length > 0 && !result && (
            <div className={styles.warnBox}>
              <span className={styles.warnTitle}>{parsed.warnings.length} row(s) skipped:</span>
              <ul className={styles.warnList}>
                {parsed.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          {/* Preview table */}
          {parsed && !result && (
            <div className={styles.preview}>
              <div className={styles.previewHead}>
                <span>#</span>
                <span>Student No.</span>
                <span>Name</span>
                <span>Sex</span>
              </div>
              <div className={styles.previewBody}>
                {parsed.students.map((s, i) => (
                  <div key={i} className={styles.previewRow}>
                    <span>{i + 1}</span>
                    <span className={styles.previewStudentNo}>{s.studentNumber}</span>
                    <span className={styles.previewName}>{s.name}</span>
                    <span>{s.sex}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Import error */}
          {importErr && <div className={styles.errBox}>{importErr}</div>}

          {/* Result */}
          {result && (
            <div className={styles.resultBox}>
              <div className={styles.resultIcon}><IconCheck /></div>
              <div className={styles.resultTitle}>Import Complete</div>
              <div className={styles.resultStats}>
                <div className={styles.statItem}>
                  <span className={styles.statNum}>{result.added}</span>
                  <span className={styles.statLabel}>Added to Roster</span>
                </div>
                <div className={styles.statDivider} />
                <div className={styles.statItem}>
                  <span className={styles.statNum}>{result.skipped}</span>
                  <span className={styles.statLabel}>Already Enrolled</span>
                </div>
                <div className={styles.statDivider} />
                <div className={styles.statItem}>
                  <span className={styles.statNum}>{result.total}</span>
                  <span className={styles.statLabel}>Total in File</span>
                </div>
              </div>
              {result.warnings.length > 0 && (
                <div className={styles.warnBox} style={{ marginTop: 12 }}>
                  <span className={styles.warnTitle}>{result.warnings.length} warning(s):</span>
                  <ul className={styles.warnList}>
                    {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={styles.dialogFooter}>
          {result ? (
            <button className={styles.btnPrimary} onClick={onClose}>Close</button>
          ) : (
            <>
              <button className={styles.btnCancel} onClick={onClose} disabled={importing}>Cancel</button>
              <button
                className={styles.btnPrimary}
                onClick={handleImport}
                disabled={!canImport || importing}
              >
                {importing
                  ? 'Importing…'
                  : parsed && canImport
                    ? `Import ${parsed.students.length} Students`
                    : 'Import'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
