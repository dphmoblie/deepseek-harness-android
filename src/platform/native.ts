import { takeAutomationDisclaimerVersion } from '../accessibilityDisclaimer'
import { validatePluginCatalog, validatePluginRequest } from './plugins'
import { harnessVersionRequest, validateHarnessProgress, validateHarnessReleases, validateHarnessVersions, type HarnessProgress, type HarnessVersionOperation } from './harnessVersions'
import { validateInstalledApplications, validateInstalledApplicationsPermission } from './installedApplications'
import {
  assertWorkflowDraftRequest, validateWorkflowDraft, type WorkflowDraftRequest,
  templateName, workflowSessionId, validateWorkflowPreview,
  assertAppQueue,
  assertCropOptions,
  assertPackageName,
  assertPatchAction,
  assertWorkflowRevision,
  optionalWorkflowFlag, workflowCanvasSize,
  validateAppQueue,
  validateCanvasStep,
  validateStaticFrame,
  validateTemplateResult,
  validateWorkflowRevisions,
  validateWorkflowStep,
  type AutomationAppQueueConfig,
  type CropVirtualScreenTemplateOptions,
  type WorkflowCanvasSize,
  type WorkflowStep,
  assertAutomationWorkflowInput,
  assertRunAutomationWorkflowOptions,
  assertStartVirtualScreenRecordingOptions,
  assertStopVirtualScreenRecordingOptions,
  assertWorkflowId,
  assertWorkflowWriteMode,
  validateAccessibilityAutomationPackages,
  validateAutomationWorkflowDeleteResult,
  validateAutomationWorkflowDetail,
  validateAutomationWorkflowList,
  validateAutomationWorkflowRunState,
  validateAutomationWorkflowSaveResult,
  validateVirtualScreenRecordingState,
  validateVirtualScreenRecordingStopResult,
  type AutomationWorkflow,
  type AutomationWorkflowWriteMode,
  type RunAutomationWorkflowOptions,
  type StartVirtualScreenRecordingOptions,
  type StopVirtualScreenRecordingOptions,
} from './workflows'
import type {
  MaaFallbackPolicy,
  MaaLaunchResult,
  MaaPackageDetail,
  MaaPackageState,
  MaaPackageSummary,
  MaaRunState,
  MaaSurfaceHost,
  MultiAppBatchItemInput,
  MultiAppPreflightReport,
  VirtualScreenConflict,
} from './maa'
import {
  assertMaaFailureIndex,
  assertMaaRunId,
  maaRunHistoryLimit,
  maaRunHistoryPackageId,
  validateMaaFailureFrame,
  validateMaaRunHistory,
  validateMaaRunHistoryList,
} from './maa'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import { validateSyncedTheme } from '../adaptiveAccent'
import { validateBackgroundRef, validateBackgroundState } from '../backgroundRef'
import { createBrowserBridge } from './browser'
import { clearClientIncidents, registerClientDiagnosticSink, reportClientIncident } from '../clientDiagnostics'
import { isLanguage, type Language } from '../i18n'
import { validateSelfCheckOperation, type SelfCheckOperation } from '../runtimeSelfCheck'
import type {
  AppOrientationMode,
  AppThemeMode,
  PluginRequest,
  PluginCatalog,
  DeviceCommand,
  DeviceCommandResult,
  ClientDiagnosticInput,
  DiagnosticLogExport,
  DiagnosticLogState,
  HighRiskPermissionsUpdate,
  KeepAliveState,
  MailboxRoot,
  NotificationPermissionResult,
  RuntimeBridge,
  AppUpdateCandidate,
  AppUpdateProgress,
  RuntimeProgress,
  RuntimeSettings,
  RuntimeSettingsSaveResult,
  RuntimeSettingsUpdate,
  RuntimeSource,
  RuntimeState,
  SettingsHarnessRestart,
  ShizukuState,
  TerminalChunk,
  TerminalExit,
  TerminalKind,
  VirtualScreenSettingsUpdate,
  VirtualScreenStartRequest,
} from './types'
import {
  ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES,
  type AccessibilityAutomationAction,
  type AccessibilityAutomationRuleInput,
  type AccessibilityAutomationRuleWriteMode,
  type AutomationMatchRequest,
} from './types'
import {
  assertAppOrientationMode,
  validateAppOrientation,
  validateNavigationBarHidden,
  assertBase64Input,
  assertDiagnosticRetentionDays,
  assertMailboxSubdirectory,
  assertRuntimeVersionDeleteTarget,
  assertRuntimeVersionSwitchTarget,
  assertRuntimeVersionPinTarget,
  assertSessionId,
  assertManagedPath,
  isCatalogSessionId,
  validateManagedDirectory,
  validateManagedTextFile,
  validateMailboxSessionFiles,
  assertStorageDirPath,
  assertStorageGuestPath,
  assertTerminalKind,
  assertTerminalSize,
  assertVirtualScreenSettingsUpdate,
  assertVirtualScreenStartRequest,
  validateAllFilesAccessResult,
  validateAppUpdateInstallPermission,
  validateAppUpdateState,
  assertAccessibilityAutomationAction,
  assertAccessibilityAutomationAppConfigInput,
  assertAccessibilityAutomationRuleInput,
  assertAutomationMatchRequest,
  assertAccessibilityPackageName,
  assertAccessibilityRuleId,
  assertAccessibilityRuleWriteMode,
  assertBooleanFlag,
  validateAccessibilityAutomationAppConfigDetail,
  validateAccessibilityAutomationRuleDetail,
  validateAccessibilityAutomationRules,
  validateAccessibilityAutomationRuns,
  validateAccessibilityAutomationState,
  validateAutomationMatchResult,
  validateAccessibilityPasswordInput,
  validateDeviceShellAccess,
  validateDeviceCommand,
  validateDeviceCommandParam,
  validateDeviceCommandResult,
  validateDiagnosticLogExport,
  validateDiagnosticLogState,
  validateDiagnosticLogText,
  validateExternalBrowserState,
  validateHarnessLog,
  validateKeepAliveState,
  validateMailboxExportResult,
  validateMailboxImportResult,
  validateMailboxDirectoryState,
  validateMailboxState,
  validateMediaPermissionResult,
  validateModelCatalogResult,
  validateModelConnectivityResult,
  validateNotificationPermissionResult,
  assertOverlayBallAppearanceUpdate,
  validateOverlayBallState,
  validateSystemAssistantState,
  validateRuntimeProgress,
  validateAppUpdateProgress,
  validateRuntimeInstallResult,
  validateRuntimeReleaseList,
  validateRuntimeCleanupOutcome,
  validateRuntimeCleanupState,
  validateDeviceCapabilityReport,
  validateRootEngineStatus,
  validateDevicePowerActionResult,
  validateHighRiskPermissions,
  validateHighRiskPermissionsUpdate,
  validateAutomationTaskState,
  validatePluginCleanupRequest,
  validateRuntimeResidue,
  validateRuntimeResidueCleanup,
  validateRuntimeSessionListResult,
  validateRuntimeSessionDeleteResult,
  validateRuntimeSessionSnapshotRestoreResult,
  validateRuntimeSessionSnapshotState,
  validatePreserveState,
  validatePreserveRecoverResult,
  validatePreserveDiscardResult,
  validateRuntimeWorkspaceFileList,
  validateRuntimeWorkspaceFilePath,
  validateRuntimeSelfCheckReport,
  validateRuntimeState,
  validateRuntimeVersions,
  validateSettings,
  validateSettingsUpdate,
  validateShizukuState,
  validateStorageAccessState,
  validateStorageDirectoryState,
  validateStorageDirsState,
  validateStoredSettings,
  validateRuntimeSource,
  validateTerminalChunk,
  validateTerminalExit,
  validateTerminalSession,
  validateVirtualScreenSettings,
  validateVirtualScreenState,
} from './validation'

interface NativeRuntimePlugin {
  connectCompanion(options: { url: string; registrationToken: string; name: string }): Promise<unknown>
  getCompanionStatus(): Promise<unknown>
  disconnectCompanion(): Promise<unknown>
  setCompanionHarnessWorkspace(options: { enabled: boolean }): Promise<unknown>
  setCompanionHarnessWorkspaceWrite(options: { enabled: boolean }): Promise<unknown>
  shareCompanionInboxFile(options: { relativePath: string }): Promise<void>
  companionRequest(options: { method: 'GET' | 'POST'; path: string; body?: object }): Promise<unknown>
  getCompanionGatewayStatus(): Promise<unknown>
  pairCompanionGateway(options: { invitation: string }): Promise<unknown>
  scanCompanionGateway(): Promise<unknown>
  revokeCompanionGateway(options: { deviceId: string }): Promise<unknown>
  setCompanionGatewayMode(options: { mode: 'lan' | 'relay'; relayUrl?: string }): Promise<unknown>
  setCompanionGatewayKeepAlive(options: { enabled: boolean }): Promise<unknown>
  getAppOrientation(): Promise<unknown>
  setAppOrientation(options: { mode: AppOrientationMode }): Promise<unknown>
  getNavigationBarHidden(): Promise<unknown>
  setNavigationBarHidden(options: { hidden: boolean }): Promise<unknown>
  listHarnessReleases(): Promise<unknown>
  manageHarnessVersions(options: { operation: HarnessVersionOperation; version?: string }): Promise<unknown>
  managePlugins(options: PluginRequest): Promise<PluginCatalog>
  setAppLanguage(options: { language: Language }): Promise<void>
  /** 读回原生保存的应用语言；`configured` 区分「选过」与「回落值」。 */
  getAppLanguage(): Promise<{ language: string, configured: boolean, nativeTermsVersion?: number }>
  /** 退出应用（结束并移除当前任务），用于首次免责条款不同意退出。 */
  exitApp(): Promise<void>
  /** 同步主题模式给原生，由原生把它落到状态栏（登记册 5.4）。 */
  setAppTheme(options: { mode: AppThemeMode }): Promise<void>
  /** 同步主题给 DSH 页面；原生侧只接受固定字段。 */
  applyHarnessTheme(options: { theme: unknown }): Promise<void>
  clearHarnessTheme(): Promise<void>
  pickHarnessBackground(): Promise<{ uri: string, mime: string, kind: string }>
  clearHarnessBackground(): Promise<void>
  /** 落盘「连背景一起同步」开关；只接受布尔。 */
  setHarnessSyncBackground(options: { enabled: boolean }): Promise<unknown>
  /** 读回同步状态：开关、上次同步时间、已选背景（没有时是 null）。 */
  harnessThemeState(): Promise<unknown>
  getState(): Promise<RuntimeState>
  getSettings(): Promise<RuntimeSettings>
  saveSettings(settings: RuntimeSettingsUpdate): Promise<RuntimeSettingsSaveResult>
  install(source?: RuntimeSource): Promise<unknown>
  repairRuntime(): Promise<unknown>
  /** 会话工作区的会话元数据；返回值在 TS 侧走校验（`unknown` → validate）。 */
  sessionList(): Promise<unknown>
  /** 删除一条已归档会话；返回 `{deleted:true}` 或 `{deleted:false, reason}`。 */
  deleteSession(options: { sessionId: string }): Promise<unknown>
  getRuntimeSessionSnapshotState(): Promise<unknown>
  createRuntimeSessionSnapshot(): Promise<unknown>
  restoreRuntimeSessionSnapshot(options: { id: string }): Promise<unknown>
  deleteRuntimeSessionSnapshot(options: { id: string }): Promise<unknown>
  getPreserveState(): Promise<unknown>
  recoverPreserveItems(options: { id: string }): Promise<unknown>
  discardPreserveItems(options: { id: string }): Promise<unknown>
  startHarness(): Promise<RuntimeState>
  openHarness(options?: { sessionId?: string }): Promise<void>
  openHarnessExternal(): Promise<void>
  getExternalBrowsers(): Promise<unknown>
  setExternalBrowser(options: { packageName: string | null }): Promise<void>
  testModelConnectivity(options: { providerId: string; baseUrl?: string; apiKey?: string; api?: string }): Promise<unknown>
  listModelCatalog(options: { providerId: string; baseUrl?: string; apiKey?: string; api?: string }): Promise<unknown>
  stopRuntime(): Promise<RuntimeState>
  reset(options: { confirmation: string }): Promise<unknown>
  createTerminal(options: { kind: TerminalKind; columns: number; rows: number }): Promise<{ sessionId: string }>
  writeTerminal(options: { sessionId: string; dataBase64: string }): Promise<void>
  resizeTerminal(options: { sessionId: string; columns: number; rows: number }): Promise<void>
  closeTerminal(options: { sessionId: string }): Promise<void>
  execDeviceCommand(options: { sessionId: string; command: DeviceCommand; param?: string }): Promise<DeviceCommandResult>
  getShizukuState(): Promise<ShizukuState>
  requestShizukuPermission(): Promise<ShizukuState>
  connectShizuku(): Promise<ShizukuState>
  openShizuku(): Promise<void>
  openVirtualScreen(): Promise<void>
  /** 副屏设置：读全量、写局部；写请求只带这次要改的字段。 */
  getVirtualScreenSettings(): Promise<unknown>
  setVirtualScreenSettings(options: VirtualScreenSettingsUpdate): Promise<void>
  /** 目标应用副屏的启动/停止；启动参数里的目标必须是包名或完整组件名。 */
  startVirtualScreen(options: VirtualScreenStartRequest): Promise<void>
  stopVirtualScreen(): Promise<void>
  /** 副屏运行期读数；读不到时原生侧应抛错，本层不做兜底。 */
  getVirtualScreenState(): Promise<unknown>
  getAccessibilityAutomationState(): Promise<unknown>
  listInstalledApplications(options: { query: string; offset: number }): Promise<unknown>
  /** 国产 ROM 的「读取应用列表」权限：只查状态 / 发起申请，返回 { supported, granted }。 */
  getInstalledApplicationsPermission(): Promise<unknown>
  requestInstalledApplicationsPermission(): Promise<unknown>
  getDeviceShellAccess(): Promise<unknown>
  setDeviceShellAccess(options: { enabled: boolean }): Promise<unknown>
  /** 保存白名单；`password` 只在用户已设置验证密码时出现，原生侧负责比对。 */
  setAccessibilityAutomationPackages(options: { packages: string[]; password?: string; whitelistEnabled?: boolean }): Promise<unknown>
  /** 设置/修改验证密码；首次设置时 `currentPassword` 不出现。 */
  setAccessibilityPassword(options: { password: string; currentPassword?: string }): Promise<unknown>
  /** 清除验证密码（白名单保留）；必须带当前密码。 */
  clearAccessibilityPassword(options: { currentPassword: string }): Promise<unknown>
  /** 用系统生物识别 / 锁屏密码重置验证密码；只清密码、保留白名单。 */
  resetAccessibilityPasswordWithBiometric(): Promise<unknown>
  /** 改自动化总开关；只接受四个受控动作名，未知取值原生侧拒收。 */
  setAccessibilityAutomationRuntime(options: { action: AccessibilityAutomationAction; disclaimerVersion?: number }): Promise<unknown>
  /** 读自动化运行记录与拦截原因；仅在本次无障碍服务会话内有效。 */
  getAccessibilityAutomationRuns(options: { packageName?: string }): Promise<unknown>
  /** 读自动化可用包名汇总（白名单 + 已存规则 + 已存工作流 + 当前副屏应用）。 */
  listAccessibilityAutomationPackages(): Promise<unknown>
  /** 列出自动化工作流摘要。 */
  listAutomationWorkflows(options?: { packageName?: string }): Promise<unknown>
  /** 读单条工作流全文。 */
  getAutomationWorkflow(options: { workflowId: string }): Promise<unknown>
  /** 新建或更新工作流。 */
  saveAutomationWorkflow(options: { mode: AutomationWorkflowWriteMode; workflow: AutomationWorkflow }): Promise<unknown>
  /** 删除工作流。 */
  deleteAutomationWorkflow(options: { workflowId: string }): Promise<unknown>
  listAutomationWorkflowRevisions(options: { workflowId: string }): Promise<unknown>
  rollbackAutomationWorkflowRevision(options: { workflowId: string; targetRevision: string }): Promise<unknown>
  resolveAutomationWorkflowPatch(options: { workflowId: string; patchId: string; action: 'merge' | 'discard' }): Promise<unknown>
  revertAutomationWorkflowPatch(options: { workflowId: string; revision: string }): Promise<unknown>
  getAutomationAppQueue(options: { packageName: string }): Promise<unknown>
  saveAutomationAppQueue(options: { config: AutomationAppQueueConfig }): Promise<unknown>
  runAutomationAppQueue(options: { packageName: string; showOverlay?: boolean; recoverySessionId?: string }): Promise<unknown>
  skipAutomationQueueCurrent(): Promise<unknown>
  previewWorkflowTemplate(options: { workflowId: string; templateName: string }): Promise<unknown>
  automationWorkflowDraft(options: WorkflowDraftRequest): Promise<unknown>
  captureVirtualScreenStaticFrame(options: WorkflowCanvasSize & { packageName: string; startIfNeeded?: boolean }): Promise<unknown>
  cropVirtualScreenTemplate(options: CropVirtualScreenTemplateOptions): Promise<unknown>
  stepVirtualScreenCanvasAction(options: WorkflowCanvasSize & { packageName: string; sessionId: string; step: WorkflowStep; captureNextFrame?: boolean }): Promise<unknown>
  /** 启动副屏录制。 */
  startVirtualScreenRecording(options?: StartVirtualScreenRecordingOptions): Promise<unknown>
  /** 停止副屏录制并可选保存为工作流。 */
  stopVirtualScreenRecording(options?: StopVirtualScreenRecordingOptions): Promise<unknown>
  /** 读取副屏录制实时状态。 */
  getVirtualScreenRecordingState(): Promise<unknown>
  /** 执行工作流。 */
  runAutomationWorkflow(options: RunAutomationWorkflowOptions): Promise<unknown>
  /** 暂停工作流执行。 */
  pauseAutomationWorkflow(): Promise<unknown>
  /** 继续工作流执行。 */
  resumeAutomationWorkflow(): Promise<unknown>
  /** 停止工作流执行。 */
  stopAutomationWorkflow(): Promise<unknown>
  /** 读取工作流执行实时状态。 */
  getAutomationWorkflowRunState(): Promise<unknown>
  listMaaPackages(): Promise<{ packages: MaaPackageSummary[] }>
  getMaaPackageDetail(options: { packageId: string; task?: string; state?: MaaPackageState }): Promise<MaaPackageDetail>
  saveMaaPackageState(options: { packageId: string; state?: MaaPackageState; reset?: boolean }): Promise<MaaPackageSummary>
  deleteMaaPackage(options: { packageId: string }): Promise<{ deleted: boolean }>
  importMaaPackageZip(options: { zipBase64: string }): Promise<MaaPackageSummary>
  importMaaPackageInbox(): Promise<MaaPackageSummary>
  runMaaTask(options: { packageId: string; task?: string; mode: 'single_task' | 'single_app'; showOverlay?: boolean; forceSwitch?: boolean; recoverySessionId?: string }): Promise<MaaLaunchResult>
  preflightMultiAppBatch(options: { items: MultiAppBatchItemInput[] }): Promise<MultiAppPreflightReport>
  runMultiAppBatch(options: { items: MultiAppBatchItemInput[]; policy?: MaaFallbackPolicy; showOverlay?: boolean; recoverySessionId?: string }): Promise<MaaLaunchResult>
  pauseMaaAutomation(): Promise<MaaRunState>
  resumeMaaAutomation(): Promise<MaaRunState>
  stopMaaAutomation(): Promise<MaaRunState>
  skipMaaAutomation(): Promise<MaaRunState>
  getMaaRunState(): Promise<MaaRunState>
  listMaaRunHistory(options: { packageId?: string; limit?: number }): Promise<unknown>
  getMaaRunHistory(options: { runId: string; limit?: number }): Promise<unknown>
  getMaaFailureFrame(options: { runId: string; index: number }): Promise<unknown>
  setVirtualScreenSurfaceHost(options: { host: MaaSurfaceHost }): Promise<{ host: MaaSurfaceHost; pauseInlinePreview: boolean; overlayVisible: boolean }>
  checkVirtualScreenConflict(options: { packageName: string }): Promise<{ conflict: VirtualScreenConflict | null }>
  /** 读某个包已保存的自动化规则（只读，不打开任何东西）；包名必填。 */
  getAccessibilityAutomationRules(options: { packageName: string }): Promise<unknown>
  /** 读一条规则的全文（选择器与动作参数），给编辑表单预填；只读，白名单外的包也读得出。 */
  getAccessibilityAutomationRule(options: { packageName: string; ruleId: string }): Promise<unknown>
  /** 只评估手填样本，不能传入执行开关。 */
  testAccessibilityAutomationRule(options: AutomationMatchRequest): Promise<unknown>
  /** 启用 / 停用一条规则；白名单外的包原生侧拒写。 */
  setAccessibilityAutomationRuleEnabled(options: {
    packageName: string
    ruleId: string
    enabled: boolean
  }): Promise<unknown>
  /** 新建或整条改写一条规则；`mode` 不隐式推断（撞 id / 找不到都必须报出来）。 */
  saveAccessibilityAutomationRule(options: {
    packageName: string
    mode: AccessibilityAutomationRuleWriteMode
    rule: AccessibilityAutomationRuleInput
  }): Promise<unknown>
  /** 删除一条规则；找不到就报错，不做静默成功。 */
  deleteAccessibilityAutomationRule(options: { packageName: string; ruleId: string }): Promise<unknown>
  /**
   * 读某个应用的自动化参数（按应用暂停开关 + 默认值）；只读，白名单外的包也读得出。
   *
   * 坏数据不抛错：原生把它按「已暂停」返回并带上 `corrupt`，由界面说明。
   */
  getAccessibilityAutomationAppConfig(options: { packageName: string }): Promise<unknown>
  /** 整条覆盖某个应用的自动化参数（四个字段全给，不合并）；白名单外的包原生侧拒写。 */
  setAccessibilityAutomationAppConfig(options: {
    packageName: string
    paused: boolean
    defaultMaxActions: number
    defaultActionCoolDownMs: number
    defaultMatchDelayMs: number
  }): Promise<unknown>
  openAccessibilitySettings(): Promise<void>
  getKeepAliveState(): Promise<KeepAliveState>
  requestNotificationPermission(): Promise<NotificationPermissionResult>
  openNotificationSettings(): Promise<void>
  openPromotedNotificationSettings(): Promise<void>
  openApplicationSettings(): Promise<void>
  getSystemAssistantState(): Promise<unknown>
  openSystemAssistantSettings(): Promise<void>
  overlayBallState(): Promise<unknown>
  setOverlayBallEnabled(options: { enabled: boolean }): Promise<unknown>
  setOverlayBallAppearance(options: { edgeStyle?: string; ballSize?: string; completionMode?: string }): Promise<unknown>
  openOverlaySettings(): Promise<void>
  mailboxState(): Promise<unknown>
  listManagedFiles(options: object): Promise<unknown>
  readManagedTextFile(options: object): Promise<unknown>
  writeManagedTextFile(options: object): Promise<void>
  replaceManagedFile(options: object): Promise<void>
  listMailboxSessionFiles(options: { sessionId: string }): Promise<unknown>
  mutateManagedFiles(options: object): Promise<void>
  uploadManagedFile(options: object): Promise<void>
  managedFileAction(options: object): Promise<void>
  mailboxDirectory(options: { root: MailboxRoot; subdirectory?: string }): Promise<unknown>
  createMailboxFolder(options: { root: MailboxRoot; subdirectory: string }): Promise<unknown>
  storageDirectory(options: { guestPath: string; subdirectory?: string }): Promise<unknown>
  createStorageFolder(options: { guestPath: string; subdirectory: string }): Promise<unknown>
  getStorageAccessState(): Promise<unknown>
  requestMediaPermission(): Promise<unknown>
  openAllFilesAccessSettings(): Promise<unknown>
  importMailbox(options?: { root?: MailboxRoot; guestPath?: string; sourceDirectory?: string; archiveName?: string }): Promise<unknown>
  exportMailbox(options: {
    subdirectory?: string
    destinationDirectory?: string
    root?: MailboxRoot
    guestPath?: string
  }): Promise<unknown>
  storageDirsState(): Promise<unknown>
  addStorageDirectory(): Promise<unknown>
  removeStorageDirectory(options: { path: string }): Promise<unknown>
  getHarnessLog(options: { maxBytes?: number }): Promise<unknown>
  runRuntimeSelfCheck(options: { operation: SelfCheckOperation }): Promise<unknown>
  runtimeVersions(): Promise<unknown>
  switchRuntimeVersion(options: { target: string }): Promise<unknown>
  deleteRuntimeVersion(options: { target: string }): Promise<unknown>
  setRuntimeVersionPinned(options: { target: string; pinned: boolean }): Promise<unknown>
  getRuntimeResidue(): Promise<unknown>
  cleanRuntimeResidue(): Promise<unknown>
  getRuntimeCleanupState(): Promise<unknown>
  getDeviceCapabilities(): Promise<unknown>
  /** 根通道状态：`refresh` 为真时让原生丢弃 60 秒探测器缓存重测。 */
  rootEngineState(options?: { refresh?: boolean }): Promise<unknown>
  setRootEngineEnabled(options: { enabled: boolean }): Promise<unknown>
  setRootEngineMode(options: { mode: string; guardProfile: string }): Promise<unknown>
  requestDevicePowerAction(options: { action: string }): Promise<unknown>
  getHighRiskPermissions(): Promise<unknown>
  setHighRiskPermissions(options: HighRiskPermissionsUpdate): Promise<unknown>
  getAutomationTaskState(): Promise<unknown>
  cancelAutomationTask(): Promise<unknown>
  clearRuntimeCache(): Promise<unknown>
  purgePluginData(options?: { packageName?: string }): Promise<unknown>
  /** 列出原生侧已知的运行时可用版本；结果由 TS 侧校验后再交给界面。 */
  listRuntimeReleases(): Promise<unknown>
  checkRuntimeUpdate(): Promise<unknown>
  downloadRuntimeRelease(options: { manifestUrl: string; manifestSha256: string }): Promise<unknown>
  getAppUpdateLocalState(): Promise<unknown>
  getAppUpdateState(options?: { forceRefresh: boolean }): Promise<unknown>
  setAppUpdateChannel(options: { channel: string }): Promise<unknown>
  downloadAppUpdate(options: AppUpdateCandidate): Promise<void>
  installAppUpdate(options: AppUpdateCandidate): Promise<void>
  openAppUpdateInstallSettings(): Promise<void>
  getAppUpdateInstallPermission(): Promise<unknown>
  getDiagnosticLogState(): Promise<DiagnosticLogState>
  readDiagnosticLog(options: { maxBytes?: number }): Promise<unknown>
  readIncidentLog(options: { maxBytes?: number }): Promise<unknown>
  recordClientDiagnostic(options: ClientDiagnosticInput): Promise<unknown>
  setDiagnosticLogSettings(options: { enabled: boolean; retentionDays: number; includeHarnessLog: boolean }): Promise<DiagnosticLogState>
  shareDiagnosticLog(): Promise<DiagnosticLogExport>
  shareRuntimeWorkspace(): Promise<void>
  listRuntimeWorkspaceFiles(): Promise<unknown>
  shareRuntimeWorkspaceFile(options: { path: string }): Promise<void>
  openRuntimeWorkspaceFile(options: { path: string }): Promise<void>
  deleteRuntimeWorkspaceFile(options: { path: string }): Promise<void>
  externalFileAction(options: {
    source: 'mailbox' | 'storage'
    root?: MailboxRoot
    guestPath?: string
    path: string
    action: 'share' | 'open'
  }): Promise<void>
  clearDiagnosticLog(): Promise<DiagnosticLogState>
  addListener(eventName: 'runtimeProgress', listener: (event: RuntimeProgress) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'settingsHarnessRestart', listener: (event: SettingsHarnessRestart) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'appUpdateProgress', listener: (event: AppUpdateProgress) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'terminalOutput', listener: (event: TerminalChunk) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'terminalExit', listener: (event: TerminalExit) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'harnessProgress', listener: (event: HarnessProgress) => void): Promise<PluginListenerHandle>
}

const MAX_TERMINAL_INPUT_BYTES = 256 * 1024
const NativeRuntime = registerPlugin<NativeRuntimePlugin>('MobileRuntime')

export const nativeCompanion = Capacitor.isNativePlatform() ? {
  connect: (url: string, registrationToken: string) => NativeRuntime.connectCompanion({ url, registrationToken, name: 'Android' }),
  status: () => NativeRuntime.getCompanionStatus(),
  disconnect: () => NativeRuntime.disconnectCompanion(),
  setHarnessWorkspace: (enabled: boolean) => NativeRuntime.setCompanionHarnessWorkspace({ enabled }),
  setHarnessWorkspaceWrite: (enabled: boolean) => NativeRuntime.setCompanionHarnessWorkspaceWrite({ enabled }),
  shareInboxFile: (relativePath: string) => NativeRuntime.shareCompanionInboxFile({ relativePath }),
  request: (method: 'GET' | 'POST', path: string, body?: object) => NativeRuntime.companionRequest({ method, path, body }),
  gatewayStatus: () => NativeRuntime.getCompanionGatewayStatus(),
  pairGateway: (invitation: string) => NativeRuntime.pairCompanionGateway({ invitation }),
  scanGateway: () => NativeRuntime.scanCompanionGateway(),
  revokeGateway: (deviceId: string) => NativeRuntime.revokeCompanionGateway({ deviceId }),
  setGatewayMode: (mode: 'lan' | 'relay', relayUrl?: string) => NativeRuntime.setCompanionGatewayMode({ mode, relayUrl }),
  setGatewayKeepAlive: (enabled: boolean) => NativeRuntime.setCompanionGatewayKeepAlive({ enabled }),
} : null

function validatedListener<T>(eventName: string, validator: (value: unknown) => T, listener: (event: T) => void): (event: T) => void {
  return event => {
    try {
      listener(validator(event))
    } catch (error) {
      // Native event callbacks are outside Promise chains; malformed payloads fail closed here
      // and leave a scrubbed diagnostic trace instead of vanishing silently.
      reportClientIncident({
        event: 'UI_ERROR',
        level: 'WARN',
        source: 'bridge',
        code: 'BRIDGE_EVENT_INVALID',
        component: 'native_event',
        action: eventName,
        detail: error instanceof Error ? error.message : 'malformed native event payload',
      })
    }
  }
}

const LONG_RUNNING_BRIDGE_METHODS = new Set([
  'install',
  'repairRuntime',
  'startHarness',
  'stopRuntime',
  'reset',
  'openHarness',
  'openHarnessExternal',
  'downloadAppUpdate',
  'installAppUpdate',
  'downloadRuntimeRelease',
  'runRuntimeSelfCheck',
  'importMailbox',
  'exportMailbox',
  'managePlugins',
  'manageHarnessVersions',
  'addStorageDirectory',
  'pickHarnessBackground',
  'uploadManagedFile',
  'replaceManagedFile',
  'requestShizukuPermission',
  'resetAccessibilityPasswordWithBiometric',
  'createRuntimeSessionSnapshot',
  'restoreRuntimeSessionSnapshot',
  'switchRuntimeVersion',
])

const BENIGN_CANCEL_CODES = new Set([
  'STORAGE_DIR_CANCELLED',
  'FILES_CANCELLED',
  'BIOMETRIC_CANCELLED',
  'INSTALL_CANCELLED',
])

function extractNativeErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,47}$/.test(code)) return code
  }
  return undefined
}

/**
 * 为原生桥接方法统一包裹观测层：
 * - 即使上层组件写了空 catch {}，失败的原生调用也会落盘 `BRIDGE_ERROR`；
 * - 保留同步抛出语义（例如参数断言失败），绝不把同步方法改写成 async；
 * - 跳过 `recordClientDiagnostic` 与 `add*Listener`，避免自递归。
 */
function instrumentNativeBridge(raw: RuntimeBridge): RuntimeBridge {
  const wrapped = { ...raw } as Record<string, unknown>
  for (const [name, candidate] of Object.entries(raw)) {
    if (typeof candidate !== 'function') continue
    if (name === 'recordClientDiagnostic' || name.startsWith('add')) continue
    const fn = candidate as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      const startedAt = Date.now()
      let result: unknown
      try {
        result = fn(...args)
      } catch (error) {
        reportClientIncident({
          event: 'UI_ERROR',
          level: 'WARN',
          source: 'bridge',
          code: 'BRIDGE_INPUT_INVALID',
          component: 'native_bridge',
          action: name,
          detail: error instanceof Error ? error.message : String(error),
        })
        throw error
      }
      if (result !== null && typeof result === 'object' && 'then' in result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).then(
          value => {
            const elapsedMs = Date.now() - startedAt
            if (elapsedMs >= 8000 && !LONG_RUNNING_BRIDGE_METHODS.has(name)) {
              reportClientIncident({
                event: 'UI_ERROR',
                level: 'WARN',
                source: 'bridge',
                code: 'BRIDGE_SLOW',
                component: 'native_bridge',
                action: name,
                elapsedMs,
                detail: `${name} took ${elapsedMs}ms`,
              })
            }
            return value
          },
          (error: unknown) => {
            const elapsedMs = Date.now() - startedAt
            const nativeCode = extractNativeErrorCode(error)
            if (nativeCode === undefined || !BENIGN_CANCEL_CODES.has(nativeCode)) {
              const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'native bridge call failed'
              reportClientIncident({
                event: 'UI_ERROR',
                level: 'ERROR',
                source: 'bridge',
                code: nativeCode ?? 'BRIDGE_ERROR',
                component: 'native_bridge',
                action: name,
                elapsedMs,
                detail: `${name}: ${message}`,
              })
            }
            throw error
          },
        )
      }
      return result
    }
  }
  return wrapped as unknown as RuntimeBridge
}

function createNativeBridge(): RuntimeBridge {
  if (typeof NativeRuntime.recordClientDiagnostic === 'function') {
    registerClientDiagnosticSink(input => NativeRuntime.recordClientDiagnostic(input).then(() => undefined))
  }
  return instrumentNativeBridge({
    getAppOrientation: () => NativeRuntime.getAppOrientation().then(validateAppOrientation),
    setAppOrientation: mode => NativeRuntime.setAppOrientation({ mode: assertAppOrientationMode(mode) }).then(validateAppOrientation),
    getNavigationBarHidden: () => NativeRuntime.getNavigationBarHidden().then(validateNavigationBarHidden),
    setNavigationBarHidden: hidden => NativeRuntime.setNavigationBarHidden({ hidden: assertBooleanFlag(hidden, '导航栏状态') }).then(validateNavigationBarHidden),
    listHarnessReleases: () => NativeRuntime.listHarnessReleases().then(validateHarnessReleases),
    manageHarnessVersions: (operation, version) => NativeRuntime.manageHarnessVersions(harnessVersionRequest(operation, version)).then(validateHarnessVersions),
    managePlugins: request => NativeRuntime.managePlugins(validatePluginRequest(request)).then(validatePluginCatalog),
    setAppLanguage: language => {
      if (!isLanguage(language)) return Promise.reject(new Error('不支持的应用语言'))
      return NativeRuntime.setAppLanguage({ language })
    },
    getAppLanguage: () => NativeRuntime.getAppLanguage().then(value => ({
      // 桥上的值一律当不可信输入：非法语言按「没选过」处理，让门禁照常询问。
      language: isLanguage(value.language) ? value.language : 'zh-CN',
      configured: value.configured === true,
      ...(value.configured === true && isLanguage(value.language) && Number.isSafeInteger(value.nativeTermsVersion)
        ? { nativeTermsVersion: value.nativeTermsVersion } : {}),
    })),
    exitApp: () => NativeRuntime.exitApp(),
    setAppTheme: mode => {
      // 与原生侧的校验保持同一组取值：非法值在过桥之前就拒绝，不让原生去猜。
      if (mode !== 'system' && mode !== 'light' && mode !== 'dark') {
        return Promise.reject(new Error('不支持的主题模式'))
      }
      return NativeRuntime.setAppTheme({ mode })
    },
    applyHarnessTheme: theme => {
      // 与原生侧同一套校验：非法配置在过桥之前就拒掉，原生不负责猜测。
      const checked = validateSyncedTheme(theme)
      return NativeRuntime.applyHarnessTheme({ theme: checked })
    },
    clearHarnessTheme: () => NativeRuntime.clearHarnessTheme(),
    pickHarnessBackground: async () => validateBackgroundRef(await NativeRuntime.pickHarnessBackground()),
    clearHarnessBackground: () => NativeRuntime.clearHarnessBackground(),
    setHarnessSyncBackground: enabled => typeof enabled === 'boolean'
      ? NativeRuntime.setHarnessSyncBackground({ enabled }).then(() => undefined)
      : Promise.reject(new Error('背景同步开关只能是布尔值')),
    harnessThemeState: async () => validateBackgroundState(await NativeRuntime.harnessThemeState()),
    getState: () => NativeRuntime.getState().then(validateRuntimeState),
    getSettings: () => NativeRuntime.getSettings().then(validateStoredSettings),
    saveSettings: settings => NativeRuntime.saveSettings(validateSettingsUpdate(settings)).then(result => ({
      ...validateSettings(result),
      ...(result.restartPending === true ? { restartPending: true } : {}),
      ...(result.restartErrorCode === undefined ? {} : {
        restartErrorCode: /^[A-Z][A-Z0-9_]{0,63}$/.test(result.restartErrorCode) ? result.restartErrorCode : 'INTERNAL_ERROR',
      }),
    })),
    install: source => NativeRuntime
      .install(source === undefined ? undefined : validateRuntimeSource(source))
      .then(validateRuntimeInstallResult),
    repairRuntime: () => NativeRuntime.repairRuntime().then(validateRuntimeInstallResult),
    startHarness: () => NativeRuntime.startHarness().then(validateRuntimeState),
    openHarness: (sessionId?: string) => NativeRuntime.openHarness(sessionId ? { sessionId } : undefined),
    openHarnessExternal: () => NativeRuntime.openHarnessExternal(),
    getExternalBrowsers: async () => validateExternalBrowserState(await NativeRuntime.getExternalBrowsers()),
    setExternalBrowser: packageName => {
      if (packageName !== null && (typeof packageName !== 'string' || packageName.length > 255 ||
          !/^[A-Za-z][A-Za-z0-9_.]*$/u.test(packageName))) {
        return Promise.reject(new Error('浏览器包名无效'))
      }
      return NativeRuntime.setExternalBrowser({ packageName }).then(() => undefined)
    },
    stopRuntime: () => NativeRuntime.stopRuntime().then(validateRuntimeState),
    reset: confirmation => {
      if (confirmation !== 'RESET_RUNTIME') return Promise.reject(new Error('重置确认无效'))
      return NativeRuntime.reset({ confirmation }).then(result => {
        const state = validateRuntimeState(result)
        try {
          return { ...state, ...validateRuntimeInstallResult(result) }
        } catch {
          // 只隔离可选回执的错误；运行时状态本身仍必须通过完整校验。
          return { ...state, snapshotReceiptInvalid: true as const }
        }
      })
    },
    createTerminal: (kind, columns, rows) => {
      assertTerminalKind(kind)
      assertTerminalSize(columns, rows)
      return NativeRuntime.createTerminal({ kind, columns, rows }).then(validateTerminalSession)
    },
    writeTerminal: (sessionId, dataBase64) => {
      assertSessionId(sessionId)
      assertBase64Input(dataBase64, MAX_TERMINAL_INPUT_BYTES)
      return NativeRuntime.writeTerminal({ sessionId, dataBase64 })
    },
    resizeTerminal: (sessionId, columns, rows) => {
      assertSessionId(sessionId)
      assertTerminalSize(columns, rows)
      return NativeRuntime.resizeTerminal({ sessionId, columns, rows })
    },
    closeTerminal: sessionId => NativeRuntime.closeTerminal({ sessionId: assertSessionId(sessionId) }),
    execDeviceCommand: (sessionId, command, param) => {
      const validated = {
        sessionId: assertSessionId(sessionId),
        command: validateDeviceCommand(command),
        param: validateDeviceCommandParam(param),
      }
      return NativeRuntime.execDeviceCommand(validated).then(validateDeviceCommandResult)
    },
    getShizukuState: () => NativeRuntime.getShizukuState().then(validateShizukuState),
    getDeviceShellAccess: () => NativeRuntime.getDeviceShellAccess().then(validateDeviceShellAccess),
    setDeviceShellAccess: enabled => {
      if (typeof enabled !== 'boolean') return Promise.reject(new Error('AI Shell 授权状态格式无效'))
      return NativeRuntime.setDeviceShellAccess({ enabled }).then(validateDeviceShellAccess)
    },
    requestShizukuPermission: () => NativeRuntime.requestShizukuPermission().then(validateShizukuState),
    connectShizuku: () => NativeRuntime.connectShizuku().then(validateShizukuState),
    openShizuku: () => NativeRuntime.openShizuku(),
    openVirtualScreen: () => NativeRuntime.openVirtualScreen(),
    // 副屏：读回来的两份一律过校验（字段缺失就抛错，不补默认值，否则「读不到」会被显示成默认设置）；
    // 发出去的两条在过桥前自检，档位/方向/自动跟随与宽高 DPI 的非法取值在这里就被拒绝。
    getVirtualScreenSettings: () => NativeRuntime.getVirtualScreenSettings().then(validateVirtualScreenSettings),
    setVirtualScreenSettings: update => NativeRuntime.setVirtualScreenSettings(assertVirtualScreenSettingsUpdate(update)),
    startVirtualScreen: request => NativeRuntime.startVirtualScreen(assertVirtualScreenStartRequest(request)),
    stopVirtualScreen: () => NativeRuntime.stopVirtualScreen(),
    getVirtualScreenState: () => NativeRuntime.getVirtualScreenState().then(validateVirtualScreenState),
    getAccessibilityAutomationState: () => NativeRuntime.getAccessibilityAutomationState().then(validateAccessibilityAutomationState),
    listInstalledApplications: (query, offset) => {
      if (typeof query !== 'string' || query.length > 160 || [...query].some(char => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f) || !Number.isSafeInteger(offset) || offset < 0) {
        return Promise.reject(new Error('应用筛选参数无效'))
      }
      return NativeRuntime.listInstalledApplications({ query, offset }).then(validateInstalledApplications)
    },
    // 「读取应用列表」：两个方法都只回 { supported, granted }，校验器要求两个字段都是布尔。
    getInstalledApplicationsPermission: () => NativeRuntime
      .getInstalledApplicationsPermission()
      .then(validateInstalledApplicationsPermission),
    requestInstalledApplicationsPermission: () => NativeRuntime
      .requestInstalledApplicationsPermission()
      .then(validateInstalledApplicationsPermission),
    // 白名单：发送前先自检一遍形状（含自动项与密码状态这几个必填字段），
    // 密码只在用户带了的时候校验——未设置密码的设备上，undefined 是合法取值。
    setAccessibilityAutomationPackages: (packages, password, whitelistEnabled) => {
      if (!Array.isArray(packages) || packages.some(value => typeof value !== 'string')) {
        return Promise.reject(new Error('无障碍白名单格式无效'))
      }
      const validatedPassword = password === undefined
        ? undefined
        : validateAccessibilityPasswordInput(password, '验证密码')
      validateAccessibilityAutomationState({
        enabled: false,
        whitelistEnabled,
        allowedPackages: packages,
        alwaysAllowedPackages: ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES,
        passwordConfigured: false,
      })
      // 可选字段只在有值时出现：与文件内其他方法保持同一写法（原生侧据「有没有这个键」区分
      // 「本次不带密码」和「带了一个空密码」）。
      return NativeRuntime.setAccessibilityAutomationPackages({
        packages,
        ...(whitelistEnabled === undefined ? {} : { whitelistEnabled }),
        ...(validatedPassword === undefined ? {} : { password: validatedPassword }),
      }).then(validateAccessibilityAutomationState)
    },
    setAccessibilityPassword: (password, currentPassword) => {
      const next = validateAccessibilityPasswordInput(password, '验证密码')
      const current = currentPassword === undefined
        ? undefined
        : validateAccessibilityPasswordInput(currentPassword, '当前验证密码')
      return NativeRuntime.setAccessibilityPassword({
        password: next,
        ...(current === undefined ? {} : { currentPassword: current }),
      }).then(validateAccessibilityAutomationState)
    },
    clearAccessibilityPassword: currentPassword => NativeRuntime
      .clearAccessibilityPassword({ currentPassword: validateAccessibilityPasswordInput(currentPassword, '当前验证密码') })
      .then(validateAccessibilityAutomationState),
    resetAccessibilityPasswordWithBiometric: () => NativeRuntime
      .resetAccessibilityPasswordWithBiometric()
      .then(validateAccessibilityAutomationState),
    // 总开关：动作名在这里先按白名单卡一道（原生侧也会拒收未知取值），读回的状态仍过同一套校验。
    // 未知动作名要走**被拒绝的 Promise**（同步抛出会绕过调用方的失败分支），所以先折进 `Promise.resolve()`。
    setAccessibilityAutomationRuntime: action => Promise.resolve()
      .then(() => assertAccessibilityAutomationAction(action))
      .then(validated => NativeRuntime.setAccessibilityAutomationRuntime({ action: validated,
        ...(validated === 'start' || validated === 'resume' ? { disclaimerVersion: takeAutomationDisclaimerVersion() } : {}),
      }))
      .then(validateAccessibilityAutomationState),
    // 运行记录：包名留空即跨包读；给了包名先按同一套规则自检，避免把任意字符串递给原生。
    getAccessibilityAutomationRuns: packageName => Promise.resolve()
      .then(() => (packageName === undefined ? {} : { packageName: assertAccessibilityPackageName(packageName) }))
      .then(options => NativeRuntime.getAccessibilityAutomationRuns(options))
      .then(validateAccessibilityAutomationRuns),
    listAccessibilityAutomationPackages: () => NativeRuntime
      .listAccessibilityAutomationPackages()
      .then(validateAccessibilityAutomationPackages),
    listAutomationWorkflows: options => Promise.resolve()
      .then(() => (options?.packageName === undefined ? {} : { packageName: assertAccessibilityPackageName(options.packageName) }))
      .then(payload => NativeRuntime.listAutomationWorkflows(payload))
      .then(validateAutomationWorkflowList),
    getAutomationWorkflow: ({ workflowId }) => Promise.resolve()
      .then(() => ({ workflowId: assertWorkflowId(workflowId) }))
      .then(payload => NativeRuntime.getAutomationWorkflow(payload))
      .then(validateAutomationWorkflowDetail),
    saveAutomationWorkflow: ({ mode, workflow }) => Promise.resolve()
      .then(() => ({
        mode: assertWorkflowWriteMode(mode),
        workflow: assertAutomationWorkflowInput(workflow),
      }))
      .then(payload => NativeRuntime.saveAutomationWorkflow(payload))
      .then(validateAutomationWorkflowSaveResult),
    deleteAutomationWorkflow: ({ workflowId }) => Promise.resolve()
      .then(() => ({ workflowId: assertWorkflowId(workflowId) }))
      .then(payload => NativeRuntime.deleteAutomationWorkflow(payload))
      .then(validateAutomationWorkflowDeleteResult),
    listAutomationWorkflowRevisions: async ({ workflowId }) => validateWorkflowRevisions(
      await NativeRuntime.listAutomationWorkflowRevisions({ workflowId: assertWorkflowId(workflowId) })),
    rollbackAutomationWorkflowRevision: async ({ workflowId, targetRevision }) => validateAutomationWorkflowSaveResult(
      await NativeRuntime.rollbackAutomationWorkflowRevision({
        workflowId: assertWorkflowId(workflowId), targetRevision: assertWorkflowRevision(targetRevision),
      })),
    resolveAutomationWorkflowPatch: async ({ workflowId, patchId, action }) => validateAutomationWorkflowSaveResult(
      await NativeRuntime.resolveAutomationWorkflowPatch({
        workflowId: assertWorkflowId(workflowId), patchId: assertWorkflowId(patchId), action: assertPatchAction(action),
      })),
    revertAutomationWorkflowPatch: async ({ workflowId, revision }) => validateAutomationWorkflowSaveResult(
      await NativeRuntime.revertAutomationWorkflowPatch({ workflowId: assertWorkflowId(workflowId), revision: assertWorkflowRevision(revision) })),
    getAutomationAppQueue: async ({ packageName }) => validateAppQueue(
      await NativeRuntime.getAutomationAppQueue({ packageName: assertPackageName(packageName) })),
    saveAutomationAppQueue: async ({ config }) => validateAppQueue(await NativeRuntime.saveAutomationAppQueue({ config: assertAppQueue(config) })),
    runAutomationAppQueue: async ({ packageName, showOverlay, recoverySessionId }) => validateAutomationWorkflowRunState(
      await NativeRuntime.runAutomationAppQueue({ packageName: assertPackageName(packageName), showOverlay: optionalWorkflowFlag(showOverlay),
        ...(recoverySessionId === undefined ? {} : { recoverySessionId: workflowSessionId(recoverySessionId) }),
      })),
    skipAutomationQueueCurrent: async () => validateAutomationWorkflowRunState(await NativeRuntime.skipAutomationQueueCurrent()),
    previewWorkflowTemplate: async options => validateWorkflowPreview(await NativeRuntime.previewWorkflowTemplate({
      workflowId: assertWorkflowId(options.workflowId), templateName: templateName(options.templateName),
    })),
    automationWorkflowDraft: async options => validateWorkflowDraft(await NativeRuntime.automationWorkflowDraft(assertWorkflowDraftRequest(options))),
    captureVirtualScreenStaticFrame: async ({ packageName, startIfNeeded, ...size }) => validateStaticFrame(
      await NativeRuntime.captureVirtualScreenStaticFrame({ packageName: assertPackageName(packageName), startIfNeeded: optionalWorkflowFlag(startIfNeeded), ...workflowCanvasSize(size) })),
    cropVirtualScreenTemplate: async options => validateTemplateResult(await NativeRuntime.cropVirtualScreenTemplate(assertCropOptions(options))),
    stepVirtualScreenCanvasAction: async ({ packageName, sessionId, step, captureNextFrame, ...size }) => validateCanvasStep(
      await NativeRuntime.stepVirtualScreenCanvasAction({
        packageName: assertPackageName(packageName), sessionId: assertWorkflowId(sessionId),
        step: validateWorkflowStep(step), captureNextFrame: optionalWorkflowFlag(captureNextFrame), ...workflowCanvasSize(size),
      }), captureNextFrame !== false),
    startVirtualScreenRecording: options => Promise.resolve()
      .then(() => assertStartVirtualScreenRecordingOptions(options))
      .then(payload => NativeRuntime.startVirtualScreenRecording(payload))
      .then(validateVirtualScreenRecordingState),
    stopVirtualScreenRecording: options => Promise.resolve()
      .then(() => assertStopVirtualScreenRecordingOptions(options))
      .then(payload => NativeRuntime.stopVirtualScreenRecording(payload))
      .then(validateVirtualScreenRecordingStopResult),
    getVirtualScreenRecordingState: () => NativeRuntime
      .getVirtualScreenRecordingState()
      .then(validateVirtualScreenRecordingState),
    runAutomationWorkflow: options => Promise.resolve()
      .then(() => assertRunAutomationWorkflowOptions(options))
      .then(payload => NativeRuntime.runAutomationWorkflow(payload))
      .then(validateAutomationWorkflowRunState),
    pauseAutomationWorkflow: () => NativeRuntime.pauseAutomationWorkflow().then(validateAutomationWorkflowRunState),
    resumeAutomationWorkflow: () => NativeRuntime.resumeAutomationWorkflow().then(validateAutomationWorkflowRunState),
    stopAutomationWorkflow: () => NativeRuntime.stopAutomationWorkflow().then(validateAutomationWorkflowRunState),
    getAutomationWorkflowRunState: () => NativeRuntime.getAutomationWorkflowRunState().then(validateAutomationWorkflowRunState),
  listMaaPackages: () => NativeRuntime.listMaaPackages(),
  getMaaPackageDetail: options => NativeRuntime.getMaaPackageDetail(options),
  saveMaaPackageState: options => NativeRuntime.saveMaaPackageState(options),
  deleteMaaPackage: options => NativeRuntime.deleteMaaPackage(options),
  importMaaPackageZip: options => NativeRuntime.importMaaPackageZip(options),
  importMaaPackageInbox: () => NativeRuntime.importMaaPackageInbox(),
  runMaaTask: options => NativeRuntime.runMaaTask(options),
  preflightMultiAppBatch: options => NativeRuntime.preflightMultiAppBatch(options),
  runMultiAppBatch: options => NativeRuntime.runMultiAppBatch(options),
  pauseMaaAutomation: () => NativeRuntime.pauseMaaAutomation(),
  resumeMaaAutomation: () => NativeRuntime.resumeMaaAutomation(),
  stopMaaAutomation: () => NativeRuntime.stopMaaAutomation(),
  skipMaaAutomation: () => NativeRuntime.skipMaaAutomation(),
  getMaaRunState: () => NativeRuntime.getMaaRunState(),
  listMaaRunHistory: options => Promise.resolve()
    .then(() => {
      // 只带校验过的可选字段：空白 packageId 视作不过滤，省略 limit 用原生默认值。
      const packageId = maaRunHistoryPackageId(options?.packageId)
      const limit = maaRunHistoryLimit(options?.limit, 200)
      return {
        ...(packageId === undefined ? {} : { packageId }),
        ...(limit === undefined ? {} : { limit }),
      }
    })
    .then(payload => NativeRuntime.listMaaRunHistory(payload))
    .then(validateMaaRunHistoryList),
  getMaaRunHistory: (options: { runId: string; limit?: number }) => Promise.resolve()
    .then(() => {
      const runId = assertMaaRunId(options?.runId)
      const limit = maaRunHistoryLimit(options?.limit, 20_000)
      return { runId, ...(limit === undefined ? {} : { limit }) }
    })
    .then(payload => NativeRuntime.getMaaRunHistory(payload))
    .then(validateMaaRunHistory),
  getMaaFailureFrame: (options: { runId: string; index: number }) => Promise.resolve()
    .then(() => ({
      runId: assertMaaRunId(options?.runId),
      index: assertMaaFailureIndex(options?.index),
    }))
    .then(payload => NativeRuntime.getMaaFailureFrame(payload)
      .then(frame => validateMaaFailureFrame(frame, payload.runId, payload.index))),
  setVirtualScreenSurfaceHost: options => NativeRuntime.setVirtualScreenSurfaceHost(options),
  checkVirtualScreenConflict: options => NativeRuntime.checkVirtualScreenConflict(options),
    // 规则：只读某个包已保存的规则；包名必填且先按同一套格式自检（不提供「省略即前台包」的兜底）。
    getAccessibilityAutomationRules: packageName => Promise.resolve()
      .then(() => ({ packageName: assertAccessibilityPackageName(packageName) }))
      .then(options => NativeRuntime.getAccessibilityAutomationRules(options))
      .then(validateAccessibilityAutomationRules),
    // 一条规则的全文：给编辑表单预填用。只读、不写盘；判断「能不能改」是界面的事（看返回里的 allowed）。
    getAccessibilityAutomationRule: ({ packageName, ruleId }) => Promise.resolve()
      .then(() => ({
        owner: assertAccessibilityPackageName(packageName),
        id: assertAccessibilityRuleId(ruleId),
      }))
      .then(({ owner, id }) =>
        NativeRuntime.getAccessibilityAutomationRule({ packageName: owner, ruleId: id }).then(value =>
          validateAccessibilityAutomationRuleDetail(value, owner, id),
        ),
      ),
    // 不把原生异常、未知判定或包含附加内容的回执透传给表单。
    testAccessibilityAutomationRule: async options => {
      const request = assertAutomationMatchRequest(options)
      try {
        return validateAutomationMatchResult(await NativeRuntime.testAccessibilityAutomationRule(request))
      } catch {
        return { code: 'UNAVAILABLE' }
      }
    },
    // 单条规则的启用 / 停用：白名单校验在原生侧（写规则必须过白名单），这里只保证参数形态正确。
    setAccessibilityAutomationRuleEnabled: ({ packageName, ruleId, enabled }) => Promise.resolve()
      .then(() => ({
        packageName: assertAccessibilityPackageName(packageName),
        ruleId: assertAccessibilityRuleId(ruleId),
        enabled: assertBooleanFlag(enabled, '规则启用状态'),
      }))
      .then(options => NativeRuntime.setAccessibilityAutomationRuleEnabled(options))
      .then(validateAccessibilityAutomationRules),
    // 新建 / 改写：白名单与内容规则都在原生侧判定，这边只保证「结构明显不合法」的东西不过桥。
    // 写法与上一条一致——入参校验折进 Promise 链，失败同样落在调用方的 catch 分支里。
    saveAccessibilityAutomationRule: ({ packageName, mode, rule }) => Promise.resolve()
      .then(() => {
        const owner = assertAccessibilityPackageName(packageName)
        return {
          packageName: owner,
          mode: assertAccessibilityRuleWriteMode(mode),
          rule: assertAccessibilityAutomationRuleInput(rule, owner),
        }
      })
      .then(options => NativeRuntime.saveAccessibilityAutomationRule(options))
      .then(validateAccessibilityAutomationRules),
    // 删除：只按 id 删；返回的仍是写完之后整包读数，界面据此刷新，不再发一次读请求。
    deleteAccessibilityAutomationRule: ({ packageName, ruleId }) => Promise.resolve()
      .then(() => ({
        packageName: assertAccessibilityPackageName(packageName),
        ruleId: assertAccessibilityRuleId(ruleId),
      }))
      .then(options => NativeRuntime.deleteAccessibilityAutomationRule(options))
      .then(validateAccessibilityAutomationRules),
    // 每应用参数：读是只读（坏数据也不抛错，原生按「已暂停」返回并带 corrupt），写是整条替换。
    // 两边都先自检包名——写参数的路径上「包名写错」与写规则一样代价很大。
    getAccessibilityAutomationAppConfig: ({ packageName }) => Promise.resolve()
      .then(() => ({ owner: assertAccessibilityPackageName(packageName) }))
      .then(({ owner }) =>
        NativeRuntime.getAccessibilityAutomationAppConfig({ packageName: owner }).then(value =>
          validateAccessibilityAutomationAppConfigDetail(value, owner),
        ),
      ),
    // 四个字段全给：这里不做「缺省补默认值」，缺了就在上桥前报错（原生也会拒收）。
    setAccessibilityAutomationAppConfig: ({
      packageName,
      paused,
      defaultMaxActions,
      defaultActionCoolDownMs,
      defaultMatchDelayMs,
    }) => Promise.resolve()
      .then(() => {
        const owner = assertAccessibilityPackageName(packageName)
        return {
          owner,
          options: {
            packageName: owner,
            ...assertAccessibilityAutomationAppConfigInput({
              paused,
              defaultMaxActions,
              defaultActionCoolDownMs,
              defaultMatchDelayMs,
            }),
          },
        }
      })
      .then(({ owner, options }) =>
        NativeRuntime.setAccessibilityAutomationAppConfig(options).then(value =>
          validateAccessibilityAutomationAppConfigDetail(value, owner),
        ),
      ),
    openAccessibilitySettings: () => NativeRuntime.openAccessibilitySettings(),
    getKeepAliveState: () => NativeRuntime.getKeepAliveState().then(validateKeepAliveState),
    requestNotificationPermission: () => NativeRuntime.requestNotificationPermission().then(validateNotificationPermissionResult),
    openNotificationSettings: () => NativeRuntime.openNotificationSettings(),
    openPromotedNotificationSettings: () => NativeRuntime.openPromotedNotificationSettings(),
    openApplicationSettings: () => NativeRuntime.openApplicationSettings(),
    getSystemAssistantState: () => NativeRuntime.getSystemAssistantState().then(validateSystemAssistantState),
    openSystemAssistantSettings: () => NativeRuntime.openSystemAssistantSettings(),
    getOverlayBallState: () => NativeRuntime.overlayBallState().then(validateOverlayBallState),
    setOverlayBallEnabled: enabled => typeof enabled === 'boolean'
      ? NativeRuntime.setOverlayBallEnabled({ enabled }).then(validateOverlayBallState)
      : Promise.reject(new Error('悬浮球开关格式无效')),
    setOverlayBallAppearance: update => Promise.resolve()
      .then(() => assertOverlayBallAppearanceUpdate(update))
      .then(validated => NativeRuntime.setOverlayBallAppearance(validated).then(validateOverlayBallState)),
    openOverlaySettings: () => NativeRuntime.openOverlaySettings(),
    getMailboxState: () => NativeRuntime.mailboxState().then(validateMailboxState),
    getMailboxDirectory: (root, subdirectory) => NativeRuntime
      .mailboxDirectory({ root, ...(subdirectory === undefined ? {} : { subdirectory }) })
      .then(validateMailboxDirectoryState),
    createMailboxFolder: (root, subdirectory) => NativeRuntime
      .createMailboxFolder({ root, subdirectory })
      .then(validateMailboxDirectoryState),
    // 共享目录：与投递区逐字对齐的两条。`guestPath` 只来自白名单条目的同名字段，
    // 其形态由原生侧与 validateStorageDirectoryState 两侧各守一遍。
    getStorageDirectory: (guestPath, subdirectory) => NativeRuntime
      .storageDirectory({ guestPath, ...(subdirectory === undefined ? {} : { subdirectory }) })
      .then(validateStorageDirectoryState),
    createStorageFolder: (guestPath, subdirectory) => NativeRuntime
      .createStorageFolder({ guestPath, subdirectory })
      .then(validateStorageDirectoryState),
    getStorageAccessState: () => NativeRuntime.getStorageAccessState().then(validateStorageAccessState),
    requestMediaPermission: () => NativeRuntime.requestMediaPermission().then(validateMediaPermissionResult),
    openAllFilesAccessSettings: () => NativeRuntime.openAllFilesAccessSettings().then(validateAllFilesAccessResult),
    listManagedFiles: (root, path, cursor) => NativeRuntime.listManagedFiles({
      ...root, path: path === undefined ? undefined : assertManagedPath(path), cursor,
    }).then(validateManagedDirectory),
    readManagedTextFile: (root, path) => NativeRuntime.readManagedTextFile({ ...root, path: assertManagedPath(path) }).then(validateManagedTextFile),
    writeManagedTextFile: (root, path, text, revision) => NativeRuntime.writeManagedTextFile({
      ...root, path: assertManagedPath(path), text, revision,
    }),
    replaceManagedFile: (root, path) => NativeRuntime.replaceManagedFile({ ...root, path: assertManagedPath(path) }),
    listMailboxSessionFiles: sessionId => {
      if (!isCatalogSessionId(sessionId)) throw new Error('会话标识无效')
      return NativeRuntime.listMailboxSessionFiles({ sessionId }).then(validateMailboxSessionFiles)
    },
    mutateManagedFiles: (root, action, path, target) => NativeRuntime.mutateManagedFiles({
      ...root, action, path: assertManagedPath(path), target: target === undefined ? undefined : assertManagedPath(target),
    }),
    uploadManagedFile: (root, path) => NativeRuntime.uploadManagedFile({
      ...root, path: path === undefined ? undefined : assertManagedPath(path),
    }),
    managedFileAction: (root, action, path) => NativeRuntime.managedFileAction({
      ...root, action, ...(Array.isArray(path)
        ? { paths: path.map(assertManagedPath) }
        : { path: assertManagedPath(path) }),
    }),
    importMailbox: options => {
      const guestPath = assertStorageGuestPath(options?.guestPath)
      const sourceDirectory = assertMailboxSubdirectory(options?.sourceDirectory)
      const archiveName = assertMailboxSubdirectory(options?.archiveName)
      if (archiveName !== undefined && !/^[^/]+[.]tar$/iu.test(archiveName)) throw new Error('请选择当前目录中的 tar 文件')
      const root = options?.root
      if (root !== undefined && root !== 'inbox' && root !== 'outbox') {
        throw new Error('投递区根目录格式无效')
      }
      const payload = {
        ...(root === undefined ? {} : { root }),
        ...(guestPath === undefined ? {} : { guestPath }),
        ...(sourceDirectory === undefined ? {} : { sourceDirectory }),
        ...(archiveName === undefined ? {} : { archiveName }),
      }
      return (Object.keys(payload).length > 0 ? NativeRuntime.importMailbox(payload) : NativeRuntime.importMailbox())
        .then(validateMailboxImportResult)
    },
    // 导出起点先在前端拦一道明显非法的取值（绝对路径、`..`），原生侧还有同一套规则兜底。
    exportMailbox: (subdirectory, destinationDirectory, targetLocation) => {
      const target = assertMailboxSubdirectory(subdirectory)
      const destination = assertMailboxSubdirectory(destinationDirectory)
      const guestPath = assertStorageGuestPath(targetLocation?.guestPath)
      const root = targetLocation?.root
      if (root !== undefined && root !== 'inbox' && root !== 'outbox') {
        throw new Error('投递区根目录格式无效')
      }
      return NativeRuntime.exportMailbox({
        ...(target === undefined ? {} : { subdirectory: target }),
        ...(destination === undefined ? {} : { destinationDirectory: destination }),
        ...(root === undefined ? {} : { root }),
        ...(guestPath === undefined ? {} : { guestPath }),
      })
        .then(validateMailboxExportResult)
    },
    // 目录白名单：选区与校验都在原生侧（SAF 回调里做），这里只负责校验载荷与路径入参。
    getStorageDirs: () => NativeRuntime.storageDirsState().then(validateStorageDirsState),
    addStorageDirectory: () => NativeRuntime.addStorageDirectory().then(validateStorageDirsState),
    removeStorageDirectory: path => NativeRuntime
      .removeStorageDirectory({ path: assertStorageDirPath(path) })
      .then(validateStorageDirsState),
    // 窗口参数由原生侧收敛到受控档位；这里只负责透传用户选择的字节数。
    getHarnessLog: options => NativeRuntime.getHarnessLog({ maxBytes: options?.maxBytes }).then(validateHarnessLog),
    // 操作类型只允许 check / repair：未知取值在进入原生侧之前就被拒绝。
    runRuntimeSelfCheck: operation => NativeRuntime
      .runRuntimeSelfCheck({ operation: validateSelfCheckOperation(operation) })
      .then(validateRuntimeSelfCheckReport),
    // 切换支持上一版本和内置版本，删除只支持上一版本。
    getRuntimeVersions: () => NativeRuntime.runtimeVersions().then(validateRuntimeVersions),
    switchRuntimeVersion: target => NativeRuntime
      .switchRuntimeVersion({ target: assertRuntimeVersionSwitchTarget(target) })
      .then(validateRuntimeVersions),
    deleteRuntimeVersion: target => NativeRuntime
      .deleteRuntimeVersion({ target: assertRuntimeVersionDeleteTarget(target) })
      .then(validateRuntimeVersions),
    // 锁定/解锁只改「满额时谁可以被自动淘汰」，不影响当前运行环境，所以随时可调。
    // 目标必须是版本库里的归档 ID（`previous` / `bundled` 是槽位、不是归档）；
    // 布尔值走 assertBooleanFlag，不让 `'false'` 这类真值字符串把版本悄悄锁上。
    setRuntimeVersionPinned: (target, pinned) => NativeRuntime
      .setRuntimeVersionPinned({
        target: assertRuntimeVersionPinTarget(target),
        pinned: assertBooleanFlag(pinned, '版本库锁定状态'),
      })
      .then(validateRuntimeVersions),
    // 残留载荷只有份数/字节数/截断标记与一句说明：原生侧连目录名都不回传，这里也就无从泄漏；
    // 清理幂等且不抛，失败（含单份删不掉）由 failed 与 message 如实体现。
    getRuntimeResidue: () => NativeRuntime.getRuntimeResidue().then(validateRuntimeResidue),
    cleanRuntimeResidue: () => NativeRuntime.cleanRuntimeResidue().then(validateRuntimeResidueCleanup),
    // 分级清理：读数是「白名单条目的现状 + 账本的结论 + 逐包现状」，写操作只有两档，都要求运行时
    // 已停止（在跑时原生侧抛 `RUNTIME_BUSY`）；`ok` 由 `failed === 0` 推出，载荷里的同名字段不采信。
    getRuntimeCleanupState: () => NativeRuntime.getRuntimeCleanupState().then(validateRuntimeCleanupState),
    getDeviceCapabilities: () => NativeRuntime.getDeviceCapabilities().then(validateDeviceCapabilityReport),
    // 根通道：关着时原生只读设置（不会拉 `su`），所以轮询它是便宜的；切换开关时原生会顺手清缓存，
    // 因此这里的返回值就是重测结果，界面不必再补一次 refresh。
    getRootEngineStatus: refresh => NativeRuntime.rootEngineState({ refresh: refresh === true }).then(validateRootEngineStatus),
    setRootEngineMode: (mode, guardProfile) => NativeRuntime.setRootEngineMode({ mode, guardProfile }).then(validateRootEngineStatus),
    setRootEngineEnabled: enabled => NativeRuntime.setRootEngineEnabled({ enabled }).then(validateRootEngineStatus),
    requestDevicePowerAction: action => NativeRuntime.requestDevicePowerAction({ action }).then(validateDevicePowerActionResult),
    getHighRiskPermissions: () => NativeRuntime.getHighRiskPermissions().then(validateHighRiskPermissions),
    setHighRiskPermissions: update => Promise.resolve()
      .then(() => validateHighRiskPermissionsUpdate(update))
      .then(validated => NativeRuntime.setHighRiskPermissions(validated))
      .then(validateHighRiskPermissions),
    // 任务台账：`connected=false` 表示无障碍服务没连上（此时 `task` 一定是 null）——界面必须把
    // 「读不到」与「现在没有任务」分开说；校验器也按这个前提拒收自相矛盾的载荷。
    getAutomationTaskState: () => NativeRuntime.getAutomationTaskState().then(validateAutomationTaskState),
    // 取消是**人**的刹车（设置页按钮）：只把未收口的步骤记成 skipped，
    // 已经发出去的那一次动作不会被假装没发生。AI 侧没有这条路。
    cancelAutomationTask: () => NativeRuntime.cancelAutomationTask().then(validateAutomationTaskState),
    clearRuntimeCache: () => NativeRuntime.clearRuntimeCache().then(validateRuntimeCleanupOutcome),
    // 逐包清理：入参先在这里自检（折进 Promise 链，见下面的注释），只把合法的包名送到原生侧 ——
    // 原生侧还会再判一次，两处都必须过；省略包名表示整档清空。
    purgePluginData: (options?: { packageName?: string }) =>
      Promise.resolve()
        .then(() => validatePluginCleanupRequest(options))
        .then(request => NativeRuntime.purgePluginData(request))
        .then(validateRuntimeCleanupOutcome),
    // 会话工作区：只取元数据（标识/标题/更新时间），读不到时原生侧回受控错误字段而不是空列表，
    // 这里也不把「读不到」改写成空列表——校验器只认这两种形状。
    listSessions: () => NativeRuntime.sessionList().then(validateRuntimeSessionListResult),
    // 会话标识的形态由原生侧再校验一次（与列表载荷同一套规则）；这里只挡明显的空值/类型错误，
    // 不做字符集复刻——两边各写一套规则迟早对不上。
    deleteSession: sessionId => {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return Promise.reject(new Error('会话标识缺失'))
      return NativeRuntime.deleteSession({ sessionId }).then(validateRuntimeSessionDeleteResult)
    },
    // 快照标识的形态由原生侧把关（`RUNTIME_SNAPSHOT_ID_INVALID`）：前端原样传过去，
    // 不在这里另造一套错误文案，避免两边对「什么算合法 id」说法不一。
    getRuntimeSessionSnapshotState: () => NativeRuntime
      .getRuntimeSessionSnapshotState()
      .then(validateRuntimeSessionSnapshotState),
    createRuntimeSessionSnapshot: () => NativeRuntime
      .createRuntimeSessionSnapshot()
      .then(validateRuntimeSessionSnapshotState),
    restoreRuntimeSessionSnapshot: id => NativeRuntime
      .restoreRuntimeSessionSnapshot({ id })
      .then(validateRuntimeSessionSnapshotRestoreResult),
    deleteRuntimeSessionSnapshot: id => NativeRuntime
      .deleteRuntimeSessionSnapshot({ id })
      .then(validateRuntimeSessionSnapshotState),
    // 数据保留：三条都走同一套校验；取回/删除只认 `preserve-<uuid>` 形态的 id。
    getPreserveState: () => NativeRuntime
      .getPreserveState()
      .then(validatePreserveState),
    recoverPreserveItems: id => NativeRuntime
      .recoverPreserveItems({ id })
      .then(validatePreserveRecoverResult),
    discardPreserveItems: id => NativeRuntime
      .discardPreserveItems({ id })
      .then(validatePreserveDiscardResult),
    // 可用版本列表由原生侧给出：缺清单的条目只可展示，校验侧不允许它混成「可安装」。
    listRuntimeReleases: () => NativeRuntime.listRuntimeReleases().then(validateRuntimeReleaseList),
    checkRuntimeUpdate: () => NativeRuntime.checkRuntimeUpdate().then(validateRuntimeReleaseList),
    downloadRuntimeRelease: (manifestUrl, manifestSha256) =>
      NativeRuntime.downloadRuntimeRelease({ manifestUrl, manifestSha256 }).then(() => undefined),
    getAppUpdateLocalState: () => NativeRuntime.getAppUpdateLocalState().then(validateAppUpdateState),
    getAppUpdateState: (forceRefresh = false) => {
      if (typeof forceRefresh !== 'boolean') return Promise.reject(new Error('应用更新刷新参数无效'))
      return NativeRuntime.getAppUpdateState({ forceRefresh }).then(validateAppUpdateState)
    },
    setAppUpdateChannel: channel => {
      if (channel !== 'stable' && channel !== 'beta') return Promise.reject(new Error('应用更新频道参数无效'))
      return NativeRuntime.setAppUpdateChannel({ channel }).then(validateAppUpdateState)
    },
    // 下载与安装都不接收 URL：地址由原生侧自己决定，前端不能让它去取任意地址。
    downloadAppUpdate: ({ version, sha256 }) => NativeRuntime.downloadAppUpdate({ version, sha256 }),
    installAppUpdate: ({ version, sha256 }) => NativeRuntime.installAppUpdate({ version, sha256 }),
    openAppUpdateInstallSettings: () => NativeRuntime.openAppUpdateInstallSettings(),
    getAppUpdateInstallPermission: () => NativeRuntime.getAppUpdateInstallPermission().then(validateAppUpdateInstallPermission),
    readDiagnosticLog: options => NativeRuntime.readDiagnosticLog({ maxBytes: options?.maxBytes }).then(validateDiagnosticLogText),
    readIncidentLog: options => NativeRuntime.readIncidentLog({ maxBytes: options?.maxBytes }).then(validateDiagnosticLogText),
    recordClientDiagnostic: input => {
      if (typeof NativeRuntime.recordClientDiagnostic !== 'function') return Promise.resolve()
      return NativeRuntime.recordClientDiagnostic(input).then(() => undefined)
    },
    getDiagnosticLogState: () => NativeRuntime.getDiagnosticLogState().then(validateDiagnosticLogState),
    setDiagnosticLogSettings: (enabled, retentionDays, includeHarnessLog) => {
      const days = assertDiagnosticRetentionDays(retentionDays)
      if (typeof includeHarnessLog !== 'boolean') return Promise.reject(new Error('诊断日志运行日志导出开关无效'))
      return NativeRuntime.setDiagnosticLogSettings({ enabled, retentionDays: days, includeHarnessLog }).then(validateDiagnosticLogState)
    },
    shareDiagnosticLog: () => NativeRuntime.shareDiagnosticLog().then(validateDiagnosticLogExport),
    shareRuntimeWorkspace: () => NativeRuntime.shareRuntimeWorkspace(),
    listRuntimeWorkspaceFiles: () => NativeRuntime.listRuntimeWorkspaceFiles().then(validateRuntimeWorkspaceFileList),
    shareRuntimeWorkspaceFile: path => NativeRuntime.shareRuntimeWorkspaceFile({ path: validateRuntimeWorkspaceFilePath(path) }),
    openRuntimeWorkspaceFile: path => NativeRuntime.openRuntimeWorkspaceFile({ path: validateRuntimeWorkspaceFilePath(path) }),
    deleteRuntimeWorkspaceFile: path => NativeRuntime.deleteRuntimeWorkspaceFile({ path: validateRuntimeWorkspaceFilePath(path) }),
    externalFileAction: options => {
      if (options.source !== 'mailbox' && options.source !== 'storage') return Promise.reject(new Error('外部文件来源无效'))
      if (options.action !== 'share' && options.action !== 'open') return Promise.reject(new Error('外部文件动作无效'))
      const path = validateRuntimeWorkspaceFilePath(options.path)
      if (options.source === 'mailbox') {
        if (options.root !== 'inbox' && options.root !== 'outbox') return Promise.reject(new Error('投递区根目录无效'))
        return NativeRuntime.externalFileAction({ source: options.source, root: options.root, path, action: options.action })
      }
      if (typeof options.guestPath !== 'string' || !/^\/mnt\/user\/[1-9]\d*$/.test(options.guestPath)) return Promise.reject(new Error('共享目录路径无效'))
      return NativeRuntime.externalFileAction({ source: options.source, guestPath: options.guestPath, path, action: options.action })
    },
    clearDiagnosticLog: () => {
      clearClientIncidents()
      return NativeRuntime.clearDiagnosticLog().then(validateDiagnosticLogState)
    },
    addRuntimeProgressListener: listener => NativeRuntime.addListener('runtimeProgress', validatedListener('runtimeProgress', validateRuntimeProgress, listener)),
    addSettingsHarnessRestartListener: listener => NativeRuntime.addListener('settingsHarnessRestart', validatedListener(
      'settingsHarnessRestart',
      event => {
        if (event === null || typeof event !== 'object' || !('state' in event)) throw new Error('Harness 重启结果格式无效')
        return {
          state: validateRuntimeState(event.state),
          ...('errorCode' in event && typeof event.errorCode === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(event.errorCode)
            ? { errorCode: event.errorCode }
            : {}),
        }
      },
      listener,
    )),
    addHarnessProgressListener: listener => NativeRuntime.addListener('harnessProgress', validatedListener('harnessProgress', validateHarnessProgress, listener)),
    addAppUpdateProgressListener: listener => NativeRuntime.addListener('appUpdateProgress', validatedListener('appUpdateProgress', validateAppUpdateProgress, listener)),
    addTerminalOutputListener: listener => NativeRuntime.addListener('terminalOutput', validatedListener('terminalOutput', validateTerminalChunk, listener)),
    addTerminalExitListener: listener => NativeRuntime.addListener('terminalExit', validatedListener('terminalExit', validateTerminalExit, listener)),
    testModelConnectivity: options => NativeRuntime.testModelConnectivity(options).then(validateModelConnectivityResult),
    listModelCatalog: options => NativeRuntime.listModelCatalog(options).then(validateModelCatalogResult),
  })
}

export const runtimeBridge: RuntimeBridge = Capacitor.isNativePlatform()
  ? createNativeBridge()
  : createBrowserBridge()
