import { validatePluginRequest } from './plugins'
import {
  assertAutomationWorkflowInput,
  assertRunAutomationWorkflowOptions,
  assertStartVirtualScreenRecordingOptions,
  assertStopVirtualScreenRecordingOptions,
  assertWorkflowId,
  assertWorkflowWriteMode,
} from './workflows'
import { readBackgroundState, saveBackgroundState } from '../backgroundRef'
import { clearClientIncidents, formatClientIncidentsText, getClientIncidentCount } from '../clientDiagnostics'
import { isLanguage } from '../i18n'
import type {
  AppUpdateInstallPermission,
  AppUpdateChannel,
  AppUpdateState,
  AutomationTaskState,
  DeviceCapabilityReport,
  DiagnosticLogState,
  AccessibilityAutomationAction,
  AccessibilityAutomationAppConfigDetail,
  AccessibilityAutomationRuntime,
  AccessibilityAutomationRules,
  AccessibilityAutomationRuleDetail,
  AccessibilityAutomationRuleInput,
  AccessibilityAutomationRuleWriteMode,
  AccessibilityAutomationRuns,
  AccessibilityAutomationState,
  DiagnosticLogText,
  HarnessLog,
  HighRiskPermissionCategory,
  HighRiskPermissions,
  HighRiskPermissionsUpdate,
  KeepAliveState,
  MailboxRoot,
  MailboxDirectoryState,
  ListenerHandle,
  MailboxState,
  ModelProviderId,
  OverlayBallState,
  ProviderApiKeys,
  RuntimeBridge,
  RuntimeInstallResult,
  RuntimeProgress,
  RuntimeReleaseList,
  RuntimeCleanupOutcome,
  RuntimeCleanupState,
  RuntimeResidueCleanupState,
  RuntimeResidueState,
  RuntimeSessionListResult,
  RuntimeSessionDeleteResult,
  RuntimeSessionSnapshotRestoreResult,
  RootEngineStatus,
  PreserveDiscardResult,
  PreserveRecoverResult,
  PreserveState,
  RuntimeSessionSnapshotState,
  RuntimeSettings,
  RuntimeState,
  RuntimeVersionsState,
  ShizukuState,
  StorageAccessState,
  StorageDirectoryState,
  StorageDirsState,
  TerminalChunk,
  TerminalExit,
  TerminalKind,
} from './types'
import { ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES, DIAGNOSTIC_RETENTION_DEFAULT, HIGH_RISK_PERMISSION_CATEGORIES, MAX_STORAGE_DIRECTORIES, MODEL_PROVIDER_IDS } from './types'
import { validateSelfCheckOperation, type SelfCheckOperation, type SelfCheckReport } from '../runtimeSelfCheck'
import { assertMailboxSubdirectory, assertAccessibilityAutomationAction, assertAccessibilityAutomationAppConfigInput, assertAccessibilityAutomationRuleInput, assertAutomationMatchRequest, assertAccessibilityPackageName, assertAccessibilityRuleId, assertAccessibilityRuleWriteMode, assertBooleanFlag, assertRuntimeVersionDeleteTarget, assertRuntimeVersionPinTarget, assertRuntimeVersionSwitchTarget, assertSessionId, assertStorageDirPath, assertStorageGuestPath, validateAccessibilityPasswordInput, validateDeviceCommand, validateDeviceCommandParam, validateHighRiskPermissionsUpdate, validateSettings, validateSettingsUpdate, validateRuntimeSource, validatePluginCleanupRequest } from './validation'

const SETTINGS_KEY = 'dsh-mobile-settings-v1'
/** 文档里的固定投递区路径；浏览器预览只用来**展示**，不声称它可用（见 getMailboxState）。 */
const BROWSER_MAILBOX_ROOT = '/storage/emulated/0/Documents/DSH'
/** 包名格式与原生侧逐字一致：预览环境也不接受一份原生永远回不出来的状态。 */
const PACKAGE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){1,12}$/u
const encoder = new TextEncoder()
const decoder = new TextDecoder()

const DEFAULT_SETTINGS: RuntimeSettings = {
  manifestUrl: 'https://downloads.example.invalid/deepseek-harness/android/manifest.json',
  manifestSha256: '0'.repeat(64),
  keepScreenAwake: true,
  terminalFontSize: 14,
  configuredModelProviders: [],
  deepSeekAccountConfigured: false,
  // 浏览器预览没有前台服务：保持关闭，避免给出错误的保活预期。
  keepRuntimeInBackground: false,
  // 浏览器预览里没有真正的运行时可预启动，保持关闭。
  prewarmHarness: false,
  // 预览环境没有 WebView，页面的网络访问档位只用于展示与持久化。
  pageNetworkAccess: 'app',
}
function listenerHandle(remove: () => void): ListenerHandle {
  return {
    remove: () => {
      remove()
      return Promise.resolve()
    },
  }
}

export function createBrowserBridge(): RuntimeBridge {
  let currentSettings = { ...DEFAULT_SETTINGS }
  const configuredProviders = new Set<ModelProviderId>()
  const volatileProviderKeys: ProviderApiKeys = {}
  const configuredCustomProviders = new Set<string>()
  let state: RuntimeState = {
    phase: 'not-installed',
    architecture: 'arm64-v8a',
    updateAvailable: false,
    downloadedBytes: 0,
    totalBytes: 640 * 1024 * 1024,
    runnerAvailable: true,
  }
  let shizuku: ShizukuState = {
    installed: true,
    running: true,
    permission: 'undetermined',
    connected: false,
    // 浏览器预览没有原生侧：这里给一个固定的 Shizuku 应用版本，只为让界面上的
    // 「Shizuku 应用 · 服务端 API」两种版本都有值可显示。
    appVersion: '13.6.0',
  }
  // 浏览器预览里没有原生侧可用，这份状态**只活在内存中**（刷新即丢）。
  // 验证密码同样只存在这个变量里，绝不写进 localStorage：浏览器桥不是凭据存储。
  let accessibility = {
    enabled: false,
    whitelistEnabled: true,
    allowedPackages: [] as string[],
    alwaysAllowedPackages: [...ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES],
    passwordConfigured: false,
    automationRuntime: 'off' as AccessibilityAutomationRuntime,
  }
  let accessibilityPassword: string | undefined
  let diagnosticState: DiagnosticLogState = {
    enabled: false,
    retentionDays: DIAGNOSTIC_RETENTION_DEFAULT,
    includeHarnessLog: true,
    harnessLogAvailable: false,
    fileCount: 0,
    totalBytes: 0,
    lastEntryAtMillis: 0,
  }
  let highRiskPermissions: HighRiskPermissions = {
    enabled: false,
    categories: Object.fromEntries(
      HIGH_RISK_PERMISSION_CATEGORIES.map(category => [category, false]),
    ) as Record<HighRiskPermissionCategory, boolean>,
  }
  const progressListeners = new Set<(event: RuntimeProgress) => void>()
  const outputListeners = new Set<(event: TerminalChunk) => void>()
  const exitListeners = new Set<(event: TerminalExit) => void>()
  const sessions = new Map<string, TerminalKind>()

  const emitProgress = (): void => {
    const event: RuntimeProgress = {
      phase: state.phase,
      downloadedBytes: state.downloadedBytes,
      totalBytes: state.totalBytes,
    }
    progressListeners.forEach(listener => listener(event))
  }

  /**
   * 无障碍状态的对外快照：每次都新建数组，调用方改不到桥内部的这份状态。
   *
   * 快照里**只有那一个布尔** `passwordConfigured`，没有任何密码字段——
   * 预览环境也不给「顺手把密码读出来」留口子。
   *
   * `serviceStatus` 恒为 `off`：浏览器里**没有**无障碍服务这个进程，谎报 `connected`
   * 会让界面显示一个不存在的「已连接」。[总开关] 仍然可以按——它是本进程内的三态，
   * 按下去会改状态，但不会有任何动作发生，因为服务那一侧的判定在原生进程里。
   */
  const accessibilitySnapshot = (): AccessibilityAutomationState => ({
    enabled: accessibility.enabled,
    whitelistEnabled: accessibility.whitelistEnabled,
    allowedPackages: [...accessibility.allowedPackages],
    alwaysAllowedPackages: [...accessibility.alwaysAllowedPackages],
    passwordConfigured: accessibility.passwordConfigured,
    automationRuntime: accessibility.automationRuntime,
    serviceStatus: 'off',
  })

  /**
   * 总开关的转移规则，与原生 `AutomationControlPolicy.next` 逐字对齐。
   *
   * 刻意在预览里重写一遍而不是放宽：关闭态上按暂停仍是关闭、紧急停止一律回关闭——
   * 这两条是用户可见的语义，预览里的行为与设备上不一致会让界面问题藏到装机之后。
   */
  const nextAutomationRuntime = (
    current: AccessibilityAutomationRuntime,
    action: AccessibilityAutomationAction,
  ): AccessibilityAutomationRuntime => {
    switch (action) {
      case 'start':
      case 'resume':
        return 'running'
      case 'pause':
        return current === 'off' ? 'off' : 'paused'
      case 'emergency_stop':
        return 'off'
    }
  }

  return {
    listInstalledApplications: () => Promise.reject(new Error('应用列表仅在安卓设备上可用')),
    getAppOrientation: () => Promise.reject(new Error('应用方向仅在安卓设备上可用')),
    setAppOrientation: () => Promise.reject(new Error('应用方向仅在安卓设备上可用')),
    getNavigationBarHidden: () => Promise.resolve(false),
    setNavigationBarHidden: () => Promise.resolve(false),
    // 浏览器没有系统应用清单，也就没有「读取应用列表」这道权限：如实回答「不支持」，
    // 让选择器直接走「读取失败」，而不是显示一个浏览器里永远点不出来的授权入口。
    getInstalledApplicationsPermission: () => Promise.resolve({ supported: false, granted: true }),
    requestInstalledApplicationsPermission: () => Promise.resolve({ supported: false, granted: true }),
    getDeviceShellAccess: () => Promise.resolve({ enabled: false }),
    setDeviceShellAccess: () => Promise.reject(new Error('AI Shell 仅在安卓设备上可用')),
    managePlugins: request => {
      validatePluginRequest(request)
      if (request.operation !== 'list') return Promise.reject(new Error('浏览器预览不支持修改设备插件'))
      return Promise.resolve({ plugins: [] })
    },
    setAppLanguage: language => isLanguage(language)
      ? Promise.resolve()
      : Promise.reject(new Error('不支持的应用语言')),
    // 浏览器预览没有原生偏好：语言的唯一来源就是 localStorage，因此这里如实回答「没选过」，
    // 让语言门禁照常出现在首次打开时（而不是被一条假的原生事实跳过）。
    getAppLanguage: () => Promise.resolve({ language: 'zh-CN' as const, configured: false }),
    // 浏览器通常不允许脚本关闭非脚本打开的标签页：尽力调用 window.close()，其余由门禁锁定兜底。
    exitApp: () => {
      try {
        window.close()
      } catch {
        // 受限环境下忽略异常，由界面保持门禁锁定并提示手动关闭。
      }
      return Promise.resolve()
    },
    // 浏览器预览没有窗口装饰可染色：如实按「已接受」返回，不做假的成功提示。
    // DOM 侧的主题落地由 src/theme.ts 自己完成，不经过这条桥。
    setAppTheme: mode => mode === 'system' || mode === 'light' || mode === 'dark'
      ? Promise.resolve()
      : Promise.reject(new Error('不支持的主题模式')),
    // 浏览器里没有 DSH 访客页面，也没有能持久化主题的原生层：如实拒绝，不要假装成功。
    applyHarnessTheme: () => Promise.reject(new Error('浏览器模式下没有可同步的 DSH 页面')),
    clearHarnessTheme: () => Promise.reject(new Error('浏览器模式下没有可同步的 DSH 页面')),
    pickHarnessBackground: () => Promise.reject(new Error('浏览器模式下不能选择背景文件')),
    clearHarnessBackground: () => Promise.reject(new Error('浏览器模式下没有可同步的 DSH 页面')),
    // 开关本身与「有没有 DSH 页面」无关：浏览器预览里也要记得住上次的勾选，
    // 否则同一份设置页在两个环境里行为不一致，测试也测不出持久化。
    setHarnessSyncBackground: enabled => {
      if (typeof enabled !== 'boolean') return Promise.reject(new Error('背景同步开关只能是布尔值'))
      const state = readBackgroundState()
      return saveBackgroundState({ ...state, syncBackground: enabled })
        ? Promise.resolve()
        : Promise.reject(new Error('浏览器模式下无法保存背景同步开关'))
    },
    harnessThemeState: () => Promise.resolve(readBackgroundState()),
    getState: () => Promise.resolve({ ...state }),
    getSettings: () => {
      const saved = localStorage.getItem(SETTINGS_KEY)
      if (saved === null) return Promise.resolve({ ...currentSettings })
      try {
        const raw = JSON.parse(saved) as RuntimeSettings
        currentSettings = validateSettings(raw)
        currentSettings.configuredModelProviders.forEach(provider => configuredProviders.add(provider))
        currentSettings.configuredCustomModelProviders?.forEach(id => configuredCustomProviders.add(id))
        if (typeof raw.apiKey === 'string' && raw.apiKey.trim() !== '') volatileProviderKeys.deepseek = raw.apiKey.trim()
        currentSettings = { ...currentSettings, configuredModelProviders: MODEL_PROVIDER_IDS.filter(provider => configuredProviders.has(provider)) }
        // Browser preview storage mirrors production by retaining only masked credential state.
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(currentSettings))
        return Promise.resolve({ ...currentSettings })
      } catch {
        currentSettings = { ...DEFAULT_SETTINGS }
        return Promise.resolve({ ...currentSettings })
      }
    },
    saveSettings: settings => {
      const validated = validateSettingsUpdate(settings)
      Object.entries(validated.providerApiKeys ?? {}).forEach(([provider, key]) => {
        volatileProviderKeys[provider as ModelProviderId] = key
        configuredProviders.add(provider as ModelProviderId)
      })
      validated.clearProviderApiKeys?.forEach(provider => {
        delete volatileProviderKeys[provider]
        configuredProviders.delete(provider)
      })
      const allowedCustomIds = new Set(validated.customModelProviders?.map(provider => provider.id))
      for (const id of configuredCustomProviders) if (!allowedCustomIds.has(id)) configuredCustomProviders.delete(id)
      Object.keys(validated.customProviderApiKeys ?? {}).forEach(id => configuredCustomProviders.add(id))
      validated.clearCustomProviderApiKeys?.forEach(id => configuredCustomProviders.delete(id))
      currentSettings = validateSettings({
        ...validated,
        // The native bridge treats an omitted field as "leave unchanged" so an
        // overlay-ball menu action cannot be overwritten by an unrelated save.
        overlayBallEnabled: settings.overlayBallEnabled === undefined
          ? currentSettings.overlayBallEnabled ?? false
          : validated.overlayBallEnabled,
        // 预启动同理：与「后台保持」「悬浮球」互不相关的保存不该把它顺手关掉。
        prewarmHarness: settings.prewarmHarness === undefined
          ? currentSettings.prewarmHarness ?? false
          : validated.prewarmHarness,
        // 校验后省略表示保留原档位；显式传入 app 则收回额外的网络访问权限。
        pageNetworkAccess: validated.pageNetworkAccess ?? currentSettings.pageNetworkAccess,
        configuredModelProviders: MODEL_PROVIDER_IDS.filter(provider => configuredProviders.has(provider)),
        configuredCustomModelProviders: [...configuredCustomProviders],
      })
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(currentSettings))
      return Promise.resolve({ ...currentSettings })
    },
    install: async (source): Promise<RuntimeInstallResult> => {
      const validatedSource = source === undefined ? undefined : validateRuntimeSource(source)
      const acquisitionPhase = validatedSource === undefined || validatedSource.manifestUrl === '' ? 'preparing' : 'downloading'
      state = { ...state, phase: acquisitionPhase, downloadedBytes: 0, errorCode: undefined }
      emitProgress()
      for (const percent of [0.12, 0.31, 0.56, 0.78, 1]) {
        await new Promise(resolve => window.setTimeout(resolve, 120))
        state = { ...state, downloadedBytes: Math.round(state.totalBytes * percent) }
        emitProgress()
      }
      state = { ...state, phase: 'verifying' }
      emitProgress()
      await new Promise(resolve => window.setTimeout(resolve, 180))
      state = { ...state, phase: 'extracting' }
      emitProgress()
      for (const percent of [0.18, 0.47, 0.73, 1]) {
        await new Promise(resolve => window.setTimeout(resolve, 80))
        state = { ...state, downloadedBytes: Math.round(state.totalBytes * percent) }
        emitProgress()
      }
      state = { ...state, phase: 'ready', installedVersion: '2026.08.1', updateAvailable: false }
      emitProgress()
      // 预览里没有原生侧的会话快照能力：安装结果不带 autoSnapshot，不编造「已自动备份」的结论。
      return {}
    },
    repairRuntime: async (): Promise<RuntimeInstallResult> => {
      await new Promise(resolve => window.setTimeout(resolve, 120))
      state = { ...state, phase: 'ready', updateAvailable: false }
      emitProgress()
      return {}
    },
    startHarness: () => {
      state = { ...state, phase: 'running', harnessUrl: 'http://127.0.0.1:3080/' }
      return Promise.resolve({ ...state })
    },
    openHarness: (sessionId?: string) => {
      if (state.phase !== 'running' || state.harnessUrl === undefined) throw new Error('Harness 尚未运行')
      const url = new URL(state.harnessUrl)
      if (sessionId) url.searchParams.set('sessionId', sessionId)
      window.open(url.toString(), '_blank', 'noopener,noreferrer')
      return Promise.resolve()
    },
    openHarnessExternal: () => {
      if (state.phase !== 'running' || state.harnessUrl === undefined) throw new Error('Harness 尚未运行')
      const url = new URL(state.harnessUrl)
      url.pathname = '/__dsh/browser'
      url.hash = '#token=' + 'A'.repeat(43)
      window.open(url.toString(), '_blank', 'noopener,noreferrer')
      return Promise.resolve()
    },
    // 浏览器预览没有系统浏览器选择器；返回空清单，界面据此隐藏「打开方式」。
    getExternalBrowsers: () => Promise.resolve({ browsers: [], selected: null }),
    setExternalBrowser: () => Promise.resolve(),
    stopRuntime: () => {
      state = { ...state, phase: state.installedVersion === undefined ? 'not-installed' : 'ready', harnessUrl: undefined }
      return Promise.resolve({ ...state })
    },
    reset: confirmation => {
      if (confirmation !== 'RESET_RUNTIME') throw new Error('重置确认无效')
      state = {
        phase: 'not-installed',
        architecture: state.architecture,
        updateAvailable: false,
        downloadedBytes: 0,
        totalBytes: state.totalBytes,
        runnerAvailable: state.runnerAvailable,
      }
      return Promise.resolve({ ...state })
    },
    createTerminal: (kind, columns, rows) => {
      if (kind === 'device' && shizuku.permission !== 'granted') throw new Error('需要 Shizuku 授权')
      const sessionId = crypto.randomUUID()
      sessions.set(sessionId, kind)
      window.setTimeout(() => {
        const prefix = kind === 'ubuntu' ? 'ubuntu@dsh:/workspace$ ' : 'shell@android:/ $ '
        outputListeners.forEach(listener => listener({
          sessionId,
          dataBase64: btoa(String.fromCharCode(...encoder.encode(`\r\n${prefix}`))),
        }))
      }, 40)
      void columns
      void rows
      return Promise.resolve({ sessionId })
    },
    writeTerminal: (sessionId, dataBase64) => {
      if (!sessions.has(sessionId)) throw new Error('终端会话不存在')
      const bytes = Uint8Array.from(atob(dataBase64), char => char.charCodeAt(0))
      const input = decoder.decode(bytes)
      const output = input === '\r' ? '\r\n' : input
      outputListeners.forEach(listener => listener({
        sessionId,
        dataBase64: btoa(String.fromCharCode(...encoder.encode(output))),
      }))
      return Promise.resolve()
    },
    resizeTerminal: () => Promise.resolve(),
    closeTerminal: sessionId => {
      if (sessions.delete(sessionId)) exitListeners.forEach(listener => listener({ sessionId, exitCode: 0 }))
      return Promise.resolve()
    },
    execDeviceCommand: (sessionId, command, param) => {
      assertSessionId(sessionId)
      validateDeviceCommand(command)
      validateDeviceCommandParam(param)
      // 浏览器预览环境没有真实设备 Shell：按失败返回（fail-closed）。
      return Promise.resolve({ ok: false, exitCode: -1, text: '', truncated: false })
    },
    getShizukuState: () => Promise.resolve({ ...shizuku }),
    requestShizukuPermission: () => {
      shizuku = { ...shizuku, permission: 'granted', connected: true }
      return Promise.resolve({ ...shizuku })
    },
    connectShizuku: () => {
      if (shizuku.permission === 'granted') shizuku = { ...shizuku, connected: true }
      return Promise.resolve({ ...shizuku })
    },
    openShizuku: () => Promise.resolve(),
    getAccessibilityAutomationState: (): Promise<AccessibilityAutomationState> => Promise.resolve(accessibilitySnapshot()),
    // 白名单的修改必须带验证密码（与原生侧同一语义）；未设置密码时放行。
    setAccessibilityAutomationPackages: (packages: string[], password?: string, whitelistEnabled?: boolean): Promise<AccessibilityAutomationState> => {
      if (whitelistEnabled !== undefined && typeof whitelistEnabled !== 'boolean') {
        return Promise.reject(new Error('无障碍白名单开关格式无效'))
      }
      if (!Array.isArray(packages) ||
          packages.some(value => typeof value !== 'string' || !PACKAGE_NAME_PATTERN.test(value))) {
        return Promise.reject(new Error('无障碍白名单格式无效'))
      }
      // 已设置密码却没带、或带错：**明确拒绝**，不谎报成功（预览环境也不能假装改成功了）。
      if (accessibility.passwordConfigured) {
        if (password === undefined) return Promise.reject(new Error('需要验证密码'))
        const validated = validateAccessibilityPasswordInput(password, '验证密码')
        if (validated !== accessibilityPassword) return Promise.reject(new Error('验证密码不正确'))
      } else if (password !== undefined) {
        // 未设置密码时也允许带密码（用户在界面上可能刚设过）：照样按格式校验，只是不做比对。
        validateAccessibilityPasswordInput(password, '验证密码')
      }
      // 自动项：无论用户传什么都在结果里，且排在前面（原生侧返回的有效白名单就是这个形态）。
      accessibility = {
        ...accessibility,
        whitelistEnabled: whitelistEnabled ?? accessibility.whitelistEnabled,
        allowedPackages: [...new Set([...ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES, ...packages])],
      }
      return Promise.resolve(accessibilitySnapshot())
    },
    setAccessibilityPassword: (password: string, currentPassword?: string): Promise<AccessibilityAutomationState> => {
      const next = validateAccessibilityPasswordInput(password, '验证密码')
      if (accessibility.passwordConfigured) {
        if (currentPassword === undefined) return Promise.reject(new Error('需要当前验证密码'))
        const current = validateAccessibilityPasswordInput(currentPassword, '当前验证密码')
        if (current !== accessibilityPassword) return Promise.reject(new Error('当前验证密码不正确'))
      }
      accessibilityPassword = next
      accessibility = { ...accessibility, passwordConfigured: true }
      return Promise.resolve(accessibilitySnapshot())
    },
    clearAccessibilityPassword: (currentPassword: string): Promise<AccessibilityAutomationState> => {
      if (!accessibility.passwordConfigured) return Promise.reject(new Error('尚未设置验证密码'))
      const current = validateAccessibilityPasswordInput(currentPassword, '当前验证密码')
      if (current !== accessibilityPassword) return Promise.reject(new Error('当前验证密码不正确'))
      // 只清密码，**白名单原样保留**——用户要清掉的是那串数字，不是自己配好的目标清单。
      accessibilityPassword = undefined
      accessibility = { ...accessibility, passwordConfigured: false }
      return Promise.resolve(accessibilitySnapshot())
    },
    // 浏览器预览没有系统生物识别 / 锁屏：如实拒绝，不谎报「重置成功」。
    resetAccessibilityPasswordWithBiometric: (): Promise<AccessibilityAutomationState> =>
      Promise.reject(new Error('浏览器预览不支持系统生物识别验证')),
    // 总开关在预览里可以按：它只是本进程内的三态，用来把界面状态机跑通。
    // 但**不会**有任何动作发生，也不会把 serviceStatus 改成 connected（见 accessibilitySnapshot 注释）。
    setAccessibilityAutomationRuntime: (action: AccessibilityAutomationAction): Promise<AccessibilityAutomationState> => {
      // 未知动作名必须以**被拒绝的 Promise** 回去：桥的契约是 Promise，同步抛出会绕过调用方的失败分支。
      let validated: AccessibilityAutomationAction
      try {
        validated = assertAccessibilityAutomationAction(action)
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
      accessibility = {
        ...accessibility,
        automationRuntime: nextAutomationRuntime(accessibility.automationRuntime, validated),
      }
      return Promise.resolve(accessibilitySnapshot())
    },
    /*
     * 运行记录来自无障碍服务进程，浏览器里没有这个进程：如实回「没连上 + 空列表」，而不是
     * 造几条假记录（那会让界面看上去验证过了，装机后却是空的）。
     * `limit` 回与原生相同的上限，`dropped` 为 0——预览里没丢过任何东西，因为压根没收过。
     */
    getAccessibilityAutomationRuns: (packageName?: string): Promise<AccessibilityAutomationRuns> => {
      if (packageName !== undefined) return Promise.reject(new Error('浏览器预览不支持按应用查询自动化运行记录'))
      return Promise.resolve({ connected: false, limit: 50, dropped: 0, runs: [], blocked: [] })
    },
    listAccessibilityAutomationPackages: () => {
      const candidates = accessibility.allowedPackages
        .filter(name => !accessibility.alwaysAllowedPackages.includes(name))
        .sort()
      return Promise.resolve({
        packages: candidates,
        rulePackages: [],
        workflowPackages: [],
        activeVirtualScreenPackage: null,
      })
    },
    listAutomationWorkflows: options => Promise.resolve().then(() => {
      if (options?.packageName !== undefined) assertAccessibilityPackageName(options.packageName)
      throw new Error('浏览器预览没有自动化工作流存储')
    }),
    getAutomationWorkflow: ({ workflowId }) => Promise.resolve().then(() => {
      assertWorkflowId(workflowId)
      throw new Error('浏览器预览没有自动化工作流存储')
    }),
    saveAutomationWorkflow: ({ mode, workflow }) => Promise.resolve().then(() => {
      assertWorkflowWriteMode(mode)
      assertAutomationWorkflowInput(workflow)
      throw new Error('浏览器预览不支持保存自动化工作流')
    }),
    deleteAutomationWorkflow: ({ workflowId }) => Promise.resolve().then(() => {
      assertWorkflowId(workflowId)
      throw new Error('浏览器预览不支持删除自动化工作流')
    }),
    listAutomationWorkflowRevisions: () => Promise.reject(new Error('浏览器预览不支持工作流修订操作')),
    rollbackAutomationWorkflowRevision: () => Promise.reject(new Error('浏览器预览不支持工作流修订操作')),
    resolveAutomationWorkflowPatch: () => Promise.reject(new Error('浏览器预览不支持工作流修订操作')),
    revertAutomationWorkflowPatch: () => Promise.reject(new Error('浏览器预览不支持工作流修订操作')),
    getAutomationAppQueue: () => Promise.reject(new Error('浏览器预览不支持应用自动化队列操作')),
    saveAutomationAppQueue: () => Promise.reject(new Error('浏览器预览不支持应用自动化队列操作')),
    runAutomationAppQueue: () => Promise.reject(new Error('浏览器预览不支持应用自动化队列操作')),
    skipAutomationQueueCurrent: () => Promise.reject(new Error('浏览器预览不支持应用自动化队列操作')),
  listMaaPackages: () => Promise.resolve({ packages: [] }),
  getMaaPackageDetail: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  saveMaaPackageState: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  deleteMaaPackage: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  importMaaPackageZip: () => Promise.reject(new Error('浏览器预览不支持导入 MAA 资源包')),
  importMaaPackageInbox: () => Promise.reject(new Error('浏览器预览不支持导入 MAA 资源包')),
  runMaaTask: () => Promise.reject(new Error('浏览器预览不支持执行 MAA 资源包')),
  preflightMultiAppBatch: () => Promise.resolve({ ok: false, issues: [], mainScreenPackages: [] }),
  runMultiAppBatch: () => Promise.reject(new Error('浏览器预览不支持多应用批跑')),
  pauseMaaAutomation: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  resumeMaaAutomation: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  stopMaaAutomation: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  skipMaaAutomation: () => Promise.reject(new Error('浏览器预览不支持 MAA 资源包')),
  getMaaRunState: () => Promise.resolve({ active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] }),
  listMaaRunHistory: () => Promise.resolve({ runs: [] }),
  getMaaRunHistory: () => Promise.reject(new Error('浏览器预览不支持 MAA 运行历史')),
  getMaaFailureFrame: () => Promise.reject(new Error('浏览器预览不支持 MAA 失败现场')),
  setVirtualScreenSurfaceHost: options => Promise.resolve({ host: options.host, pauseInlinePreview: options.host !== 'inline', overlayVisible: options.host === 'overlay' }),
  checkVirtualScreenConflict: () => Promise.resolve({ conflict: null }),
    previewWorkflowTemplate: () => Promise.reject(new Error('浏览器预览没有工作流模板')),
    automationWorkflowDraft: () => Promise.reject(new Error('浏览器预览不支持副屏代录')),
    captureVirtualScreenStaticFrame: () => Promise.reject(new Error('浏览器预览不支持副屏画布操作')),
    cropVirtualScreenTemplate: () => Promise.reject(new Error('浏览器预览不支持副屏画布操作')),
    stepVirtualScreenCanvasAction: () => Promise.reject(new Error('浏览器预览不支持副屏画布操作')),
    startVirtualScreenRecording: options => Promise.resolve().then(() => {
      assertStartVirtualScreenRecordingOptions(options)
      throw new Error('副屏操作录制需要 Android 10 以上设备与 Shizuku')
    }),
    stopVirtualScreenRecording: options => Promise.resolve().then(() => {
      assertStopVirtualScreenRecordingOptions(options)
      throw new Error('副屏操作录制需要 Android 10 以上设备与 Shizuku')
    }),
    getVirtualScreenRecordingState: () => Promise.reject(new Error('副屏操作录制需要 Android 10 以上设备与 Shizuku')),
    runAutomationWorkflow: options => Promise.resolve().then(() => {
      assertRunAutomationWorkflowOptions(options)
      throw new Error('浏览器预览不支持执行自动化工作流')
    }),
    pauseAutomationWorkflow: () => Promise.reject(new Error('浏览器预览不支持控制自动化工作流')),
    resumeAutomationWorkflow: () => Promise.reject(new Error('浏览器预览不支持控制自动化工作流')),
    stopAutomationWorkflow: () => Promise.reject(new Error('浏览器预览不支持控制自动化工作流')),
    getAutomationWorkflowRunState: () => Promise.reject(new Error('浏览器预览不支持读取工作流执行状态')),
    /*
     * 规则存储在 Android 侧的偏好文件里，浏览器预览没有对应物：如实拒绝，**不**回一份空列表——
     * 「0 条规则」会被界面显示成「你还没有规则」，而真相是「这里读不到任何规则」。
     * 也不在这里放一份内存规则：预览里能开关的规则到真机上并不存在，那是最容易误导人的假成功。
     */
    getAccessibilityAutomationRules: (packageName: string): Promise<AccessibilityAutomationRules> => {
      // 入参自检与「没有存储」都必须走被拒绝的 Promise：同步抛出会绕过调用方的失败分支
      // （界面拿不到 `failed` 状态，只会看到一个没反应的按钮）。
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(packageName)
        throw new Error('浏览器预览没有无障碍规则存储')
      })
    },
    /*
     * 读一条规则的全文：预览里同样没有存储，如实拒绝。**不回一份空规则**——
     * 空规则预填进表单，用户点一次保存就等于把真机上那条规则的正文整条清掉。
     */
    getAccessibilityAutomationRule: (options: {
      packageName: string
      ruleId: string
    }): Promise<AccessibilityAutomationRuleDetail> => {
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(options.packageName)
        assertAccessibilityRuleId(options.ruleId)
        throw new Error('浏览器预览没有无障碍规则存储')
      })
    },
    // 浏览器没有原生匹配器，不能把预览伪装成一次真实判定。
    testAccessibilityAutomationRule: options => Promise.resolve().then(() => {
      assertAutomationMatchRequest(options)
      return { code: 'UNAVAILABLE' as const }
    }),
    setAccessibilityAutomationRuleEnabled: (options: {
      packageName: string
      ruleId: string
      enabled: boolean
    }): Promise<AccessibilityAutomationRules> => {
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(options.packageName)
        assertAccessibilityRuleId(options.ruleId)
        assertBooleanFlag(options.enabled, '规则启用状态')
        throw new Error('浏览器预览不能修改无障碍规则')
      })
    },
    /*
     * 新建 / 改写与删除同样没有对应物，也**不假装成功**：预览里「保存成功」而真机上没有这条规则，
     * 是最容易让人以为已经配好的假象。入参自检照旧走被拒绝的 Promise（同步抛出会绕过失败分支）。
     */
    saveAccessibilityAutomationRule: (options: {
      packageName: string
      mode: AccessibilityAutomationRuleWriteMode
      rule: AccessibilityAutomationRuleInput
    }): Promise<AccessibilityAutomationRules> => {
      return Promise.resolve().then(() => {
        const owner = assertAccessibilityPackageName(options.packageName)
        assertAccessibilityRuleWriteMode(options.mode)
        assertAccessibilityAutomationRuleInput(options.rule, owner)
        throw new Error('浏览器预览不能修改无障碍规则')
      })
    },
    deleteAccessibilityAutomationRule: (options: {
      packageName: string
      ruleId: string
    }): Promise<AccessibilityAutomationRules> => {
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(options.packageName)
        assertAccessibilityRuleId(options.ruleId)
        throw new Error('浏览器预览不能修改无障碍规则')
      })
    },
    /*
     * 每应用参数（暂停开关 + 默认值）同样存在 Android 侧的偏好文件里。读**不**回一份默认值：
     * 「已暂停：关、上限 1」看起来像真读了，用户在这里点保存就是拿预览里的假数字覆盖真机。
     */
    getAccessibilityAutomationAppConfig: (options: {
      packageName: string
    }): Promise<AccessibilityAutomationAppConfigDetail> => {
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(options.packageName)
        throw new Error('浏览器预览没有每应用自动化参数')
      })
    },
    setAccessibilityAutomationAppConfig: (options: {
      packageName: string
      paused: boolean
      defaultMaxActions: number
      defaultActionCoolDownMs: number
      defaultMatchDelayMs: number
    }): Promise<AccessibilityAutomationAppConfigDetail> => {
      return Promise.resolve().then(() => {
        assertAccessibilityPackageName(options.packageName)
        assertAccessibilityAutomationAppConfigInput({
          paused: options.paused,
          defaultMaxActions: options.defaultMaxActions,
          defaultActionCoolDownMs: options.defaultActionCoolDownMs,
          defaultMatchDelayMs: options.defaultMatchDelayMs,
        })
        throw new Error('浏览器预览不能修改每应用自动化参数')
      })
    },
    openAccessibilitySettings: () => Promise.reject(new Error('浏览器预览不支持打开系统无障碍设置')),
    openVirtualScreen: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    /*
     * 副屏的设置与状态在浏览器预览里**没有对应物**：虚拟显示器、取帧读数、副屏前台应用
     * 都只有 Android 上存在，因此这四条一律如实拒绝。
     *
     * 刻意不返回一份「看起来正常」的默认设置（档位 60 FPS、方向自动、未运行）：
     * 那会让界面把「这里根本没有副屏」显示成「已读取，只是没启动」，
     * 用户接着点启动、再收到一个说不清原因的成功或失败。
     */
    getVirtualScreenSettings: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    setVirtualScreenSettings: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    startVirtualScreen: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    stopVirtualScreen: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    getVirtualScreenState: () => Promise.reject(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    // 浏览器预览没有 Android 前台服务：如实报告未运行，避免误导保活预期。
    getKeepAliveState: (): Promise<KeepAliveState> => Promise.resolve({
      keepRuntimeInBackground: currentSettings.keepRuntimeInBackground === true,
      foregroundServiceActive: false,
      notificationPermission: 'unsupported',
      promotedNotificationPermission: 'unsupported',
      deviceShellReady: shizuku.installed && shizuku.running && shizuku.permission === 'granted',
      reconnectRequired: false,
      lastIntent: state.phase === 'running' ? 'running' : 'stopped',
    }),
    requestNotificationPermission: () => Promise.resolve({ granted: false, supported: false }),
    // 浏览器里没有可跳转的系统设置页；静默无操作，不抛错以免打断预览。
    openNotificationSettings: (): Promise<void> => Promise.resolve(),
    openPromotedNotificationSettings: (): Promise<void> => Promise.resolve(),
    openApplicationSettings: (): Promise<void> => Promise.resolve(),
    getSystemAssistantState: () => Promise.resolve('browser' as const),
    openSystemAssistantSettings: () => Promise.reject(new Error('系统智能助理仅在安卓设备上可用')),
    // 浏览器预览没有系统悬浮窗：始终报告未开启且无权限，界面据此隐藏入口。
    getOverlayBallState: (): Promise<OverlayBallState> => Promise.resolve({
      enabled: false,
      canDrawOverlays: false,
      serviceActive: false,
      edgeStyle: 'whale-peek',
      ballSize: 'standard',
      completionMode: 'whale-line',
    }),
    setOverlayBallEnabled: () => Promise.reject(new Error('悬浮球仅在安卓设备上可用')),
    setOverlayBallAppearance: () => Promise.reject(new Error('悬浮球仅在安卓设备上可用')),
    // 浏览器里没有可跳转的系统设置页；静默无操作，不抛错以免打断预览。
    openOverlaySettings: (): Promise<void> => Promise.resolve(),
    /**
     * 浏览器预览没有 Android 的公共存储与 PRoot 访客：投递区**如实报不可用**。
     *
     * 刻意不走「编造一份可用的状态」这条捷径：路径是文档里的固定路径，
     * 但 `available` 恒为 false、计数恒为 0，界面因此只会显示「不支持」而不会给出可点的按钮。
     * 授权档位按「系统不存在这一档」上报（`unsupported` / T0），因为浏览器里确实没有
     * 「所有文件访问」这个权限可授予。
     */
    getMailboxState: (): Promise<MailboxState> => Promise.resolve({
      availability: 'unsupported',
      level: 'T0',
      available: false,
      supported: false,
      granted: false,
      inboxPath: `${BROWSER_MAILBOX_ROOT}/inbox`,
      outboxPath: `${BROWSER_MAILBOX_ROOT}/outbox`,
      guestInboxPath: '/mnt/inbox',
      guestOutboxPath: '/mnt/outbox',
      inboxFileCount: 0,
      inboxTars: [],
      exportTarName: 'dsh-workspace.tar',
      exportManifestName: 'dsh-workspace.manifest.json',
      importDirectory: 'mailbox-import',
    }),
    getMailboxDirectory: (root: MailboxRoot, subdirectory?: string): Promise<MailboxDirectoryState> => {
      if (root !== 'inbox' && root !== 'outbox') throw new Error('投递区根目录格式无效')
      assertMailboxSubdirectory(subdirectory)
      return Promise.reject(new Error('浏览器预览不支持浏览投递区'))
    },
    createMailboxFolder: (root: MailboxRoot, subdirectory: string): Promise<MailboxDirectoryState> => {
      if (root !== 'inbox' && root !== 'outbox') throw new Error('投递区根目录格式无效')
      assertMailboxSubdirectory(subdirectory)
      return Promise.reject(new Error('浏览器预览不支持创建投递区目录'))
    },
    // 浏览器模式下没有共享目录：白名单（`/mnt/user/<序号>`）只存在于设备上。
    // 明确拒绝，而不是回一份空快照——空快照会被界面显示成「这个目录是空的」。
    getStorageDirectory: (): Promise<StorageDirectoryState> =>
      Promise.reject(new Error('浏览器模式下没有共享目录')),
    createStorageFolder: (): Promise<StorageDirectoryState> =>
      Promise.reject(new Error('浏览器模式下没有共享目录')),
    getStorageAccessState: (): Promise<StorageAccessState> => Promise.resolve({
      mediaGranted: false,
      allFilesGranted: false,
      allFilesSupported: false,
      sdkInt: 0,
    }),
    // 浏览器里没有可申请的 Android 权限：不弹任何东西，也不假装已授权。
    requestMediaPermission: () => Promise.resolve({ granted: false }),
    openAllFilesAccessSettings: () => Promise.resolve({ supported: false, granted: false }),
    // 没有真实文件系统可搬运：明确拒绝，不编造条目数与摘要。
    listMailboxSessionFiles: () => Promise.reject(new Error('浏览器预览无法读取设备上的会话文件')),
    readManagedTextFile: () => Promise.reject(new Error('浏览器预览无法读取设备上的文件')),
    writeManagedTextFile: () => Promise.reject(new Error('浏览器预览无法修改设备上的文件')),
    replaceManagedFile: () => Promise.reject(new Error('浏览器预览无法替换设备上的文件')),
    listManagedFiles: (_root, path) => Promise.resolve({ ...(path ? { path } : {}), entries: [], truncated: false }),
    mutateManagedFiles: () => Promise.reject(new Error('浏览器预览无法修改设备上的文件')),
    uploadManagedFile: () => Promise.reject(new Error('浏览器预览无法上传到设备')),
    managedFileAction: () => Promise.reject(new Error('浏览器预览无法打开设备上的文件')),
    importMailbox: options => {
      assertStorageGuestPath(options?.guestPath)
      assertMailboxSubdirectory(options?.sourceDirectory)
      if (options?.root !== undefined && options.root !== 'inbox' && options.root !== 'outbox') {
        throw new Error('投递区根目录格式无效')
      }
      return Promise.reject(new Error('浏览器预览不支持导入投递区'))
    },
    exportMailbox: (subdirectory, destinationDirectory, targetLocation) => {
      assertMailboxSubdirectory(subdirectory)
      assertMailboxSubdirectory(destinationDirectory)
      assertStorageGuestPath(targetLocation?.guestPath)
      if (targetLocation?.root !== undefined && targetLocation.root !== 'inbox' && targetLocation.root !== 'outbox') {
        throw new Error('投递区根目录格式无效')
      }
      return Promise.reject(new Error('浏览器预览不支持导出投递区'))
    },
    /**
     * 浏览器预览没有 Android 的共享存储、没有 SAF 选择器，也没有 PRoot 访客：
     * 目录白名单**如实报不可用**（空列表 + `supported`/`granted` 全 false）。
     *
     * 与投递区同一口径：不编造一份「看起来能用」的状态。上限照实回传 8 —— 它是文档里的固定值，
     * 界面据此显示「0/8」而不是把上限也藏起来。
     */
    getStorageDirs: (): Promise<StorageDirsState> => Promise.resolve({
      entries: [],
      maxDirectories: MAX_STORAGE_DIRECTORIES,
      count: 0,
      supported: false,
      granted: false,
      level: 'T0',
      active: false,
    }),
    // 浏览器里没有可弹的目录选择器：明确拒绝，不假装加了一条。
    addStorageDirectory: () => Promise.reject(new Error('浏览器预览不支持选择存储目录')),
    removeStorageDirectory: path => {
      assertStorageDirPath(path)
      return Promise.reject(new Error('浏览器预览不支持移除存储目录'))
    },
    // 浏览器预览里没有访客进程，也就没有可读的输出尾部：如实返回不可用，不编造内容。
    getHarnessLog: (options): Promise<HarnessLog> => Promise.resolve({
      available: false,
      text: '',
      maxBytes: options?.maxBytes === 64 * 1024 || options?.maxBytes === 256 * 1024 ? options.maxBytes : 8 * 1024,
    }),
    // 浏览器预览没有访客运行时，也就没有可自检的链路：如实拒绝，不编造一份「全部正常」的结果。
    runRuntimeSelfCheck: (operation: SelfCheckOperation): Promise<SelfCheckReport> => {
      validateSelfCheckOperation(operation)
      return Promise.reject(new Error('浏览器预览不支持运行时自检'))
    },
    // 浏览器预览里没有访客运行时，也就没有版本槽可列出或切换：如实拒绝，不编造版本列表。
    getRuntimeVersions: (): Promise<RuntimeVersionsState> => Promise.reject(new Error('浏览器预览不支持运行时版本管理')),
    switchRuntimeVersion: (target): Promise<RuntimeVersionsState> => {
      assertRuntimeVersionSwitchTarget(target)
      return Promise.reject(new Error('浏览器预览不支持运行时版本管理'))
    },
    deleteRuntimeVersion: (target): Promise<RuntimeVersionsState> => {
      assertRuntimeVersionDeleteTarget(target)
      return Promise.reject(new Error('浏览器预览不支持运行时版本管理'))
    },
    // 预览里没有版本库，也就没有「锁一个归档」这回事：先校验取值（和原生侧同一套判据），
    // 再如实拒绝，而不是回一个空的版本列表假装已经锁上。
    setRuntimeVersionPinned: (target, pinned): Promise<RuntimeVersionsState> => {
      assertRuntimeVersionPinTarget(target)
      assertBooleanFlag(pinned, '版本库锁定状态')
      return Promise.reject(new Error('浏览器预览不支持运行时版本管理'))
    },
    // 预览里既没有运行时目录，也谈不上「残留」：如实拒绝，不编造「0 份 0 字节」——
    // 那会被界面显示成「没有可回收的残留」，等于把「做不到」说成「确认干净」。
    getRuntimeResidue: (): Promise<RuntimeResidueState> => Promise.reject(new Error('浏览器预览不支持运行时占用盘点')),
    cleanRuntimeResidue: (): Promise<RuntimeResidueCleanupState> => Promise.reject(new Error('浏览器预览不支持运行时残留清理')),
    // 分级清理同理：预览里没有 `cacheDir`，也没有插件账本（`installed-lock.json` 在应用私有目录里）。
    // 三条一律如实拒绝，**不要**回「0 项、0 字节」——那会被显示成「已经干净了」，等于把做不到说成确认干净。
    getRuntimeCleanupState: (): Promise<RuntimeCleanupState> =>
      Promise.reject(new Error('浏览器预览不支持数据占用盘点')),
    clearRuntimeCache: (): Promise<RuntimeCleanupOutcome> =>
      Promise.reject(new Error('浏览器预览不支持缓存清理')),
    // 逐包清理同样先自检入参（与原生版同一把尺子），再如实拒绝：形状不合法的串不该在这里
    // 被说成「预览不支持」，那是两件不同的事——一个是用户输入错了，一个是这里做不到。
    purgePluginData: (options?: { packageName?: string }): Promise<RuntimeCleanupOutcome> =>
      Promise.resolve()
        .then(() => validatePluginCleanupRequest(options))
        .then(() => {
          throw new Error('浏览器预览不支持插件数据清理')
        }),
    // 能力清单在预览里同样是「查不到」，**不要**回一份全 ready 的假清单：那会让界面与 AI
    // 以为这台机器上 Shizuku、无障碍、副屏全都可用，然后照着这个前提去点。
    // 如实拒绝 ⇒ 界面显示「读不到能力清单」，不编造任何一项的现状。
    getDeviceCapabilities: (): Promise<DeviceCapabilityReport> =>
      Promise.reject(new Error('浏览器预览不支持设备能力查询')),
    // 根通道是内核级能力：预览里没有 `su`、没有 KernelSU、也没有命名空间可隔离。
    // 两条都如实拒绝，**不要**回 `{ enabled: false, usable: false, ... }`——那会被显示成
    // 「用户没开这个开关」，而真实情况是「这里根本做不到」，两者对用户的下一步完全不同。
    getRootEngineStatus: (): Promise<RootEngineStatus> =>
      Promise.reject(new Error('浏览器预览不支持根通道状态查询')),
    setRootEngineMode: (): Promise<RootEngineStatus> =>
      Promise.reject(new Error('浏览器预览不支持根通道模式')),
    setRootEngineEnabled: (): Promise<RootEngineStatus> =>
      Promise.reject(new Error('浏览器预览不支持根通道开关')),
    requestDevicePowerAction: () =>
      Promise.reject(new Error('浏览器预览不支持设备电源操作')),
    getHighRiskPermissions: (): Promise<HighRiskPermissions> =>
      Promise.resolve({
        enabled: highRiskPermissions.enabled,
        categories: { ...highRiskPermissions.categories },
      }),
    setHighRiskPermissions: (update: HighRiskPermissionsUpdate): Promise<HighRiskPermissions> =>
      Promise.resolve().then(() => {
        const validated = validateHighRiskPermissionsUpdate(update)
        highRiskPermissions = {
          enabled: validated.enabled ?? highRiskPermissions.enabled,
          categories: {
            ...highRiskPermissions.categories,
            ...(validated.categories ?? {}),
          },
        }
        return {
          enabled: highRiskPermissions.enabled,
          categories: { ...highRiskPermissions.categories },
        }
      }),
    // 任务台账活在无障碍服务进程里，预览里没有那个进程，也没有可取消的任务：两条都如实拒绝。
    // **不要**回 `{ connected: false, task: null }`——界面得能区分「预览做不到」与「服务没连上」，
    // 后者在真机上是有意义的状态（提示去开服务），前者提示了也没用。
    getAutomationTaskState: (): Promise<AutomationTaskState> =>
      Promise.reject(new Error('浏览器预览不支持任务台账')),
    cancelAutomationTask: (): Promise<AutomationTaskState> =>
      Promise.reject(new Error('浏览器预览不支持取消任务')),
    // 会话工作区在预览里没有原生侧那条只读通道：如实拒绝，让界面显示「读不到会话列表」+
    // 一句诚实说明。**不要**返回 `{ status: 'ready', sessions: [] }`——那会显示成「暂无会话」，
    // 等于把「读不到」编造成「确认没有」。
    listSessions: (): Promise<RuntimeSessionListResult> =>
      Promise.reject(new Error('浏览器模式下没有运行时会话列表')),
    // 预览里没有原生侧的会话目录：明确拒绝，不假装删掉了什么。返回 {deleted:false} 也不行——
    // 界面会把一次「没做」显示成「做过了但不成功」，同样不诚实。
    deleteSession: (): Promise<RuntimeSessionDeleteResult> =>
      Promise.reject(new Error('浏览器模式下不能删除运行时会话')),
    // 预览里没有原生侧的会话快照能力：四条一律如实拒绝。
    // **不要**返回空状态对象——那会让界面显示成「还没有快照」，等于编造一次成功。
    getRuntimeSessionSnapshotState: (): Promise<RuntimeSessionSnapshotState> =>
      Promise.reject(new Error('浏览器模式下没有运行时会话快照')),
    createRuntimeSessionSnapshot: (): Promise<RuntimeSessionSnapshotState> =>
      Promise.reject(new Error('浏览器模式下不能创建运行时会话快照')),
    restoreRuntimeSessionSnapshot: (): Promise<RuntimeSessionSnapshotRestoreResult> =>
      Promise.reject(new Error('浏览器模式下不能恢复运行时会话快照')),
    deleteRuntimeSessionSnapshot: (): Promise<RuntimeSessionSnapshotState> =>
      Promise.reject(new Error('浏览器模式下不能删除运行时会话快照')),
    // 数据保留：预览里没有暂存目录，也没有工作区；三条一律如实拒绝，
    // **不要**回空列表——那会被显示成「没有待处理数据」，等于编造一次确认。
    getPreserveState: (): Promise<PreserveState> =>
      Promise.reject(new Error('浏览器模式下没有运行时数据保留状态')),
    recoverPreserveItems: (): Promise<PreserveRecoverResult> =>
      Promise.reject(new Error('浏览器模式下不能取回更新时保留的数据')),
    discardPreserveItems: (): Promise<PreserveDiscardResult> =>
      Promise.reject(new Error('浏览器模式下不能删除待处理的数据副本')),
    // 浏览器预览里没有原生侧的更新渠道，也没有可下载安装的 APK：如实拒绝，
    // 不编造版本列表或更新状态，否则界面会把「预览里的假版本」当成真能装的东西。
    listHarnessReleases: () => Promise.reject(new Error('浏览器模式下没有 Harness 版本目录')),
    manageHarnessVersions: () => Promise.reject(new Error('浏览器模式下不能管理 Harness 版本')),
    listRuntimeReleases: (): Promise<RuntimeReleaseList> => Promise.reject(new Error('浏览器模式下没有更新渠道')),
    checkRuntimeUpdate: (): Promise<RuntimeReleaseList> => Promise.resolve({ entries: [] }),
    downloadRuntimeRelease: (): Promise<void> => Promise.reject(new Error('浏览器模式下不能下载运行时')),
    getAppUpdateLocalState: (): Promise<AppUpdateState> =>
      Promise.reject(new Error('浏览器模式下没有应用更新')),
    getAppUpdateState: (forceRefresh = false): Promise<AppUpdateState> => {
      if (typeof forceRefresh !== 'boolean') return Promise.reject(new Error('应用更新刷新参数无效'))
      return Promise.reject(new Error('浏览器模式下没有应用更新'))
    },
    setAppUpdateChannel: (channel: AppUpdateChannel): Promise<AppUpdateState> => {
      if (channel !== 'stable' && channel !== 'beta') return Promise.reject(new Error('应用更新频道参数无效'))
      return Promise.reject(new Error('浏览器模式下没有应用更新'))
    },
    downloadAppUpdate: (): Promise<void> => Promise.reject(new Error('浏览器模式下不能下载安装包')),
    installAppUpdate: (): Promise<void> => Promise.reject(new Error('浏览器模式下不能安装应用')),
    openAppUpdateInstallSettings: (): Promise<void> => Promise.reject(new Error('浏览器模式下不能打开安装授权页面')),
    getAppUpdateInstallPermission: (): Promise<AppUpdateInstallPermission> => Promise.resolve({ granted: false }),
    // 浏览器预览没有原生诊断日志：保持关闭且不可导出，避免给出「已经采集到东西」的错觉。
    getDiagnosticLogState: (): Promise<DiagnosticLogState> => Promise.resolve({
      ...diagnosticState,
      incidentLogAvailable: getClientIncidentCount() > 0,
    }),
    // 同理，预览里没有可查看的正文；返回空窗口而不是编造几条假记录。
    readDiagnosticLog: (options): Promise<DiagnosticLogText> => Promise.resolve({
      text: '',
      maxBytes: options?.maxBytes === 256 * 1024 ? 256 * 1024 : 64 * 1024,
      totalBytes: diagnosticState.totalBytes,
      truncated: false,
    }),
    readIncidentLog: (options): Promise<DiagnosticLogText> => {
      const maxBytes = options?.maxBytes === 256 * 1024 ? 256 * 1024 : 64 * 1024
      const fullText = formatClientIncidentsText(256 * 1024)
      const text = formatClientIncidentsText(maxBytes)
      return Promise.resolve({
        text,
        maxBytes,
        totalBytes: fullText.length,
        truncated: fullText.length > maxBytes,
      })
    },
    recordClientDiagnostic: (): Promise<void> => Promise.resolve(),
    setDiagnosticLogSettings: (enabled: boolean, retentionDays: number, includeHarnessLog: boolean) => {
      diagnosticState = { ...diagnosticState, enabled, retentionDays, includeHarnessLog }
      return Promise.resolve({ ...diagnosticState })
    },
    shareDiagnosticLog: () => Promise.reject(new Error('浏览器预览不支持导出诊断日志')),
    shareRuntimeWorkspace: () => Promise.reject(new Error('浏览器预览不支持分享运行时工作区')),
    listRuntimeWorkspaceFiles: () => Promise.reject(new Error('浏览器预览不支持读取运行时工作区')),
    shareRuntimeWorkspaceFile: () => Promise.reject(new Error('浏览器预览不支持分享运行时文件')),
    openRuntimeWorkspaceFile: () => Promise.reject(new Error('浏览器预览不支持打开运行时文件')),
    deleteRuntimeWorkspaceFile: () => Promise.reject(new Error('浏览器预览不支持删除运行时文件')),
    externalFileAction: () => Promise.reject(new Error('浏览器预览不支持分享或打开外部文件')),
    clearDiagnosticLog: () => {
      clearClientIncidents()
      diagnosticState = { ...diagnosticState, fileCount: 0, totalBytes: 0, lastEntryAtMillis: 0, incidentLogAvailable: false }
      return Promise.resolve({ ...diagnosticState })
    },
    // 浏览器预览里 downloadAppUpdate 直接拒绝（不能下载安装包），所以这条通道永远不会有事件；
    // 仍然返回一个可注销的句柄，让调用方的订阅/清理逻辑与真机保持一致。
    addAppUpdateProgressListener: () => Promise.resolve(listenerHandle(() => undefined)),
    addSettingsHarnessRestartListener: () => Promise.resolve(listenerHandle(() => undefined)),
  addHarnessProgressListener: () => Promise.resolve(listenerHandle(() => undefined)),
    addRuntimeProgressListener: listener => {
      progressListeners.add(listener)
      return Promise.resolve(listenerHandle(() => progressListeners.delete(listener)))
    },
    addTerminalOutputListener: listener => {
      outputListeners.add(listener)
      return Promise.resolve(listenerHandle(() => outputListeners.delete(listener)))
    },
    addTerminalExitListener: listener => {
      exitListeners.add(listener)
      return Promise.resolve(listenerHandle(() => exitListeners.delete(listener)))
    },
    testModelConnectivity: options => {
      const draftKey = options.apiKey?.trim()
      const isSaved = configuredProviders.has(options.providerId as ModelProviderId) || configuredCustomProviders.has(options.providerId)
      if (!draftKey && !isSaved) {
        return Promise.resolve({
          ok: false,
          status: 0,
          latencyMs: 0,
          message: '未提供 API Key 且本机未保存该供应商凭据',
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        latencyMs: 95,
        message: '✓ 连接成功 (95ms)',
      })
    },
    // 浏览器预览没有原生桥，也不该真的去请求各家上游（跨域、且会把密钥交给网页环境）。
    // 返回固定示例并明说「示例」，让设置页的交互可以走通而不会被误认为真实模型清单。
    listModelCatalog: options => {
      const draftKey = options.apiKey?.trim()
      const isSaved = configuredProviders.has(options.providerId as ModelProviderId) || configuredCustomProviders.has(options.providerId)
      if (!draftKey && !isSaved) {
        return Promise.resolve({
          ok: false,
          status: 0,
          latencyMs: 0,
          message: '未提供 API Key 且本机未保存该供应商凭据',
          models: [],
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        latencyMs: 95,
        message: '浏览器预览：示例模型列表（未访问上游）',
        models: [
          { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
          { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' },
        ],
      })
    },
  }
}
