/**
 * 日志判读：把已在代码或文档里确诊过的错误特征，映射成一句结论与下一步。
 *
 * 为什么需要它：日志原文对用户几乎不可读——`Cannot read properties of undefined
 * (reading 'prepare')` 看不出是插件目录里多了一份运行时副本，`HARNESS_STOP_TIMEOUT`
 * 也会盖住真正的启动失败原因。这里只做**特征识别 + 已有结论的复述**：
 *
 *  - 只匹配已经确诊并写进 `docs/项目状态.md` 的签名，不做自由猜测；
 *  - 措辞一律是「通常是」「若同时看到」，不写成绝对判断；
 *  - 匹配不到就不显示任何东西，宁可不说，也不给编造的结论。
 *
 * 本模块是纯函数、不依赖 React 与桥接，便于单测。
 */

interface LogInsight {
  /** 稳定标识：用于 React key 与用例断言。 */
  id: string
  /** 短标签：一眼看出「看到的是什么」。 */
  title: string
  /** 这个特征通常意味着什么。 */
  meaning: string
  /** 用户可以做什么。 */
  nextStep: string
}

interface LogInsightRule extends LogInsight {
  /** 命中即认为出现了该特征；一律按小写文本匹配。 */
  pattern: RegExp
}

/**
 * 规则表。顺序即展示顺序：越靠前的越常见、越值得先看。
 *
 * 每条规则的依据都写在 `meaning` 里（或指向 `docs/项目状态.md` 的结论），
 * 新增规则前必须先确认结论有代码或真机证据，不能凭现象推断。
 */
const RULES: readonly LogInsightRule[] = [
  {
    // 真机确诊（Android 16 / HONOR）：镜像里没有 bwrap，Landlock 启动器探测也拿不到可用结果，
    // dsh 在要求沙箱的模式下 fail-closed —— 命令根本不执行，所以这条要排在所有泛化规则之前。
    id: 'sandbox-backend-unavailable',
    pattern: /no sandbox backend is usable|sandbox_unavailable/,
    title: '本机没有可用的沙箱后端，命令没有被执行',
    meaning: '这台设备上没有可用的沙箱后端：dsh 在 Linux 上按 bwrap → Landlock 的顺序探测，而报错原文说没有任何后端可用。dsh 在这里是 fail-closed——要求沙箱的模式下命令根本不会执行，报错发生在命令启动之前，不是命令本身失败。',
    nextStep: '在当前 Harness 会话的权限预设中选择 danger-full-access，或输入 /permission danger-full-access 后重试。此模式关闭 dsh 文件系统沙箱和命令审批；仅重启不会改变已有会话的权限。',
  },
  {
    // 上游缺陷（4/4 复现）：显式 undefined 与「省略该键」语义相同，但校验先判它不可序列化。
    id: 'explicit-undefined-argument',
    pattern: /binding arguments must be lossless json|tool_arg_undefined/,
    title: '工具参数被显式传成了 undefined',
    meaning: '这次工具调用把某个参数显式写成了 undefined（不是省略该键），dsh 的参数校验认为它无法无损序列化成 JSON，于是判为非法值。这是已知的上游校验问题，跟设备、运行时版本无关。',
    nextStep: '让这次调用省略该键即可（例如不要写 timeoutMs: undefined）：省略与显式 undefined 语义相同，在上游修复前先按省略处理。',
  },
  {
    id: 'duplicate-runtime-module',
    pattern: /cannot read properties of undefined \(reading 'prepare'\)|module_identity_split/,
    title: '工具调用全部失败（模块身份分裂）',
    meaning: '插件目录里存在第二份 @deepseek-ai/dsh-tools 的真实副本，调度器的 Symbol 对不上，之后每一次工具调用都会这样报错。',
    nextStep: '展开「诊断日志」查找 MODULE_GRAPH 记录：count 大于 1 即确认；然后在插件管理里对相关插件执行修复或重装。',
  },
  {
    id: 'module-graph-duplicate',
    pattern: /module_graph\|[^\n]*result=failed/,
    title: '已确认存在两份运行时模块',
    meaning: 'MODULE_GRAPH 探测到不同真实路径数大于 1，与「工具调用全部失败」是同一个根因。',
    nextStep: '在插件管理中修复或重装日志里涉及的插件，然后重启运行时再探测一次。',
  },
  {
    id: 'plugin-tree-failed',
    pattern: /plugin\(s\) failed to load|plugin tree failed to load/,
    title: '插件无法加载，Harness 未能启动',
    meaning: '冒号后列出的插件名就是无法解析的插件；第三方插件把 dsh 依赖声明为 peerDependencies，版本不匹配时就会这样。',
    nextStep: '按日志里列出的名字卸载或重装这些插件，再重新启动。',
  },
  {
    id: 'missing-credential',
    pattern: /missing_credential|no api key|api key is not|api key missing|缺少凭据/,
    title: '缺少模型凭据',
    meaning: '这一轮对话没有拿到可用的模型 API Key，请求在发出前就被拒绝。',
    nextStep: '到「模型与密钥」保存一次 API Key，然后重新启动运行时让它注入。',
  },
  {
    id: 'invalid-credential',
    pattern: /invalid api key|incorrect api key|\b401\b|unauthorized|authenticationerror|llm_auth_failed|webview_http_401/,
    title: '密钥被服务端拒绝',
    meaning: '请求发出去了，但凭据无效、过期或没有该模型的权限。',
    nextStep: '核对「模型与密钥」里的 Key 与所选模型是否属于同一家供应商。',
  },
  {
    id: 'llm-payment-required',
    pattern: /llm_payment_required|\b402\b|insufficient[_ ]balance|insufficient[_ ]quota|payment required|quota exceeded/,
    title: '模型账号余额不足或额度已用完',
    meaning: '模型服务商返回了余额/额度不足（常见 HTTP 402），导致本轮对话无法继续回复。',
    nextStep: '前往对应模型平台检查账号余额，或在 Harness 对话页内切换为已登录的免费账号/其它可用模型。',
  },
  {
    id: 'llm-rate-limited',
    pattern: /llm_rate_limited|\b429\b|too many requests|rate[_ ]limit/,
    title: '请求过于频繁，模型服务商暂时限流',
    meaning: '短时间内发出的对话请求过多（HTTP 429），服务端要求稍后再试。',
    nextStep: '等待几十秒后再发送，或减少连续重试的频率。',
  },
  {
    id: 'llm-context-overflow',
    pattern: /llm_context_overflow|context_length_exceeded|maximum context length|context window|max-tokens/,
    title: '当前对话上下文过长，超出模型上限',
    meaning: '这一条会话累积的历史消息或文件内容超过了所选模型的单次上下文容量。',
    nextStep: '在 Harness 中新建一个对话，或使用压缩上下文命令后继续。',
  },
  {
    id: 'llm-model-not-found',
    pattern: /llm_model_not_found|model_not_found|does not exist.*model|unknown model/,
    title: '所选模型不存在或当前密钥无权调用',
    meaning: '请求里指定的模型名称未被该供应商识别，或当前账号未开通此模型。',
    nextStep: '在「模型与密钥」中点击获取模型列表，核对模型 ID 是否拼写正确。',
  },
  {
    id: 'llm-server-error',
    pattern: /llm_server_error|webview_http_50[0234]|\b502\b|\b503\b|\b504\b|service unavailable|overloaded/,
    title: '模型服务商服务器暂时繁忙或不可用',
    meaning: '上游模型接口返回了 5xx 服务异常，通常不是本机配置错误。',
    nextStep: '稍等片刻后重试；如持续出现，可在模型平台确认服务状态。',
  },
  {
    id: 'port-in-use',
    pattern: /eaddrinuse|address already in use/,
    title: '本机端口被占用',
    meaning: '上一次的 Harness 进程没有退出干净，端口仍被它占着。',
    nextStep: '在设置里停止运行环境，确认没有残留进程后再启动。',
  },
  {
    id: 'module-missing',
    pattern: /err_module_not_found|cannot find module/,
    title: '运行时文件不完整',
    meaning: 'Harness 需要的模块在运行时里找不到，通常是运行时被中断的更新或未完成的安装。',
    nextStep: '重新安装或更新运行环境（内置包可直接离线安装）。',
  },
  {
    id: 'native-module-failed',
    pattern: /err_dlopen_failed|invalid elf|node-pty.*error/,
    title: '原生模块无法在这台设备运行',
    meaning: '内置的原生模块与设备 CPU 架构或内存页大小不兼容。',
    nextStep: '在设置里查看运行时架构与 ABI 信息，并反馈这段日志。',
  },
  {
    id: 'no-space',
    pattern: /enospc|no space left/,
    title: '存储空间不足',
    meaning: '写入被系统拒绝，安装、解压或会话保存都可能因此失败。',
    nextStep: '清理设备空间后重试；运行时占用可在「后台」里查看。',
  },
  {
    id: 'network-failed',
    pattern: /eai_again|enotfound|getaddrinfo|etimedout|econnreset|llm_network_error/,
    title: '网络请求失败',
    meaning: '下载或模型请求没能连上，多数是断网、DNS 或代理问题。',
    nextStep: '确认设备网络可用后重试；运行时安装支持从断点续传。',
  },
  {
    id: 'webview-renderer-gone',
    pattern: /webview_renderer_gone/,
    title: '系统 WebView 渲染进程被系统回收或崩溃',
    meaning: 'Android 系统因内存紧张或旧版 WebView 故障结束了页面渲染进程，常见表现为对话页突然白屏或闪退回桌面。',
    nextStep: '清理后台占用并重新打开对话；如频繁出现，建议更新手机里的「Android System WebView」。',
  },
  {
    id: 'network-policy-blocked',
    pattern: /network_policy_blocked/,
    title: '页面外部资源请求被网络访问策略拦截',
    meaning: '当前「网络访问」档位只放行本机页面，对话内网页或插件尝试访问外部地址时被安全策略挡下。',
    nextStep: '如确认需要加载外部图片或接口，可到「网络访问」调整为允许 HTTPS 或全部放行。',
  },
  {
    id: 'url-host-not-allowed',
    pattern: /url_host_not_allowed/,
    title: '下载或更新地址被本机安全策略拦截',
    meaning: '应用校验发现下载域名被解析到了本机或私网地址（常见于代理软件开启 FakeIP DNS 或局域网劫持）。',
    nextStep: '如果手机开启了代理/加速器，可暂时关闭 FakeIP 模式或将 GitHub 切为直连后重试检查更新。',
  },
  {
    id: 'chunk-load-failed',
    pattern: /chunk_load_failed|chunkloaderror|loading chunk/,
    title: '页面脚本分片加载失败',
    meaning: '前端组件懒加载未能取回对应脚本文件，可能表现为点击某个功能页无响应或白屏。',
    nextStep: '重新载入应用或重启一次 App；如升级后持续出现，请导出诊断日志反馈。',
  },
  {
    id: 'react-render-crash',
    pattern: /react_render_crash/,
    title: '界面组件渲染时发生崩溃',
    meaning: '某个页面在渲染数据时遇到预期外的结构或前端脚本异常，已被顶层错误边界拦截。',
    nextStep: '请先复制「问题反馈包」或导出诊断日志发给开发者，再点击重新载入恢复使用。',
  },
  {
    id: 'ui-interaction-anomaly',
    pattern: /ui_interaction_blocked|ui_dead_click/,
    title: '检测到界面按钮点击无响应或被繁忙锁拦截',
    meaning: '刚才有按钮在短时间内连续点击未产生界面变化，或被仍在执行中的后台操作静默拦下。',
    nextStep: '先观察页面顶部/底部是否有进行中的任务；如界面长期卡死，请导出日志并重启应用。',
  },
  {
    id: 'bridge-anomaly',
    pattern: /bridge_slow|bridge_event_invalid|bridge_error/,
    title: '前端界面与安卓原生桥接通信异常或响应过慢',
    meaning: '界面向本机原生层发出的请求失败、超时，或收到了不符合预期格式的原生事件。',
    nextStep: '查看同时间点的具体 action 名称并附带问题反馈包提交，便于直接定位对应的功能模块。',
  },
  {
    id: 'session-turn-failed',
    pattern: /session_turn_error|session_turn_blocked|tool_call_failed/,
    title: 'AI 对话回合或工具调用在执行时出错',
    meaning: '这一轮对话中 AI 触发了错误中断、权限/策略拦截，或某项工具调用返回失败。',
    nextStep: '查看同时间条目的 detail 摘要与下方「运行日志」，按具体错误码调整权限、网络或模型设置。',
  },
  {
    id: 'harness-start-failed',
    pattern: /harness_start\|result=failed/,
    title: 'Harness 启动失败',
    meaning: '同一条诊断记录里的 code 字段就是失败原因码，后面的运行日志通常有对应的原始报错。',
    nextStep: '先看同一时刻的「运行日志」，再按原因码处理（缺模块、端口占用、CPU 不支持等）。',
  },
  {
    id: 'harness-stop-timeout',
    pattern: /harness_stop_timeout/,
    title: '停止超时可能盖住了真正原因',
    meaning: '停止旧进程时超时，这条记录本身不是根因，真正失败的信息在它之前。',
    nextStep: '往上翻更早的记录，找第一条 result=failed 或运行日志里的异常栈。',
  },
]

/**
 * 从日志文本里识别已知特征。
 *
 * 命中多条时按规则表顺序返回；文本为空、没有命中或输入不是字符串时返回空数组，
 * 由界面决定不显示任何判读内容。
 */
export function readLogInsights(text: string): LogInsight[] {
  if (typeof text !== 'string' || text === '') return []
  const normalized = text.toLowerCase()
  return RULES
    .filter(rule => rule.pattern.test(normalized))
    .map(({ id, title, meaning, nextStep }) => ({ id, title, meaning, nextStep }))
}
