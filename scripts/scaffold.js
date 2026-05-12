const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')

const files = [
  // Root config
  'jsconfig.json',
  '.env.example',
  '.gitignore',

  // Build assets (placeholders)
  'build/.gitkeep',

  // Scripts
  'scripts/postbuild-copy.js',
  'scripts/prepackage-checks.js',
  'scripts/release-notes.js',

  // Electron main
  'electron/main/index.js',
  'electron/main/windowManager.js',
  'electron/main/menuBuilder.js',
  'electron/main/trayManager.js',
  'electron/main/protocolHandler.js',
  'electron/main/lifecycle.js',
  'electron/main/storage/localDb.js',
  'electron/main/storage/keyStore.js',
  'electron/main/storage/localMigrations.js',
  'electron/main/storage/queueRepository.js',
  'electron/main/updater/autoUpdateService.js',
  'electron/main/updater/updateDialog.js',
  'electron/main/security/cspPolicy.js',
  'electron/main/security/externalLinkGuard.js',
  'electron/main/security/permissionPolicy.js',
  'electron/main/ipc/channels.js',
  'electron/main/ipc/authIpc.js',
  'electron/main/ipc/classIpc.js',
  'electron/main/ipc/attendanceIpc.js',
  'electron/main/ipc/gradebookIpc.js',
  'electron/main/ipc/postingIpc.js',
  'electron/main/ipc/importIpc.js',
  'electron/main/ipc/exportIpc.js',
  'electron/main/ipc/syncIpc.js',
  'electron/main/ipc/storageIpc.js',
  'electron/main/ipc/auditIpc.js',
  'electron/main/ipc/notificationIpc.js',
  'electron/main/ipc/appStateIpc.js',

  // Electron preload
  'electron/preload/index.js',
  'electron/preload/bridge/authBridge.js',
  'electron/preload/bridge/classBridge.js',
  'electron/preload/bridge/attendanceBridge.js',
  'electron/preload/bridge/gradebookBridge.js',
  'electron/preload/bridge/postingBridge.js',
  'electron/preload/bridge/importBridge.js',
  'electron/preload/bridge/exportBridge.js',
  'electron/preload/bridge/syncBridge.js',
  'electron/preload/bridge/auditBridge.js',
  'electron/preload/bridge/notificationBridge.js',
  'electron/preload/bridge/appStateBridge.js',
  'electron/preload/validators/payloadValidator.js',
  'electron/preload/validators/channelGuard.js',

  // Electron shared
  'electron/shared/constants/ipcChannels.js',
  'electron/shared/constants/roles.js',
  'electron/shared/constants/gradeStatus.js',
  'electron/shared/constants/syncStatus.js',
  'electron/shared/utils/logger.js',
  'electron/shared/utils/errorNormalizer.js',
  'electron/shared/utils/timestamp.js',

  // Renderer entry
  'src/main.jsx',
  'src/App.jsx',
  'src/App.module.css',

  // Assets
  'src/assets/icons/.gitkeep',
  'src/assets/images/.gitkeep',
  'src/assets/animation/sync-success.json',
  'src/assets/animation/draft-save.json',
  'src/assets/animation/post-success.json',
  'src/assets/animation/no-data.json',

  // Config
  'src/config/env.js',
  'src/config/supabase.js',
  'src/config/navigation.js',
  'src/config/breakpoints.js',
  'src/config/responsiveRules.js',
  'src/config/gradingRules.js',
  'src/config/postingRules.js',
  'src/config/exportPresets.js',

  // Context
  'src/context/AuthContext.jsx',
  'src/context/ToastContext.jsx',
  'src/context/OfflineQueueContext.jsx',
  'src/context/RealtimeContext.jsx',

  // UI components
  'src/components/ui/Button.jsx',
  'src/components/ui/Button.module.css',
  'src/components/ui/Card.jsx',
  'src/components/ui/Card.module.css',
  'src/components/ui/Input.jsx',
  'src/components/ui/Input.module.css',
  'src/components/ui/Select.jsx',
  'src/components/ui/Select.module.css',
  'src/components/ui/Modal.jsx',
  'src/components/ui/Modal.module.css',
  'src/components/ui/Badge.jsx',
  'src/components/ui/Badge.module.css',
  'src/components/ui/Toast.jsx',
  'src/components/ui/Toast.module.css',

  // Layout components
  'src/components/layout/DesktopHeader.jsx',
  'src/components/layout/DesktopHeader.module.css',
  'src/components/layout/TeacherSidebar.jsx',
  'src/components/layout/TeacherSidebar.module.css',
  'src/components/layout/SidebarNavGroup.jsx',
  'src/components/layout/SidebarNavGroup.module.css',
  'src/components/layout/SidebarNavItem.jsx',
  'src/components/layout/SidebarNavItem.module.css',
  'src/components/layout/ResponsiveShell.jsx',
  'src/components/layout/ResponsiveShell.module.css',
  'src/components/layout/ResponsiveSidebarDrawer.jsx',
  'src/components/layout/ResponsiveSidebarDrawer.module.css',

  // Feedback components
  'src/components/feedback/InlineAlert.jsx',
  'src/components/feedback/InlineAlert.module.css',
  'src/components/feedback/OfflineBanner.jsx',
  'src/components/feedback/OfflineBanner.module.css',
  'src/components/feedback/SaveStatusChip.jsx',
  'src/components/feedback/SaveStatusChip.module.css',

  // Animation components
  'src/components/animation/FadeInPanel.jsx',
  'src/components/animation/FadeInPanel.module.css',
  'src/components/animation/StaggeredRows.jsx',
  'src/components/animation/StaggeredRows.module.css',
  'src/components/animation/PulseHighlight.jsx',
  'src/components/animation/PulseHighlight.module.css',

  // Hooks
  'src/hooks/useAuthSession.js',
  'src/hooks/useClassContext.js',
  'src/hooks/useOfflineSync.js',
  'src/hooks/useRealtimeDrafts.js',
  'src/hooks/useGradeValidation.js',
  'src/hooks/useFormulaTrace.js',
  'src/hooks/useExportPreview.js',
  'src/hooks/useBreakpoint.js',
  'src/hooks/useViewport.js',
  'src/hooks/useResponsiveTable.js',
  'src/hooks/useToast.js',

  // Animation layer
  'src/animation/motionTokens.js',
  'src/animation/easing.js',
  'src/animation/transitions.js',
  'src/animation/useReducedMotion.js',
  'src/animation/useShimmerPulse.js',
  'src/animation/useStaggerIn.js',

  // Navigation
  'src/navigation/TeacherDesktopNavigator.jsx',
  'src/navigation/TeacherDesktopNavigator.module.css',
  'src/navigation/TeacherRouteConfig.js',
  'src/navigation/routeKeys.js',

  // Services - core
  'src/services/core/apiClient.js',
  'src/services/core/realtimeService.js',
  'src/services/core/offlineQueueService.js',
  'src/services/core/syncService.js',
  'src/services/core/connectivityService.js',
  'src/services/core/localCacheService.js',
  'src/services/core/auditLogService.js',
  'src/services/core/storageService.js',
  'src/services/core/uploadService.js',

  // Services - grading
  'src/services/grading/formulaEngineService.js',
  'src/services/grading/equivalentLookupService.js',
  'src/services/grading/attendanceRuleService.js',
  'src/services/grading/drpFaRuleService.js',
  'src/services/grading/rankingService.js',

  // Services - exports
  'src/services/exports/pdfExportService.js',
  'src/services/exports/xlsxExportService.js',
  'src/services/exports/printService.js',

  // State stores
  'src/state/classStore.js',
  'src/state/attendanceStore.js',
  'src/state/gradebookStore.js',
  'src/state/postingStore.js',
  'src/state/syncStore.js',
  'src/state/notificationStore.js',

  // Feature: Dashboard
  'src/features/Dashboard/components/DeadlineReminderCard.jsx',
  'src/features/Dashboard/components/DeadlineReminderCard.module.css',
  'src/features/Dashboard/components/DraftCountCard.jsx',
  'src/features/Dashboard/components/DraftCountCard.module.css',
  'src/features/Dashboard/components/TodayClassesCard.jsx',
  'src/features/Dashboard/components/TodayClassesCard.module.css',
  'src/features/Dashboard/services/dashboardService.js',
  'src/features/Dashboard/DashboardPage.jsx',
  'src/features/Dashboard/DashboardPage.module.css',

  // Feature: MyClasses
  'src/features/MyClasses/components/ClassCard.jsx',
  'src/features/MyClasses/components/ClassCard.module.css',
  'src/features/MyClasses/components/ClassFilterBar.jsx',
  'src/features/MyClasses/components/ClassFilterBar.module.css',
  'src/features/MyClasses/services/myClassesService.js',
  'src/features/MyClasses/MyClassesPage.jsx',
  'src/features/MyClasses/MyClassesPage.module.css',

  // Feature: ClassRoster
  'src/features/ClassRoster/components/EnrollmentChangeLog.jsx',
  'src/features/ClassRoster/components/EnrollmentChangeLog.module.css',
  'src/features/ClassRoster/components/RosterTable.jsx',
  'src/features/ClassRoster/components/RosterTable.module.css',
  'src/features/ClassRoster/services/classRosterService.js',
  'src/features/ClassRoster/ClassRosterPage.jsx',
  'src/features/ClassRoster/ClassRosterPage.module.css',

  // Feature: ClasslistImport
  'src/features/ClasslistImport/components/ImportDropzone.jsx',
  'src/features/ClasslistImport/components/ImportDropzone.module.css',
  'src/features/ClasslistImport/components/ImportPreviewTable.jsx',
  'src/features/ClasslistImport/components/ImportPreviewTable.module.css',
  'src/features/ClasslistImport/components/ImportHistoryTable.jsx',
  'src/features/ClasslistImport/components/ImportHistoryTable.module.css',
  'src/features/ClasslistImport/services/classlistImportService.js',
  'src/features/ClasslistImport/ClasslistImportPage.jsx',
  'src/features/ClasslistImport/ClasslistImportPage.module.css',

  // Feature: Attendance
  'src/features/Attendance/components/AttendanceEncoderGrid.jsx',
  'src/features/Attendance/components/AttendanceEncoderGrid.module.css',
  'src/features/Attendance/components/AttendanceSummaryPanel.jsx',
  'src/features/Attendance/components/AttendanceSummaryPanel.module.css',
  'src/features/Attendance/services/attendanceService.js',
  'src/features/Attendance/AttendancePage.jsx',
  'src/features/Attendance/AttendancePage.module.css',

  // Feature: Gradebook - GradingSettings
  'src/features/Gradebook/GradingSettings/components/ClassTypeSelector.jsx',
  'src/features/Gradebook/GradingSettings/components/ClassTypeSelector.module.css',
  'src/features/Gradebook/GradingSettings/components/MetadataForm.jsx',
  'src/features/Gradebook/GradingSettings/components/MetadataForm.module.css',
  'src/features/Gradebook/GradingSettings/components/WeightProfileEditor.jsx',
  'src/features/Gradebook/GradingSettings/components/WeightProfileEditor.module.css',
  'src/features/Gradebook/GradingSettings/services/gradingSettingsService.js',
  'src/features/Gradebook/GradingSettings/GradingSettingsPage.jsx',
  'src/features/Gradebook/GradingSettings/GradingSettingsPage.module.css',

  // Feature: Gradebook - ComponentScores
  'src/features/Gradebook/ComponentScores/components/ActivityScoresTable.jsx',
  'src/features/Gradebook/ComponentScores/components/ActivityScoresTable.module.css',
  'src/features/Gradebook/ComponentScores/components/ExamScoresPanel.jsx',
  'src/features/Gradebook/ComponentScores/components/ExamScoresPanel.module.css',
  'src/features/Gradebook/ComponentScores/components/QuizScoresTable.jsx',
  'src/features/Gradebook/ComponentScores/components/QuizScoresTable.module.css',
  'src/features/Gradebook/ComponentScores/services/componentScoresService.js',
  'src/features/Gradebook/ComponentScores/ComponentScoresPage.jsx',
  'src/features/Gradebook/ComponentScores/ComponentScoresPage.module.css',

  // Feature: Gradebook - MidtermComputation
  'src/features/Gradebook/MidtermComputation/components/MidtermBreakdownPanel.jsx',
  'src/features/Gradebook/MidtermComputation/components/MidtermBreakdownPanel.module.css',
  'src/features/Gradebook/MidtermComputation/services/midtermComputationService.js',
  'src/features/Gradebook/MidtermComputation/MidtermComputationPage.jsx',
  'src/features/Gradebook/MidtermComputation/MidtermComputationPage.module.css',

  // Feature: Gradebook - FinalTermComputation
  'src/features/Gradebook/FinalTermComputation/components/FinalTermBreakdownPanel.jsx',
  'src/features/Gradebook/FinalTermComputation/components/FinalTermBreakdownPanel.module.css',
  'src/features/Gradebook/FinalTermComputation/services/finalTermComputationService.js',
  'src/features/Gradebook/FinalTermComputation/FinalTermComputationPage.jsx',
  'src/features/Gradebook/FinalTermComputation/FinalTermComputationPage.module.css',

  // Feature: Gradebook - FinalGradeView
  'src/features/Gradebook/FinalGradeView/components/FinalGradeTable.jsx',
  'src/features/Gradebook/FinalGradeView/components/FinalGradeTable.module.css',
  'src/features/Gradebook/FinalGradeView/components/RemarksLegend.jsx',
  'src/features/Gradebook/FinalGradeView/components/RemarksLegend.module.css',
  'src/features/Gradebook/FinalGradeView/services/finalGradeViewService.js',
  'src/features/Gradebook/FinalGradeView/FinalGradeViewPage.jsx',
  'src/features/Gradebook/FinalGradeView/FinalGradeViewPage.module.css',

  // Feature: Gradebook - FormulaTrace
  'src/features/Gradebook/FormulaTrace/components/FormulaTraceTable.jsx',
  'src/features/Gradebook/FormulaTrace/components/FormulaTraceTable.module.css',
  'src/features/Gradebook/FormulaTrace/services/formulaTraceService.js',
  'src/features/Gradebook/FormulaTrace/FormulaTracePage.jsx',
  'src/features/Gradebook/FormulaTrace/FormulaTracePage.module.css',

  // Feature: GradePosting
  'src/features/GradePosting/components/DraftRecordsTable.jsx',
  'src/features/GradePosting/components/DraftRecordsTable.module.css',
  'src/features/GradePosting/components/PostConfirmDialog.jsx',
  'src/features/GradePosting/components/PostConfirmDialog.module.css',
  'src/features/GradePosting/components/PostedRecordsTable.jsx',
  'src/features/GradePosting/components/PostedRecordsTable.module.css',
  'src/features/GradePosting/components/ReopenRequestsTable.jsx',
  'src/features/GradePosting/components/ReopenRequestsTable.module.css',
  'src/features/GradePosting/services/gradePostingService.js',
  'src/features/GradePosting/services/reopenRequestService.js',
  'src/features/GradePosting/GradePostingPage.jsx',
  'src/features/GradePosting/GradePostingPage.module.css',

  // Feature: SubmissionCenter
  'src/features/SubmissionCenter/components/EndTermSubmissionPanel.jsx',
  'src/features/SubmissionCenter/components/EndTermSubmissionPanel.module.css',
  'src/features/SubmissionCenter/components/SubmissionHistoryTable.jsx',
  'src/features/SubmissionCenter/components/SubmissionHistoryTable.module.css',
  'src/features/SubmissionCenter/services/submissionCenterService.js',
  'src/features/SubmissionCenter/SubmissionCenterPage.jsx',
  'src/features/SubmissionCenter/SubmissionCenterPage.module.css',

  // Feature: Notifications
  'src/features/Notifications/components/NotificationFilters.jsx',
  'src/features/Notifications/components/NotificationFilters.module.css',
  'src/features/Notifications/components/NotificationList.jsx',
  'src/features/Notifications/components/NotificationList.module.css',
  'src/features/Notifications/services/teacherNotificationService.js',
  'src/features/Notifications/NotificationsPage.jsx',
  'src/features/Notifications/NotificationsPage.module.css',

  // Feature: ReportsExports - ClassGradeSheetExport
  'src/features/ReportsExports/ClassGradeSheetExport/components/GradeSheetExportOptions.jsx',
  'src/features/ReportsExports/ClassGradeSheetExport/components/GradeSheetExportOptions.module.css',
  'src/features/ReportsExports/ClassGradeSheetExport/services/classGradeSheetExportService.js',
  'src/features/ReportsExports/ClassGradeSheetExport/ClassGradeSheetExportPage.jsx',
  'src/features/ReportsExports/ClassGradeSheetExport/ClassGradeSheetExportPage.module.css',

  // Feature: ReportsExports - AttendanceReportExport
  'src/features/ReportsExports/AttendanceReportExport/components/AttendanceExportOptions.jsx',
  'src/features/ReportsExports/AttendanceReportExport/components/AttendanceExportOptions.module.css',
  'src/features/ReportsExports/AttendanceReportExport/services/attendanceReportExportService.js',
  'src/features/ReportsExports/AttendanceReportExport/AttendanceReportExportPage.jsx',
  'src/features/ReportsExports/AttendanceReportExport/AttendanceReportExportPage.module.css',

  // Feature: ReportsExports - SubmissionSummaryExport
  'src/features/ReportsExports/SubmissionSummaryExport/components/SubmissionSummaryExportOptions.jsx',
  'src/features/ReportsExports/SubmissionSummaryExport/components/SubmissionSummaryExportOptions.module.css',
  'src/features/ReportsExports/SubmissionSummaryExport/services/submissionSummaryExportService.js',
  'src/features/ReportsExports/SubmissionSummaryExport/SubmissionSummaryExportPage.jsx',
  'src/features/ReportsExports/SubmissionSummaryExport/SubmissionSummaryExportPage.module.css',

  // Feature: Profile
  'src/features/Profile/components/ChangePasswordForm.jsx',
  'src/features/Profile/components/ChangePasswordForm.module.css',
  'src/features/Profile/components/ProfileInfoForm.jsx',
  'src/features/Profile/components/ProfileInfoForm.module.css',
  'src/features/Profile/components/SecuritySettingsPanel.jsx',
  'src/features/Profile/components/SecuritySettingsPanel.module.css',
  'src/features/Profile/services/teacherProfileService.js',
  'src/features/Profile/ProfilePage.jsx',
  'src/features/Profile/ProfilePage.module.css',

  // AuthSession (top-level under src, not features)
  'src/AuthSession/components/LogoutConfirmDialog.jsx',
  'src/AuthSession/components/LogoutConfirmDialog.module.css',
  'src/AuthSession/services/authSessionService.js',
  'src/AuthSession/LogoutPage.jsx',
  'src/AuthSession/LogoutPage.module.css',

  // Styles
  'src/styles/colors.css',
  'src/styles/breakpoints.css',
  'src/styles/responsive.css',
  'src/styles/spacing.css',
  'src/styles/typography.css',
  'src/styles/shadows.css',
  'src/styles/animations.css',
  'src/styles/zIndex.css',

  // Utils
  'src/utils/constants.js',
  'src/utils/formatters.js',
  'src/utils/gradeMath.js',
  'src/utils/attendanceMath.js',
  'src/utils/exportUtils.js',
  'src/utils/validators.js',
  'src/utils/workbookMapping.js',

  // Tests (empty dirs via .gitkeep)
  'src/tests/unit/.gitkeep',
  'src/tests/integration/.gitkeep',
  'src/tests/e2e/.gitkeep',

  // Docs
  'docs/Architecture.md',
  'docs/Offline-Sync-Policy.md',
  'docs/Grade-Formula-Mapping.md',
  'docs/Release-Checklist.md',
]

let created = 0
let skipped = 0

for (const rel of files) {
  const abs = path.join(root, rel)
  const dir = path.dirname(abs)

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }

  if (!fs.existsSync(abs)) {
    fs.writeFileSync(abs, '')
    created++
  } else {
    skipped++
  }
}

console.log(`Done. Created: ${created}  Skipped (already exists): ${skipped}`)
console.log(`Total files in manifest: ${files.length}`)
