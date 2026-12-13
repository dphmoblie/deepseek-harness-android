import { t } from '../../i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { triggerHaptic } from '../../platform/haptics'
import { errorMessage } from '../../ui/messages'
import {
  AlertTriangle, Bot, CheckCircle2, ChevronRight, LogIn, Loader2, Plus, RefreshCw, RotateCcw, Rocket,
  Save, Trash2, Wifi,
} from 'lucide-react'
import { hasConfiguredModelCredential, MODEL_PROVIDERS } from '../../modelProviders'
import { firstCatalogModelId, isValidModelId } from '../../platform/modelCatalog'
import { CustomProviders } from '../../components/CustomProviders'
import { ModelProviderBatchCheck } from '../../components/ModelProviderBatchCheck'
import { ApiKeyInput } from '../../components/ApiKeyInput'
import { runtimeBridge } from '../../platform/native'
import type {
  CustomModelProvider, ModelCatalogResult, ModelConnectivityResult, ModelProviderId, ProviderApiKeys,
  RuntimeSettings,
} from '../../platform/types'
import { type SettingsDraft, AUTOSAVE_BUSY_ID } from '../../settingsDraft'
import type { SettingsScreenProps } from './settingsTypes'
import { SettingsPageRow } from './SettingsPage'

type ModelSettingsProps = Pick<SettingsScreenProps,
  | 'page' | 'busy' | 'harnessVersionBusy' | 'settingsRestarting' | 'runtime' | 'settledCredentials'
  | 'onDraftChange' | 'onSaveCredentials' | 'onLaunchConfirmed' | 'onOpenSubpage' | 'onBack'
> & { draft: SettingsDraft }

export function ModelSettings({
  page, busy, harnessVersionBusy, settingsRestarting, runtime, draft, settledCredentials, onDraftChange,
  onSaveCredentials, onLaunchConfirmed, onOpenSubpage, onBack,
}: ModelSettingsProps) {
  const [testingProvider, setTestingProvider] = useState<string | null>(null)
  const [batchChecking, setBatchChecking] = useState(false)
  const [connectivityResults, setConnectivityResults] = useState<Record<string, ModelConnectivityResult>>({})

  /** 正在拉取上游模型列表的供应商；同一时刻只允许一个请求在飞。 */
  const [loadingCatalog, setLoadingCatalog] = useState<string | null>(null)
  const [catalogResults, setCatalogResults] = useState<Record<string, ModelCatalogResult>>({})
  /**
   * 上游模型列表是否展开。
   *
   * 默认只显示最靠前的一个（原生侧已把对话模型排在前面）：一次「获取模型」回来的往往是
   * 几十上百条，全展开会把密钥、默认模型这些真正要编辑的字段挤出屏幕。
   */
  const [catalogExpanded, setCatalogExpanded] = useState(false)
  /** 供应商请求代次：输入发生变化后，迟到的旧响应不能回写当前草稿。 */
  const connectivityRequestGeneration = useRef<Record<string, number>>({})
  const catalogRequestGeneration = useRef<Record<string, number>>({})
  const credentialDraftsRef = useRef<Record<string, string>>({})
  const modelPageActive = useRef(false)
  useLayoutEffect(() => {
    modelPageActive.current = true
    return () => { modelPageActive.current = false }
  }, [])
  /** 默认模型输入框里的原始文本（可能还没成为合法 id，因此不一定已写进草稿）。 */
  const [modelInputs, setModelInputs] = useState<Record<string, string>>({})
  /** 密钥「立即保存」的反馈：只影响模型与密钥页那颗按钮旁边的状态。 */
  const [credentialSaveState, setCredentialSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  /*
   * 整页写盘仍只发生在「离开这一页 / 切到后台」时，由 App 统一执行（见 App 里的
   * `saveSettingsDraft`）。模型与密钥页额外有一颗「保存密钥」按钮：它调的也是同一个入口，
   * 只是让用户不必先离开页面就能确认密钥已经落盘。
   */

  // 草稿由 App 持有（设置区内所有页面共享），这里只读写它，不再自己保存一份页内状态。
  const settings = draft.settings
  const selectedProvider = draft.selectedProvider
  const credentialDrafts = draft.credentials
  credentialDraftsRef.current = credentialDrafts
  const clearedProviders = draft.clearedProviders
  const customCredentials = draft.customCredentials
  const clearedCustomProviders = draft.clearedCustomProviders

  /**
   * 草稿的写入入口：所有字段改动都经过 [onDraftChange]，由 App 统一标记「未保存」。
   * 离开页面时保存，并在移动端触发触觉反馈。
   */
  const setDraft = (next: RuntimeSettings): void => {
    onDraftChange(current => ({ ...current, settings: next }))
  }
  const setSelectedProvider = (next: ModelProviderId, chosen = false): void => {
    // 换了供应商，上一家的模型列表展开状态不该跟过来。
    setCatalogExpanded(false)
    // 只是切换正在查看的供应商，没有改动任何字段值：不算「未保存的输入」。
    onDraftChange(current => ({ ...current, selectedProvider: next, providerChosen: current.providerChosen || chosen }), false)
  }
  const setCredentialDrafts = (update: (current: ProviderApiKeys) => ProviderApiKeys): void => {
    onDraftChange(current => ({ ...current, credentials: update(current.credentials) }))
  }
  const setClearedProviders = (update: (current: ModelProviderId[]) => ModelProviderId[]): void => {
    triggerHaptic('medium')
    onDraftChange(current => ({ ...current, clearedProviders: update(current.clearedProviders) }))
  }
  const setCustomCredentials = (next: Record<string, string>): void => {
    onDraftChange(current => ({ ...current, customCredentials: next }))
  }
  const setClearedCustomProviders = (next: string[]): void => {
    triggerHaptic('medium')
    onDraftChange(current => ({ ...current, clearedCustomProviders: next }))
  }

  const selectedProviderOption = MODEL_PROVIDERS.find(provider => provider.id === selectedProvider) ?? MODEL_PROVIDERS[0]
  /**
   * 输入控件是否该锁定。
   *
   * 只有**用户主动发起**的保存才锁。后台自动保存用的是另一个互斥 ID：它由防抖触发，
   * 触发时用户往往正在敲下一个字符。WebView 里被禁用的 `<input>` 一定失焦，Android 随即
   * 收起输入法框 —— 用户看到的就是「打着字，输入法自己没了」，而他没有做过任何动作。
   */
  const inputLocked = busy !== null && busy !== AUTOSAVE_BUSY_ID
  const canOpenHarness = (runtime.phase === 'ready' || runtime.phase === 'running')
    && !harnessVersionBusy
    && !settingsRestarting
    && !inputLocked

  /**
   * 草稿里是不是已经有一份待保存的凭据。
   *
   * `hasConfiguredModelCredential` 只看已落盘的设置。正在填第三方供应商时它还是空的，
   * 于是「还没有可用的模型凭据」这条警告会一直红在正在输入的内容上方，像是输入本身报错。
   */
  const credentialPendingInDraft = Object.keys(credentialDrafts).length > 0
    || Object.keys(customCredentials).length > 0

  /**
   * 「已配置过」的判据：本机存了密钥、Harness 里配过，或本次会话已经输入了密钥。
   *
   * 模型页只列这一组——用户的原话是「这个二级页面只有我已经配置过的模型」；
   * 其余模板收进「添加内置供应商」三级页。
   */
  const providerConfigured = (id: ModelProviderId): boolean =>
    settings.harnessConfiguredModelProviders?.includes(id) === true
    || ((settings.configuredModelProviders.includes(id) || credentialDrafts[id] !== undefined)
      && !clearedProviders.includes(id))
  const selectedProviderConfigured = providerConfigured(selectedProvider)
  const configuredProviders = MODEL_PROVIDERS.filter(provider => providerConfigured(provider.id))
  const availableProviders = MODEL_PROVIDERS.filter(provider => !providerConfigured(provider.id))
  /** 编辑器是否展开：已配置的供应商，或用户刚在三级页里挑中的那家。 */
  const providerEditorOpen = selectedProviderConfigured || draft.providerChosen

  /**
   * 有没有「值得马上保存」的密钥改动。
   *
   * 只看密钥相关字段（含清除标记），不把字号、开关之类算进来：这个按钮的语义是
   * 「把刚填的密钥存下来」，不是替代离开页面时的整页保存。
   */
  const providerKeyPending = (id: ModelProviderId) => credentialDrafts[id] !== undefined && settledCredentials.providers[id] !== credentialDrafts[id]
  const credentialDirty = MODEL_PROVIDERS.some(provider => providerKeyPending(provider.id))
    || Object.entries(customCredentials).some(([providerId, value]) => settledCredentials.custom[providerId] !== value)
    || clearedProviders.length > 0
    || clearedCustomProviders.length > 0

  /** 立即写盘：与离开页面自动保存走同一个入口（App.saveSettingsDraft）。 */
  const saveCredentials = (): void => {
    setCredentialSaveState('saving')
    void onSaveCredentials().then(ok => setCredentialSaveState(ok ? 'saved' : 'failed'))
  }

  /**
   * 丢掉某个供应商的连通性测试结果。
   *
   * 结果只对测试那一刻的密钥与 Base URL 成立。用户改完接着输入时，上一次的 401 还停在
   * 下面，看起来就像新填的内容也报错了 —— 输一个字清一次。
   */
  const forgetConnectivity = (providerId: string): void => {
    // 使该输入变化前发出的连接请求失效；它们的响应可能仍会迟到。
    connectivityRequestGeneration.current[providerId] = (connectivityRequestGeneration.current[providerId] ?? 0) + 1
    // 输入变化后允许用户立即重试；旧请求的 finally 不会清掉新请求的在途标记。
    setTestingProvider(current => current === providerId ? null : current)
    setConnectivityResults(current => {
      if (current[providerId] === undefined) return current
      const next = { ...current }
      delete next[providerId]
      return next
    })
  }

  const invalidateCatalog = (providerId: string): void => {
    catalogRequestGeneration.current[providerId] = (catalogRequestGeneration.current[providerId] ?? 0) + 1
    setLoadingCatalog(current => current === providerId ? null : current)
  }

  const handleTestConnectivity = async (providerId: string) => {
    triggerHaptic('light')
    const requestGeneration = (connectivityRequestGeneration.current[providerId] ?? 0) + 1
    connectivityRequestGeneration.current[providerId] = requestGeneration
    const apiKey = credentialDrafts[providerId as ModelProviderId]
    setTestingProvider(providerId)
    try {
      const result = await runtimeBridge.testModelConnectivity({
        providerId,
        apiKey,
      })
      if (!modelPageActive.current || requestGeneration !== connectivityRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setConnectivityResults(current => ({ ...current, [providerId]: result }))
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
    } catch (error) {
      if (!modelPageActive.current || requestGeneration !== connectivityRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setConnectivityResults(current => ({
        ...current,
        [providerId]: { ok: false, status: 0, latencyMs: 0, message: errorMessage(error) },
      }))
      triggerHaptic('error')
    } finally {
      if (modelPageActive.current && requestGeneration === connectivityRequestGeneration.current[providerId]) setTestingProvider(null)
    }
  }

  const handleTestCustomConnectivity = async (provider: CustomModelProvider, draftKey?: string): Promise<ModelConnectivityResult> => {
    triggerHaptic('light')
    try {
      const result = await runtimeBridge.testModelConnectivity({
        providerId: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: draftKey,
        api: provider.api,
      })
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
      return result
    } catch (error) {
      triggerHaptic('error')
      return { ok: false, status: 0, latencyMs: 0, message: errorMessage(error) }
    }
  }

  /**
   * 拉取自定义供应商的上游模型列表。
   *
   * 与连通性测试共用同一套参数：草稿里的 key 与草稿里的 Base URL 优先，没有草稿 key 时
   * 原生侧才会回落到已保存的端点与凭据。合并策略（首项置顶、其余按 id 追加）在
   * [mergeCatalogModels] 里，组件只负责把结果交回去。
   */
  const handleFetchCustomModels = async (provider: CustomModelProvider, draftKey?: string): Promise<ModelCatalogResult> => {
    triggerHaptic('light')
    try {
      const result = await runtimeBridge.listModelCatalog({
        providerId: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: draftKey,
        api: provider.api,
      })
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
      return result
    } catch (error) {
      triggerHaptic('error')
      return { ok: false, status: 0, latencyMs: 0, message: errorMessage(error), models: [] }
    }
  }

  /**
   * 把「默认模型」写进草稿。
   *
   * 只有合法 id 才落进草稿：输入框里允许出现半成品（用户正打到一半），但草稿里只放能通过
   * 原生校验的值 —— 否则用户点保存时会被整份拒绝，而错误提示离那个输入框很远。
   * 空串表示「这家不记默认模型」，会把该条从表里删掉。
   */
  const commitDefaultModel = (providerId: ModelProviderId, value: string): void => {
    const trimmed = value.trim()
    if (trimmed !== '' && !isValidModelId(trimmed)) return
    onDraftChange(current => {
      const nextDefaults = { ...(current.settings.defaultModels ?? {}) }
      if (trimmed === '') delete nextDefaults[providerId]
      else nextDefaults[providerId] = trimmed
      return { ...current, settings: { ...current.settings, defaultModels: nextDefaults } }
    })
  }

  const handleDefaultModelInput = (providerId: ModelProviderId, value: string): void => {
    setModelInputs(current => ({ ...current, [providerId]: value }))
    commitDefaultModel(providerId, value)
    // 模型换了，上一份「可用模型」列表仍然有效（它描述的是上游，不是这个输入框），
    // 因此这里只清测试结果，不清列表。
    forgetConnectivity(providerId)
    // 用户正在改默认模型时，迟到的目录响应不能把它自动改回第一项。
    invalidateCatalog(providerId)
  }

  /**
   * 拉取上游模型列表，并把**最靠前的一个**自动填成默认模型。
   *
   * 用户仍然可以改：下面的列表点任意一项就会替换输入框。取不到时保留原值不动，
   * 只显示失败原因 —— 不能因为一次网络失败把用户已经填好的模型清掉。
   */
  const handleFetchModels = async (providerId: ModelProviderId): Promise<void> => {
    triggerHaptic('light')
    const requestGeneration = (catalogRequestGeneration.current[providerId] ?? 0) + 1
    catalogRequestGeneration.current[providerId] = requestGeneration
    const apiKey = credentialDrafts[providerId]
    setLoadingCatalog(providerId)
    try {
      const result = await runtimeBridge.listModelCatalog({
        providerId,
        apiKey,
      })
      if (!modelPageActive.current || requestGeneration !== catalogRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setCatalogResults(current => ({ ...current, [providerId]: result }))
      // 新一轮结果默认只展开第一条：上一轮点开的「显示全部」不该沿用到新列表上。
      setCatalogExpanded(false)
      if (result.ok && result.models.length > 0) {
        const first = firstCatalogModelId(result.models)
        setModelInputs(current => ({ ...current, [providerId]: first }))
        commitDefaultModel(providerId, first)
        triggerHaptic('success')
      } else {
        triggerHaptic('warning')
      }
    } catch (error) {
      if (!modelPageActive.current || requestGeneration !== catalogRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setCatalogResults(current => ({
        ...current,
        [providerId]: { ok: false, status: 0, latencyMs: 0, message: errorMessage(error), models: [] },
      }))
      triggerHaptic('error')
    } finally {
      if (modelPageActive.current && requestGeneration === catalogRequestGeneration.current[providerId]) setLoadingCatalog(null)
    }
  }

  return (
    <>
      {page === 'models' && (
        <fieldset className="settings-model-fieldset" disabled={inputLocked}>
          <section className="settings-section" aria-labelledby="model-settings">
            <div className="section-title">
              <span className="section-icon"><Bot size={19} /></span>
              <div><h2 id="model-settings">{t("模型供应商")}</h2><p>{t("密钥仅本机加密保存，保存后不再回显")}</p></div>
            </div>
            <div className="provider-account-card">
              <div>
                <strong>{t("DeepSeek 账号")}</strong>
                <span>{settings.deepSeekAccountConfigured === true ? t("已登录，可使用账号模型") : t("登录后使用账号模型，无需 API Key")}</span>
              </div>
              <button className="button button-secondary compact-button" type="button" disabled={!canOpenHarness} onClick={onLaunchConfirmed}>
                {settings.deepSeekAccountConfigured === true ? <Rocket size={16} /> : <LogIn size={16} />}
                {settings.deepSeekAccountConfigured === true ? t("打开 Harness 管理账号") : t("登录 DeepSeek 账号")}
              </button>
            </div>
            <p className="field-help">{t("在 Harness 侧栏「更多」中登录，返回刷新状态")}</p>
            {!hasConfiguredModelCredential(settings) && !credentialPendingInDraft && (
              /*
               * 应用只读取 Harness 凭据文件中的白名单配置状态，不读取密钥内容，也无法识别
               * 用户自行维护的其它来源。因此保留显式放行入口，避免这类用户被永久挡在门外。
               */
              <div className="inline-alert warning" role="alert">
                <AlertTriangle size={19} />
                <div>
                  <strong>{t("还没有可用的模型凭据")}</strong>
                  <span>{t("请先登录账号、配置 API Key 或自定义供应商；已在 Harness 配过可直接打开。")}</span>
                </div>
                <button className="button button-secondary" type="button" disabled={!canOpenHarness} onClick={onLaunchConfirmed}>
                  {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Rocket size={18} />}{t("已在 Harness 内配置，直接进入")}</button>
              </div>
            )}
            {/*
              * 这里只列**已经配置过**的供应商。以前把七家全列出来（六家「未配置」），
              * 二级页被一长串同质行占满，真正在用的那家反而要自己找。
              * 未配置的模板统一收在下面的「添加内置供应商」三级页里。
              */}
            <div className="provider-status" role="list" aria-label={t("已配置的供应商")}>
              {configuredProviders.map(provider => {
                const inHarness = settings.harnessConfiguredModelProviders?.includes(provider.id) === true
                const draft = credentialDrafts[provider.id] !== undefined
                const inApp = (settings.configuredModelProviders.includes(provider.id) || draft)
                  && !clearedProviders.includes(provider.id)
                const clearing = clearedProviders.includes(provider.id)
                const status = inApp
                  ? (providerKeyPending(provider.id) ? t("待保存") : t("已配置"))
                  : clearing ? t("保存后清除")
                    : inHarness ? t("已在 Harness 中配置") : t("未配置")
                return (
                  <div role="listitem" key={provider.id}>
                    <button
                      className={`provider-status-row${selectedProvider === provider.id ? ' is-selected' : ''}`}
                      type="button"
                      aria-pressed={selectedProvider === provider.id}
                      onClick={() => setSelectedProvider(provider.id)}
                    >
                      <span className="provider-status-name">{provider.label}</span>
                      <span className={`provider-status-badge${inApp || inHarness ? ' is-configured' : ''}`}>{status}</span>
                      {selectedProvider === provider.id && <span className="provider-status-current">{t("正在编辑")}</span>}
                    </button>
                  </div>
                )
              })}
            </div>
            {configuredProviders.length === 0 ? (
              <p className="settings-note" role="status" data-testid="model-providers-empty">
                {t("暂未配置模型供应商，可在下方添加内置或自定义供应商")}
              </p>
            ) : (
              <ModelProviderBatchCheck
                providerIds={settings.configuredModelProviders.filter(id => !clearedProviders.includes(id) && !providerKeyPending(id))}
                manualBusy={testingProvider !== null || loadingCatalog !== null}
                onRunningChange={setBatchChecking}
              />
            )}
            <div className="settings-subsection" aria-labelledby="model-provider-more">
              <SettingsPageRow icon={<Plus size={20} />} page="models-providers" onOpen={onOpenSubpage} />
            </div>
            {providerEditorOpen && (
            <>
            <label className="field">
              <span>{selectedProviderOption.label} API Key · {selectedProviderOption.environmentVariable}</span>
              <ApiKeyInput
                placeholder={settings.harnessConfiguredModelProviders?.includes(selectedProvider) === true
                  && (!settings.configuredModelProviders.includes(selectedProvider) || clearedProviders.includes(selectedProvider))
                  ? t("已在 Harness 中配置，留空保持不变")
                  : selectedProviderConfigured ? t("已配置，留空保持不变") : t("输入 API Key")}
                value={credentialDrafts[selectedProvider] ?? ''}
                onValueChange={value => {
                  // 改了输入，上一次「已保存 / 保存失败」就不再对应当前内容。
                  setCredentialSaveState('idle')
                  setCredentialDrafts(current => {
                    const next = { ...current }
                    if (value === '') delete next[selectedProvider]
                    else next[selectedProvider] = value
                    return next
                  })
                  if (value !== '') setClearedProviders(current => current.filter(provider => provider !== selectedProvider))
                  // 改了密钥，上一次的测试结果就不再对应当前这份输入。
                  forgetConnectivity(selectedProvider)
                  invalidateCatalog(selectedProvider)
                }}
              />
            </label>
            <div className="credential-actions">
              <button
                className="button button-primary compact-button"
                type="button"
                disabled={!credentialDirty || busy !== null || harnessVersionBusy || settingsRestarting}
                onClick={saveCredentials}
              >
                {busy === 'save-settings' ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
                {busy === 'save-settings' ? t('保存中…') : t('保存密钥')}
              </button>
              {credentialSaveState === 'saved' && !credentialDirty && (
                <span className="credential-save-status success" role="status">
                  <CheckCircle2 size={15} />{t('已保存')}
                </span>
              )}
              {credentialSaveState === 'failed' && (
                <span className="credential-save-status error" role="alert">{t('保存失败，请重试')}</span>
              )}
              <button
                className="button button-secondary compact-button"
                type="button"
                disabled={batchChecking || testingProvider === selectedProvider}
                onClick={() => void handleTestConnectivity(selectedProvider)}
              >
                {testingProvider === selectedProvider ? <Loader2 className="spin" size={16} /> : <Wifi size={16} />}
                {testingProvider === selectedProvider ? t("正在测试…") : t("测试连接")}
              </button>
              {(settings.configuredModelProviders.includes(selectedProvider) || clearedProviders.includes(selectedProvider)) && (
                <button
                  className="button button-danger-quiet compact-button"
                  type="button"
                  onClick={() => {
                    setCredentialDrafts(current => {
                      const next = { ...current }
                      delete next[selectedProvider]
                      return next
                    })
                    setClearedProviders(current => current.includes(selectedProvider)
                      ? current.filter(provider => provider !== selectedProvider)
                      : [...current, selectedProvider])
                    forgetConnectivity(selectedProvider)
                    invalidateCatalog(selectedProvider)
                  }}
                >
                  {clearedProviders.includes(selectedProvider) ? <RotateCcw size={16} /> : <Trash2 size={16} />}
                  {clearedProviders.includes(selectedProvider) ? t("撤销清除") : t("清除密钥")}
                </button>
              )}
            </div>
            {connectivityResults[selectedProvider] && (
              <div className={`connectivity-result ${connectivityResults[selectedProvider].ok ? 'success' : 'error'}`}>
                {connectivityResults[selectedProvider].message}
              </div>
            )}
            {/*
              * 「默认模型」是**本机记录**：应用投递给 Harness 的只有凭据，没有默认模型这条通道。
              * 保留这一栏是因为用户确实需要记住「这家我用的是哪个模型」，而每次打开 Harness
              * 再选一遍并不现实；帮助文案里把边界说清楚，避免以为这里能替 Harness 选模型。
              */}
            <div className="provider-model-field">
              <label className="field">
                <span>{t("默认模型")}</span>
                <input
                  value={modelInputs[selectedProvider] ?? settings.defaultModels?.[selectedProvider] ?? ''}
                  placeholder={t("点「获取模型」填入或手动输入")}
                  maxLength={200}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  inputMode="text"
                  disabled={inputLocked}
                  onChange={event => handleDefaultModelInput(selectedProvider, event.target.value)}
                />
              </label>
              <button
                className="button button-secondary compact-button"
                type="button"
                disabled={inputLocked || batchChecking || loadingCatalog === selectedProvider}
                onClick={() => void handleFetchModels(selectedProvider)}
              >
                {loadingCatalog === selectedProvider ? <Loader2 className="spin" size={16} /> : <RefreshCw size={16} />}
                {loadingCatalog === selectedProvider ? t("正在获取…") : t("获取模型")}
              </button>
            </div>
            {catalogResults[selectedProvider] && (
              <div className={`connectivity-result ${catalogResults[selectedProvider].ok ? 'success' : 'error'}`}>
                {catalogResults[selectedProvider].message}
              </div>
            )}
            {catalogResults[selectedProvider]?.models.length > 0 && (
              <>
                <div className="model-catalog-list" role="list" aria-label={t("上游模型")}>
                  {(catalogExpanded
                    ? catalogResults[selectedProvider].models
                    : catalogResults[selectedProvider].models.slice(0, 1)
                  ).map(model => {
                    const active = (modelInputs[selectedProvider] ?? settings.defaultModels?.[selectedProvider] ?? '') === model.id
                    return <button
                      key={model.id}
                      type="button"
                      role="listitem"
                      className={`model-catalog-item${active ? ' is-selected' : ''}`}
                      aria-pressed={active}
                      disabled={inputLocked}
                      onClick={() => {
                        setModelInputs(current => ({ ...current, [selectedProvider]: model.id }))
                        commitDefaultModel(selectedProvider, model.id)
                      }}
                    >
                      <span className="model-catalog-name">{model.name}</span>
                      {model.name !== model.id && <span className="model-catalog-id">{model.id}</span>}
                    </button>
                  })}
                </div>
                {/* 一次「获取模型」可能回来上百条：默认只留最靠前的一条，其余按需展开。 */}
                {catalogResults[selectedProvider].models.length > 1 && (
                  <div className="settings-inline-actions">
                    <button className="button button-secondary compact-button" type="button" onClick={() => setCatalogExpanded(value => !value)}>
                      {catalogExpanded
                        ? t("收起")
                        : t("显示全部 {0} 个", String(catalogResults[selectedProvider].models.length))}
                    </button>
                  </div>
                )}
              </>
            )}
            <p className="field-help">{t("仅作本地记录，实际对话模型请在 Harness 内切换")}</p>
            </>
            )}
            <CustomProviders
              providers={settings.customModelProviders ?? []}
              configured={settings.configuredCustomModelProviders ?? []}
              harnessConfigured={settings.harnessConfiguredCustomModelProviders ?? []}
              credentials={customCredentials}
              cleared={clearedCustomProviders}
              onChange={providers => setDraft({ ...settings, customModelProviders: providers })}
              onUpdate={update => onDraftChange(current => ({
                ...current,
                settings: {
                  ...current.settings,
                  customModelProviders: update(current.settings.customModelProviders ?? []),
                },
              }))}
              onCredentials={setCustomCredentials}
              onClear={setClearedCustomProviders}
              onTestConnectivity={handleTestCustomConnectivity}
              onFetchModels={handleFetchCustomModels}
            />
          </section>
        </fieldset>
      )}

      {/*
        未配置供应商的模板页：二级页只留已配置的那几家，其余集中在这里。
        点一家 = 选中它并回到模型页，密钥输入框随即展开（`providerChosen` 记住这次选择）。
      */}
      {page === 'models-providers' && (
        <section className="settings-section" aria-labelledby="model-provider-templates">
          <div className="section-title">
            <span className="section-icon"><Plus size={19} /></span>
            <div>
              <h2 id="model-provider-templates">{t("添加内置供应商")}</h2>
              <p>{t("选择后返回上一页填写 API Key")}</p>
            </div>
          </div>
          {availableProviders.length === 0 ? (
            <p className="settings-note" role="status">
              {t("常用内置供应商已全部配置，其他接口请使用自定义供应商")}
            </p>
          ) : (
            <div className="provider-status" role="list" aria-label={t("可添加的供应商")}>
              {availableProviders.map(provider => (
                <div role="listitem" key={provider.id}>
                  <button
                    className="provider-status-row"
                    type="button"
                    onClick={() => {
                      setSelectedProvider(provider.id, true)
                      // 选完直接回模型页：否则用户点了没反应，还得自己按返回。
                      onBack()
                    }}
                  >
                    <span className="provider-status-name">{provider.label}</span>
                    <span className="provider-status-badge">{t("未配置")}</span>
                    <ChevronRight size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="settings-note">
            {t("密钥仅保存在本机，已在 Harness 内配置过的无需重复添加")}
          </p>
        </section>
      )}
    </>
  )
}
