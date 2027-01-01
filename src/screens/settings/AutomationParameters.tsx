import { ApplicationPicker } from '../../components/ApplicationPicker'
import { AutomationWorkflowPanel } from '../../components/AutomationWorkflowPanel'
import { AutomationHubBar } from '../../components/AutomationMonitor'
import { GroupedTaskLogs } from '../../components/MaaWorkbench'
import type { MaaRunState } from '../../platform/maa'
import { t } from '../../i18n'
import { AutomationRuleForm, type AutomationRuleDefaults } from '../../components/AutomationRuleForm'
import { AutomationAppConfigForm } from '../../components/AutomationAppConfigForm'
import { AutomationDisclaimer } from '../../components/AutomationDisclaimer'
import { AutomationTaskCard } from '../../components/AutomationTaskCard'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '../../ui/messages'
import {
  AlertTriangle, ExternalLink, Loader2, Pencil, Play, Plus, RefreshCw, ScrollText, SlidersHorizontal,
  Square, Trash2, ListChecks,
} from 'lucide-react'
import { runtimeBridge } from '../../platform/native'
import { acknowledgeAutomationDisclaimer, isAutomationDisclaimerAcknowledged } from '../../accessibilityDisclaimer'
import type {
  AccessibilityAutomationAction, AccessibilityAutomationAppConfig, AccessibilityAutomationPackages,
  AccessibilityAutomationAppConfigDetail, AccessibilityAutomationRuleInput,
  AccessibilityAutomationRuleWriteMode, AccessibilityAutomationRun, AccessibilityAutomationRules,
  AccessibilityAutomationRuns, AccessibilityAutomationRuntime, AccessibilityServiceStatus,
} from '../../platform/types'
import type { SettingsScreenProps } from './settingsTypes'

/** 总开关三态 → 界面标签。未知取值不猜，按「关闭」显示（与原生 fail-closed 口径一致）。 */
function automationRuntimeLabel(runtime: AccessibilityAutomationRuntime): string {
  if (runtime === 'running') return t("自动化运行中")
  if (runtime === 'paused') return t("自动化已暂停")
  return t("自动化已关闭")
}

/** 系统侧无障碍服务三态 → 界面标签。 */
function accessibilityServiceLabel(status: AccessibilityServiceStatus): string {
  if (status === 'connected') return t("无障碍服务已连接")
  if (status === 'enabled_disconnected') return t("系统已开启，但服务未连接")
  return t("系统未开启")
}

/**
 * 以取样时的开机时钟减去记录时刻；旧宿主缺少取样时钟时不推算。
 *
 * 运行记录里的时间是原生侧的 `SystemClock.elapsedRealtime()`，**不是**墙上时钟，
 * 所以这里绝不把它渲染成一个日期时间——那会显示成一个 1970 年附近的假时间点。
 */
function formatElapsedSinceBoot(atMs: number, nowElapsedMs?: number): string {
  if (nowElapsedMs === undefined) return t('时间未知')
  const totalSeconds = Math.max(0, Math.floor((nowElapsedMs - atMs) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return t("{0} 小时 {1} 分前", hours, minutes)
  if (minutes > 0) return t("{0} 分 {1} 秒前", minutes, seconds)
  return t("{0} 秒前", seconds)
}

/** 一条运行记录的结果标签：受控码的中文说明优先，读不懂就显示原始码（绝不改写成「已跳过」）。 */
function automationRunLabel(run: AccessibilityAutomationRun): string {
  return run.message ?? run.code
}

/**
 * 打开中的自动化规则表单。
 *
 * `rule` 为 `null` 只允许出现在 `create`：编辑必须先读回整条规则，
 * 因为原生侧的 `update` 是整条替换，缺字段不会保持原样。
 */
interface AutomationRuleDraftState {
  mode: AccessibilityAutomationRuleWriteMode
  rule: AccessibilityAutomationRuleInput | null
  /**
   * 新建时的三个数字初值，取自「每应用参数」读数。
   *
   * 只对 `create` 有意义：`update` 一律用读回的整条规则。没读到参数时留空，
   * 由表单回落到原生默认值——那是**表单初值**的回落，与「把一份没读到的读数当真相显示」
   * 是两回事：这里没有向用户展示任何数字，用户填表时也会看到自己填的是什么。
   */
  defaults?: AutomationRuleDefaults
}

type AutomationParametersProps = Pick<SettingsScreenProps,
  | 'busy' | 'accessibility' | 'onOpenAccessibilitySettings' | 'onSetAccessibilityRuntime'
  | 'onSetAutomationRuleEnabled' | 'page' | 'onOpenSubpage'
>

export function AutomationParameters({
  page, onOpenSubpage, busy, accessibility, onOpenAccessibilitySettings, onSetAccessibilityRuntime, onSetAutomationRuleEnabled,
}: AutomationParametersProps) {
  const hub = page === 'automation-params'
  const rulesPage = page === 'automation-rules'
  const logs = page === 'automation-logs'
  const [appPackage, setAppPackage] = useState('')
  const detail = page === 'automation-app' && appPackage !== ''
  /** 总开关的一次操作还在路上：按钮在这期间全部禁用，避免连点出两次动作。 */
  const [automationPending, setAutomationPending] = useState(false)

  // 仅确认开始或继续，确认后原样执行。关于页的只读说明不参与动作。
  const [pendingAction, setPendingAction] = useState<'start' | 'resume' | null>(null)

  /**
   * 本次会话的运行记录。
   *
   * `null` 表示**还没读到**（与「读到了但是空的」必须分开显示）；`failed` 表示这次读取失败。
   * 记录来自无障碍服务进程，服务被回收后从空开始，所以这里同时保留 `connected` 给界面说明。
   */
  const [automationRuns, setAutomationRuns] = useState<AccessibilityAutomationRuns | null>(null)
  const [automationRunsStatus, setAutomationRunsStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [maaRunState, setMaaRunState] = useState<MaaRunState | null>(null)
  /** 当前正在查看规则的应用；空串表示还没选。 */
  const [rulesPackage, setRulesPackage] = useState('')
  /** 规则读数；`null` 同样是「还没读到」，与「读到了但一条规则都没有」分开显示。 */
  const [automationRules, setAutomationRules] = useState<AccessibilityAutomationRules | null>(null)
  const [automationRulesStatus, setAutomationRulesStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [automationRulesError, setAutomationRulesError] = useState<string | null>(null)
  /** 合并白名单、已保存规则、已保存工作流与当前副屏应用的候选包名清单。 */
  const [automationPackages, setAutomationPackages] = useState<AccessibilityAutomationPackages>({
    packages: [],
    rulePackages: [],
    workflowPackages: [],
    activeVirtualScreenPackage: null,
  })
  /** 正在对哪条规则做单条操作（开关 / 读回全文）；在途时只禁用这一条。 */
  const [automationRulePending, setAutomationRulePending] = useState<string | null>(null)
  /** 正在写入（保存 / 删除）；非空时表单与其它写入口一律禁用。 */
  const [automationRuleWriting, setAutomationRuleWriting] = useState<'save' | 'delete' | null>(null)
  /** 待确认删除的规则 id：删除是整条删除、删掉就没了，所以先问一次再动手。 */
  const [automationRuleConfirmDelete, setAutomationRuleConfirmDelete] = useState<string | null>(null)
  /** 规则写入 / 读回失败的原因；桥回来的文案原样展示，不吞也不改写。 */
  const [automationRuleError, setAutomationRuleError] = useState<string | null>(null)
  /**
   * 打开中的规则表单草稿。
   *
   * `create` 时 [rule] 为 `null`：新建的合法默认值由表单自己给。
   * `update` 时**必须**带着读回的整条规则——没有它就绝不打开表单（见 startEditRule）。
   */
  const [automationRuleDraft, setAutomationRuleDraft] = useState<AutomationRuleDraftState | null>(null)
  /**
   * 当前应用的自动化参数读数（按应用暂停开关 + 新建规则的默认值）。
   *
   * `null` 同样是「还没读到」，与「读到了」分开显示：读不到就一个输入框都不给，
   * 否则用户点一次保存就是用界面里的假数字覆盖盘上的真数据（写入是整条替换）。
   */
  const [automationAppConfig, setAutomationAppConfig] = useState<AccessibilityAutomationAppConfigDetail | null>(null)
  const [automationAppConfigStatus, setAutomationAppConfigStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  /** 参数写入是否在途；在途时表单禁用，避免两次整条写入叠在一起。 */
  const [automationAppConfigWriting, setAutomationAppConfigWriting] = useState(false)
  /** 参数读取 / 写入失败的原因；桥回来的文案原样展示，不吞也不改写。 */
  const [automationAppConfigError, setAutomationAppConfigError] = useState<string | null>(null)
  /**
   * 规则与每应用参数的读取属于同一次「选包」操作。代次和包名都放进 ref，
   * 这样换包后旧请求即使晚回来，也不能把旧应用的载荷写进当前表单。
   */
  const automationReadGeneration = useRef(0)
  const automationReadPackage = useRef('')
  const runsReadGeneration = useRef(0)
  const packagesReadGeneration = useRef(0)
  const activeRef = useRef(true)
  useEffect(() => {
    activeRef.current = true
    return () => { activeRef.current = false }
  }, [])

  /**
   * 读取运行记录。
   *
   * 只在运行记录页读，并且**读取失败要如实显示**：返回 `connected=false` 时列表必然为空，
   * 那个空列表不能当「什么都没发生」渲染（服务被回收后记录会从空开始，这是刻意的设计）。
   */
  const loadAutomationRuns = useCallback((packageName?: string) => {
    const generation = ++runsReadGeneration.current
    setAutomationRunsStatus('loading')
    void runtimeBridge.getAccessibilityAutomationRuns(packageName)
      .then(result => {
        if (!activeRef.current || runsReadGeneration.current !== generation) return
        setAutomationRuns(result)
        setAutomationRunsStatus('idle')
      })
      .catch(() => {
        if (!activeRef.current || runsReadGeneration.current !== generation) return
        setAutomationRunsStatus('failed')
      })
  }, [])
  useEffect(() => {
    if (logs) loadAutomationRuns()
    if (hub || logs) {
      void runtimeBridge.getMaaRunState().then(setMaaRunState).catch(() => undefined)
    }
  }, [hub, logs, accessibility.automationRuntime, accessibility.serviceStatus, loadAutomationRuns])

  /** 真的把动作交给桥：在途期间按钮禁用，失败提示由 App 的统一 notify 负责。 */
  const applyAutomationRuntime = (action: AccessibilityAutomationAction): void => {
    setAutomationPending(true)
    void onSetAccessibilityRuntime(action).finally(() => setAutomationPending(false))
  }

  /**
   * 按一次总开关按钮。
   *
   * 「开始」与「继续」都是**让自动化重新跑起来**的动作，所以第一次按要先把免责说明摆出来，
   * 看过并勾选之后才真的去开（见 [confirmAutomationDisclaimer]）。暂停与紧急停止不拦：
   * 它们是收敛动作，不能让一段说明挡住急停——尤其是紧急停止，它要能一键生效。
   */
  const changeAutomationRuntime = (action: AccessibilityAutomationAction): void => {
    if ((action === 'start' || action === 'resume') && !isAutomationDisclaimerAcknowledged()) {
      setPendingAction(action)
      return
    }
    applyAutomationRuntime(action)
  }

  /**
   * 确认免责说明后接着把刚才那个动作发出去。
   *
   * 确认本身先落盘；写不进去（无痕模式等）也照常往下走——只是下次点「开始」还会再弹一遍，
   * 这里不假装用户已确认。**不再过一遍 [changeAutomationRuntime]**：用户刚刚就在眼前确认过，
   * 而且写盘失败时再过闸门会把弹窗反复弹出来。
   */
  const confirmAutomationDisclaimer = (): void => {
    if (pendingAction === null) return
    acknowledgeAutomationDisclaimer()
    setPendingAction(null)
    applyAutomationRuntime(pendingAction)
  }

  const loadAutomationPackages = useCallback(() => {
    const generation = ++packagesReadGeneration.current
    void runtimeBridge.listAccessibilityAutomationPackages()
      .then(result => {
        if (activeRef.current && packagesReadGeneration.current === generation) setAutomationPackages(result)
      })
      .catch(() => {
        // 读不到扩展包名清单时退回到白名单里的已知包名，不阻断页面交互。
      })
  }, [])
  useEffect(() => {
    if (rulesPage || page === 'automation-library' || page === 'automation-create') loadAutomationPackages()
  }, [page, rulesPage, accessibility.allowedPackages, accessibility.whitelistEnabled, loadAutomationPackages])

  const automationCandidatePackages = useMemo(() => {
    const selfSet = new Set(accessibility.alwaysAllowedPackages)
    const whitelistTargets = accessibility.allowedPackages.filter(name => !selfSet.has(name))
    const merged = [
      ...whitelistTargets,
      ...automationPackages.rulePackages,
      ...automationPackages.workflowPackages,
      ...(automationPackages.activeVirtualScreenPackage === null ? [] : [automationPackages.activeVirtualScreenPackage]),
      ...automationPackages.packages,
      ...(rulesPackage === '' ? [] : [rulesPackage]),
    ]
    return [...new Set(merged.filter(name => !selfSet.has(name)))]
  }, [accessibility.allowedPackages, accessibility.alwaysAllowedPackages, automationPackages, rulesPackage])

  /**
   * 读取某个包的规则。
   *
   * 与运行记录分开：规则是落盘的、跨进程重启还在，所以这里读不到的原因只有三种——
   * 没选包、桥调用失败、数据损坏（`corrupt` 非空，原生已把它清掉）。三种都要如实显示。
   */
  const loadAutomationRules = useCallback((packageName: string, generation: number) => {
    if (packageName === '') return
    setAutomationRulesStatus('loading')
    setAutomationRulesError(null)
    void runtimeBridge.getAccessibilityAutomationRules(packageName)
      .then(result => {
        if (automationReadGeneration.current !== generation
          || automationReadPackage.current !== packageName) return
        if (result.packageName !== packageName) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRulesStatus('idle')
        setAutomationRulesError(null)
      })
      .catch(error => {
        if (automationReadGeneration.current !== generation || automationReadPackage.current !== packageName) return
        setAutomationRules(null)
        setAutomationRulesStatus('failed')
        setAutomationRulesError(errorMessage(error))
      })
  }, [])
  /**
   * 读取某个应用的自动化参数。
   *
   * 与 [loadAutomationRules] 同构，但**不设 rulesPackage**（由调用方设）：这份读数是「当前查看的
   * 应用」的附属读数，换包必须跟着规则一起换。开读前先清掉上一份读数——参数表单在换包时会按 `key`
   * 重建，留着上一份读数就等于拿上一个应用的数字给新表单当初始值，那正是这里最不能犯的错。
   */
  const loadAutomationAppConfig = useCallback((packageName: string, generation: number) => {
    if (packageName === '') return
    setAutomationAppConfigStatus('loading')
    void runtimeBridge.getAccessibilityAutomationAppConfig({ packageName })
      .then(result => {
        if (automationReadGeneration.current !== generation
          || automationReadPackage.current !== packageName) return
        if (result.packageName !== packageName) throw new Error('参数返回的应用与请求不一致')
        setAutomationAppConfig(result)
        setAutomationAppConfigStatus('idle')
      })
      .catch(error => {
        if (automationReadGeneration.current !== generation || automationReadPackage.current !== packageName) return
        setAutomationAppConfig(null)
        setAutomationAppConfigStatus('failed')
        setAutomationAppConfigError(errorMessage(error))
      })
  }, [])
  /**
   * 选一个应用：规则与参数两份读数一起换。
   *
   * 合成一个入口是刻意的：两份读数都属于「当前查看的应用」，分开调就会出现「规则已经是新包、
   * 参数还写着旧包」的一瞬间，而那一瞬间刚好是用户会照着填默认值的时候。
   */
  const selectRulesPackage = useCallback((packageName: string): void => {
    if (packageName === '') return
    const generation = automationReadGeneration.current + 1
    automationReadGeneration.current = generation
    automationReadPackage.current = packageName
    setRulesPackage(packageName)
    setAutomationRules(null)
    setAutomationRulesStatus('loading')
    setAutomationAppConfig(null)
    setAutomationAppConfigStatus('loading')
    setAutomationAppConfigError(null)
    setAutomationRuleError(null)
    setAutomationRuleConfirmDelete(null)
    loadAutomationRules(packageName, generation)
    loadAutomationAppConfig(packageName, generation)
  }, [loadAutomationAppConfig, loadAutomationRules])
  useEffect(() => {
    if (!detail && !rulesPage) return
    if (detail) {
      if (appPackage && automationReadPackage.current !== appPackage) selectRulesPackage(appPackage)
    } else {
      const target = appPackage || automationCandidatePackages[0]
      if (target && !automationReadPackage.current) selectRulesPackage(target)
    }
  }, [appPackage, detail, rulesPage, automationCandidatePackages, selectRulesPackage])
  useEffect(() => {
    if (rulesPage || detail) return
    // 切页后不再接受上一应用的读数，下一次进入详情重新读取参数与规则。
    automationReadGeneration.current++
    automationReadPackage.current = ''
    setRulesPackage('')
    setAutomationRules(null)
    setAutomationAppConfig(null)
    setAutomationRuleDraft(null)
    setAutomationRuleConfirmDelete(null)
    setAutomationRuleError(null)
  }, [rulesPage, detail])

  /** 开/关一条规则：在途只禁用这一条，其余仍可操作；写完重读整包读数（不做乐观更新）。 */
  const toggleAutomationRule = (ruleId: string, enabled: boolean): void => {
    if (rulesPackage === '') return
    const targetPackage = rulesPackage
    setAutomationRulePending(ruleId)
    void onSetAutomationRuleEnabled({ packageName: targetPackage, ruleId, enabled })
      .finally(() => {
        if (!activeRef.current) return
        setAutomationRulePending(null)
        if (automationReadPackage.current === targetPackage) selectRulesPackage(targetPackage)
      })
  }

  /**
   * 「规则」这一块的其它写入口是否要禁用。
   *
   * 表单开着、一次写入还在路上、有规则正在读回或开关、有待确认的删除——任一成立就锁住，
   * 免得两个写操作同时在途：它们返回的都是整包读数，后回来的那份说了算，先回来的写入看起来就像没发生。
   */
  const automationRuleLocked = busy !== null || automationRuleWriting !== null || automationRuleDraft !== null
    || automationRulePending !== null || automationRuleConfirmDelete !== null || automationAppConfigWriting

  /**
   * 打开「新建规则」表单。
   *
   * 三个数字初值用当前读到的「每应用参数」；没读到就不传，由表单回落到原生默认值（1 / 3000 / 0）。
   * 那是**表单初值**的回落，与「把一份没读到的读数当真相显示给用户看」不是一回事：
   * 这里没有展示任何读数，用户看到的始终是自己填进输入框的数字。
   */
  const startCreateRule = (): void => {
    if (rulesPackage === '') return
    setAutomationRuleError(null)
    setAutomationRuleDraft({
      mode: 'create',
      rule: null,
      defaults: automationAppConfig === null ? undefined : {
        maxActions: automationAppConfig.config.defaultMaxActions,
        actionCoolDownMs: automationAppConfig.config.defaultActionCoolDownMs,
        matchDelayMs: automationAppConfig.config.defaultMatchDelayMs,
      },
    })
  }

  /**
   * 打开「编辑规则」表单。
   *
   * **必须先把整条规则读回来**：原生侧的 `update` 是整条替换，没提交的字段不会保持原样，
   * 所以读不回来就绝不打开表单——尤其不能打开一张空的，那等于用户点一次保存就把原来的选择器整片抹掉。
   * 失败时只把桥回来的原因写在卡片里（`role="alert"`），没有任何输入框出现。
   */
  const startEditRule = (ruleId: string): void => {
    if (rulesPackage === '') return
    const targetPackage = rulesPackage
    const generation = automationReadGeneration.current
    setAutomationRuleError(null)
    setAutomationRulePending(ruleId)
    void runtimeBridge.getAccessibilityAutomationRule({ packageName: targetPackage, ruleId })
      .then(detail => {
        if (!activeRef.current || automationReadGeneration.current !== generation
          || automationReadPackage.current !== targetPackage) return
        if (detail.packageName !== targetPackage || detail.rule.packageName !== targetPackage) throw new Error('规则返回的应用与请求不一致')
        setAutomationRuleDraft({ mode: 'update', rule: detail.rule })
      })
      .catch(error => {
        if (!activeRef.current || automationReadGeneration.current !== generation
          || automationReadPackage.current !== targetPackage) return
        setAutomationRuleError(errorMessage(error))
      })
      .finally(() => {
        if (activeRef.current && automationReadGeneration.current === generation) setAutomationRulePending(null)
      })
  }

  /** 关闭表单：连失败提示一起清掉，免得下次打开还挂着上一次的原因。 */
  const closeAutomationRuleForm = (): void => {
    setAutomationRuleDraft(null)
    setAutomationRuleError(null)
  }

  /**
   * 保存规则（新建或编辑）。
   *
   * 用桥回来的**整包读数**直接刷新列表，不再补一次读取：那一次读可能读到的又是旧的，
   * 界面就会短暂显示一份和刚写进去的内容不一致的列表。
   */
  const saveAutomationRule = (rule: AccessibilityAutomationRuleInput): void => {
    if (automationRuleDraft === null || rulesPackage === '') return
    const targetPackage = rulesPackage
    setAutomationRuleWriting('save')
    setAutomationRuleError(null)
    void runtimeBridge.saveAccessibilityAutomationRule({
      packageName: targetPackage,
      mode: automationRuleDraft.mode,
      rule,
    })
      .then(result => {
        if (!activeRef.current || automationReadPackage.current !== targetPackage) return
        if (result.packageName !== targetPackage) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRuleDraft(null)
      })
      .catch(error => {
        if (activeRef.current && automationReadPackage.current === targetPackage) setAutomationRuleError(errorMessage(error))
      })
      .finally(() => {
        if (activeRef.current) setAutomationRuleWriting(null)
      })
  }

  /**
   * 删除一条规则；调用方保证已经二次确认过。
   *
   * 失败只留下原因，列表保持原样：本地先删掉再回滚会让「到底删没删」变得看不清，
   * 而这里唯一可信的答案就是桥回来的那份读数。
   */
  const deleteAutomationRule = (ruleId: string): void => {
    if (rulesPackage === '') return
    const targetPackage = rulesPackage
    setAutomationRuleWriting('delete')
    setAutomationRuleError(null)
    void runtimeBridge.deleteAccessibilityAutomationRule({ packageName: targetPackage, ruleId })
      .then(result => {
        if (!activeRef.current || automationReadPackage.current !== targetPackage) return
        if (result.packageName !== targetPackage) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRuleConfirmDelete(null)
      })
      .catch(error => {
        if (activeRef.current && automationReadPackage.current === targetPackage) setAutomationRuleError(errorMessage(error))
      })
      .finally(() => {
        if (activeRef.current) setAutomationRuleWriting(null)
      })
  }

  /**
   * 保存这个应用的自动化参数。
   *
   * 整条四个字段一起交给原生（写入是整条替换，缺字段会被拒收），且**不做乐观更新**：
   * 界面显示的是「写完之后」返回的那份读数。界面自己拼一份「应该是什么」，只会在写入被拒时
   * 留下一屏假数字；失败时只留下原因，表单里的草稿一个字都不动。
   */
  const saveAutomationAppConfig = (config: AccessibilityAutomationAppConfig): void => {
    if (rulesPackage === '') return
    const targetPackage = rulesPackage
    setAutomationAppConfigWriting(true)
    setAutomationAppConfigError(null)
    void runtimeBridge.setAccessibilityAutomationAppConfig({ packageName: targetPackage, ...config })
      .then(result => {
        if (!activeRef.current || automationReadPackage.current !== targetPackage) return
        if (result.packageName !== targetPackage) throw new Error('参数返回的应用与请求不一致')
        setAutomationAppConfig(result)
        setAutomationAppConfigStatus('idle')
      })
      .catch(error => {
        if (activeRef.current && automationReadPackage.current === targetPackage) setAutomationAppConfigError(errorMessage(error))
      })
      .finally(() => {
        if (activeRef.current) setAutomationAppConfigWriting(false)
      })
  }

  return (
    <>
      {hub && <>
      {pendingAction !== null && (
        <AutomationDisclaimer
          mode="confirm"
          onConfirm={confirmAutomationDisclaimer}
          onCancel={() => setPendingAction(null)}
        />
      )}
      <div className="settings-subsection workflow-master" aria-labelledby="accessibility-automation-console">
        <div className="section-title section-title-action">
          <span className="section-icon"><Play size={19} /></span>
          <div><h3 id="accessibility-automation-console">{t("自动化总开关")}</h3><p>{t("暂停后需手动重新开启")}</p></div>
          <span className={`status-chip ${accessibility.automationRuntime === 'running' ? 'success' : ''}`} data-testid="automation-runtime-chip">
            {automationRuntimeLabel(accessibility.automationRuntime)}
          </span>
        </div>
        <div className="button-row">
          <button className="button button-primary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime === 'running'}
            onClick={() => changeAutomationRuntime('start')}>
            {automationPending ? <Loader2 className="spin" size={18} /> : <Play size={18} />}{t("开始")}</button>
          <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime !== 'running'}
            onClick={() => changeAutomationRuntime('pause')}>
            <Square size={18} />{t("暂停")}</button>
          <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime !== 'paused'}
            onClick={() => changeAutomationRuntime('resume')}>
            <Play size={18} />{t("继续")}</button>
          <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime === 'off'}
            onClick={() => changeAutomationRuntime('emergency_stop')}>
            <AlertTriangle size={18} />{t("紧急停止")}</button>
        </div>
        {/*
          服务状态与总开关是两件事，必须分开说：`enabled_disconnected` 是「系统已开启、
          服务实例不在」，这时候只能请用户去系统设置里重新开关一次，界面不能假装已连接。
        */}
        <p className="settings-note" role="status" data-testid="automation-service-status">
          {accessibilityServiceLabel(accessibility.serviceStatus)}
          {accessibility.serviceStatus === 'connected'
            ? t("：已连接，仅总开关运行中执行规则")
            : t("：请在系统无障碍设置中手动开启或重开")}
        </p>
        {accessibility.serviceStatus !== 'connected' && (
          <button className="button button-secondary" type="button" onClick={onOpenAccessibilitySettings} disabled={busy !== null}>
            <ExternalLink size={18} />{t("打开系统无障碍设置")}
          </button>
        )}
      </div>
      <AutomationHubBar
        runState={maaRunState}
        onOpenLibrary={() => onOpenSubpage('automation-library')}
        onPause={() => { void runtimeBridge.pauseMaaAutomation().then(setMaaRunState).catch(() => undefined) }}
        onResume={() => { void runtimeBridge.resumeMaaAutomation().then(setMaaRunState).catch(() => undefined) }}
        onStop={() => { void runtimeBridge.stopMaaAutomation().then(setMaaRunState).catch(() => undefined) }}
      />
      </>}
      {logs && <>
      <AutomationTaskCard />
      <GroupedTaskLogs logs={maaRunState?.logs ?? []} />
      <div className="settings-subsection" aria-labelledby="accessibility-automation-runs">
        <div className="section-title section-title-action">
          <span className="section-icon"><ScrollText size={19} /></span>
          <div><h3 id="accessibility-automation-runs">{t("本次会话的运行记录")}</h3><p>{t("仅记录本次无障碍服务运行期间的执行情况")}</p></div>
          <button className="button button-secondary" type="button" onClick={() => loadAutomationRuns()} disabled={automationRunsStatus === 'loading'}>
            {automationRunsStatus === 'loading' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("刷新")}</button>
        </div>
        <p className="settings-note">
          {t("仅保存本次运行记录（不含屏幕文字与截图），服务重启后自动清空")}
        </p>
        {automationRunsStatus === 'failed' && <p className="settings-note" role="alert">{t("运行记录读取失败，请稍后重试")}</p>}
        {automationRunsStatus === 'loading' && automationRuns === null && <p className="settings-note" role="status">{t("正在读取运行记录")}</p>}
        {automationRuns !== null && !automationRuns.connected && (
          <p className="settings-note" role="status" data-testid="automation-runs-disconnected">
            {t("无障碍服务当前未连接，无法读取运行记录。")}
          </p>
        )}
        {automationRuns !== null && automationRuns.connected && automationRuns.runs.length === 0 && (
          <p className="settings-note" role="status">{t("服务已连接，还没有运行记录。")}</p>
        )}
        {automationRuns !== null && automationRuns.dropped > 0 && (
          <p className="settings-note">{t("更早的 {0} 条记录已超出容量被丢弃。", automationRuns.dropped)}</p>
        )}
        {automationRuns !== null && automationRuns.blocked.length > 0 && (
          <div className="settings-note" data-testid="automation-blocked-reasons">
            <strong>{t("拦截原因（本次会话累计）")}</strong>
            <ul>
              {automationRuns.blocked.map(reason => (
                <li key={reason.code}>
                  {reason.message ?? reason.code}
                  <span>{t("（{0}）", reason.code)}</span>
                  <span>{t("× {0} 次", reason.count)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {automationRuns !== null && automationRuns.runs.length > 0 && (
          <ul className="settings-note" data-testid="automation-run-list">
            {automationRuns.runs.slice(0, 20).map((run, index) => (
              <li key={`${run.atMs}-${run.ruleId}-${run.code}-${index}`}>
                <span>{formatElapsedSinceBoot(run.atMs, automationRuns.nowElapsedMs)}</span>
                <span>{run.ruleId}</span>
                <span>{automationRunLabel(run)}</span>
                <span>{run.performed ? t("已执行") : t("未执行")}</span>
                {run.degraded && <span>{t("备用路径")}</span>}
                {!run.ok && <span>{t("失败")}</span>}
              </li>
            ))}
          </ul>
        )}
        {automationRuns !== null && automationRuns.runs.length > 20 && (
          <p className="settings-note">{t("只显示最近 20 条，共 {0} 条。", automationRuns.runs.length)}</p>
        )}
      </div>
      </>}
      <AutomationWorkflowPanel
        page={page} onOpen={onOpenSubpage} onSelectApp={setAppPackage}
        rulePackages={automationPackages.rulePackages}
        running={accessibility.automationRuntime === 'running'}
        paused={automationAppConfig?.packageName !== appPackage || automationAppConfig.config.paused}
        bridge={runtimeBridge}
        candidatePackages={automationCandidatePackages}
        activeVirtualScreenPackage={automationPackages.activeVirtualScreenPackage}
        selectedPackage={appPackage}
        whitelistEnabled={accessibility.whitelistEnabled ?? true}
        allowedPackages={accessibility.allowedPackages}
        onPackagesChanged={loadAutomationPackages}
      />
      {(rulesPage || detail) && <>
      <div className="settings-subsection" aria-labelledby="accessibility-automation-rules">
        <div className="section-title section-title-action">
          <span className="section-icon"><ListChecks size={19} /></span>
          <div><h3 id="accessibility-automation-rules">{t("自动化规则")}</h3><p>{t("按应用查看，逐条启用或停用")}</p></div>
          {rulesPackage !== '' && (
            <div className="settings-inline-actions">
              <button className="button button-secondary" type="button"
                onClick={() => selectRulesPackage(rulesPackage)} disabled={automationRuleLocked || automationRulesStatus === 'loading'}>
                {automationRulesStatus === 'loading' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("刷新")}
              </button>
              {/* 新建入口不依赖「已经有没有规则」：一条规则都没有时它才是最该看到的按钮。 */}
              <button className="button button-secondary" type="button" data-testid="automation-rule-create"
                onClick={startCreateRule} disabled={automationRuleLocked || automationRulesStatus === 'loading'}>
                <Plus size={18} />{t("新建规则")}
              </button>
            </div>
          )}
        </div>
        <p className="settings-note">
          {t("停用不删除规则，删除前需确认")}
        </p>
        {rulesPage && <>
        {automationCandidatePackages.length === 0 ? (
          <p className="settings-note" role="status" data-testid="automation-rules-no-packages">
            {accessibility.whitelistEnabled === false
              ? t("当前尚未选择目标应用，请从下方选择已安装应用以查看或新建规则。")
              : t("白名单中暂无其他应用，请先前往「无障碍与白名单」添加目标应用。")}
          </p>
        ) : (
          <div className="settings-note" data-testid="automation-rule-packages">
            {automationCandidatePackages.map(name => (
              <button key={name} className="button button-secondary" type="button"
                onClick={() => selectRulesPackage(name)} disabled={automationRuleLocked}
                aria-pressed={rulesPackage === name}>
                {name}
              </button>
            ))}
          </div>
        )}
        {(accessibility.whitelistEnabled === false || automationCandidatePackages.length === 0) && (
          <ApplicationPicker
            bridge={runtimeBridge}
            selected={rulesPackage === '' ? [] : [rulesPackage]}
            disabled={automationRuleLocked}
            onChange={packages => {
              const picked = packages[packages.length - 1]
              if (picked !== undefined && picked !== '') selectRulesPackage(picked)
            }}
          />
        )}
        </>}
        {automationRulesStatus === 'failed' && (
          <>
            <p className="settings-note" role="alert">{t("规则读取失败，请稍后重试")}</p>
            {automationRulesError !== null && (
              <p className="settings-note" role="alert" data-testid="automation-rules-read-error">{automationRulesError}</p>
            )}
          </>
        )}
        {automationRulesStatus === 'loading' && automationRules === null && (
          <p className="settings-note" role="status">{t("正在读取规则")}</p>
        )}
        {automationRules !== null && automationRules.corrupt !== null && (
          <p className="settings-note" role="alert" data-testid="automation-rules-corrupt">
            {t("这个应用的规则数据不可用，已被清除：{0}（{1}）。需要重新生成规则。",
              automationRules.corrupt.message, automationRules.corrupt.code)}
          </p>
        )}
        {automationRules !== null && automationRules.corrupt === null && !automationRules.allowed && (
          <p className="settings-note" role="status" data-testid="automation-rules-not-allowed">
            {t("{0} 不在白名单里：这些规则不会被任何事件用到。", automationRules.packageName)}
          </p>
        )}
        {automationRules !== null && automationRules.corrupt === null && automationRules.allowed
          && automationRules.rules.length === 0 && (
          <p className="settings-note" role="status">{t("这个应用还没有规则。")}</p>
        )}
        {automationRules !== null && automationRules.rules.length > 0 && (
          <ul className="settings-note" data-testid="automation-rule-list">
            {automationRules.rules.map(rule => (
              <li key={rule.id}>
                <span>{rule.id}</span>
                <span>{rule.actionKind}</span>
                <span>{t("{0} 个选择器", rule.selectorCount)}</span>
                <span>{t("最多 {0} 次", rule.maxActions)}</span>
                <span>{rule.enabled ? t("已启用") : t("已停用")}</span>
                <button className="button button-secondary" type="button"
                  onClick={() => toggleAutomationRule(rule.id, !rule.enabled)}
                  disabled={automationRuleLocked || !automationRules.allowed}>
                  {automationRulePending === rule.id
                    ? <Loader2 className="spin" size={18} />
                    : rule.enabled ? t("停用") : t("启用")}
                </button>
                {/*
                  「编辑」只发起一次读回（startEditRule）：原生 update 是整条替换，
                  读不回全文就打不开表单——打开一张空的，用户一保存就把选择器整片抹掉了。
                */}
                <button className="button button-secondary" type="button"
                  aria-label={t("编辑规则 {0}", rule.id)}
                  onClick={() => startEditRule(rule.id)}
                  disabled={automationRuleLocked}>
                  {automationRulePending === rule.id
                    ? <Loader2 className="spin" size={18} />
                    : <Pencil size={18} />}{t("编辑")}
                </button>
                <button className="button button-secondary" type="button"
                  aria-label={t("删除规则 {0}", rule.id)}
                  onClick={() => setAutomationRuleConfirmDelete(rule.id)}
                  disabled={automationRuleLocked}>
                  <Trash2 size={18} />{t("删除")}
                </button>
                {automationRuleConfirmDelete === rule.id && (
                  <div className="automation-rule-delete-confirm" data-testid="automation-rule-delete-confirm">
                    <p role="alert">
                      {t("确认删除规则「{0}」？该规则及其所有选择器和动作将被永久清除，无法恢复。", rule.id)}
                    </p>
                    <button className="button button-secondary compact-button" type="button"
                      onClick={() => deleteAutomationRule(rule.id)} disabled={automationRuleWriting !== null}>
                      {automationRuleWriting === 'delete'
                        ? <Loader2 className="spin" size={18} />
                        : <Trash2 size={18} />}{t("确认删除")}
                    </button>
                    <button className="button button-secondary compact-button" type="button"
                      onClick={() => setAutomationRuleConfirmDelete(null)} disabled={automationRuleWriting !== null}>
                      {t("取消")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {/*
          读回 / 写入失败的原因：原样展示桥回来的文案，不改写也不吞掉。
          表单没打开时提示显示在卡片里——「编辑」读回失败正是这种情况：
          这里**只会出现这段原因，不会出现任何输入框**。
        */}
        {automationRuleError !== null && automationRuleDraft === null && (
          <p className="settings-note" role="alert" data-testid="automation-rule-write-error">
            {automationRuleError}
          </p>
        )}
        {automationRuleDraft !== null && (
          // key 带上方式与标识：换一条规则编辑时表单重建，草稿不会带着上一条的内容。
          <AutomationRuleForm
            key={`automation-rule-${automationRuleDraft.mode}-${automationRuleDraft.rule?.id ?? 'new'}`}
            packageName={rulesPackage}
            rule={automationRuleDraft.rule}
            mode={automationRuleDraft.mode}
            defaults={automationRuleDraft.defaults}
            busy={automationRuleWriting !== null}
            error={automationRuleError}
            onSubmit={saveAutomationRule}
            onCancel={closeAutomationRuleForm}
          />
        )}
      </div>
      {/*
        「每应用参数」：按应用的暂停开关 + 新建规则的三个默认值。
        单独一块是刻意的——它改的是「这个应用的行为边界」，与规则正文无关，
        放同一张卡里会让人以为保存参数会连规则一起动。
      */}
      <div className="settings-subsection" aria-labelledby="accessibility-automation-app-config">
        <div className="section-title">
          <span className="section-icon"><SlidersHorizontal size={19} /></span>
          <div>
            <h3 id="accessibility-automation-app-config">{t("按应用配置")}</h3>
            <p>{t("单应用暂停与新建规则默认值")}</p>
          </div>
        </div>
        {rulesPackage === '' ? (
          <p className="settings-note" role="status" data-testid="automation-app-config-no-package">
            {t("请先在上方选择目标应用")}
          </p>
        ) : (
          // key 带上包名：换应用即重建表单，草稿不会带着上一个应用的数字。
          <AutomationAppConfigForm
            key={`automation-app-config-${rulesPackage}`}
            packageName={rulesPackage}
            detail={automationAppConfig}
            status={automationAppConfigStatus}
            busy={automationAppConfigWriting}
            locked={automationRuleLocked}
            error={automationAppConfigError}
            onSave={saveAutomationAppConfig}
            onReload={() => selectRulesPackage(rulesPackage)}
          />
        )}
      </div>
      </>}
    </>
  )
}
