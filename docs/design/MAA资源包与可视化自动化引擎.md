# MAA v2 资源包与可视化自动化引擎

本设计在既有 `设置 → 自动化` 路由树内原地演进，不新增顶层入口，也不修改既有录制/手工编排组件。

## 模块结构

1. **资源包存储与引擎**（`android/app/src/main/java/io/deepseekharness/mobile/accessibility/`）：
   - `MaaResourcePackageStore.kt`：私有文件存储（`filesDir/automation_packages/<packageId>/`），支持 Zip Slip 与体积/深度防御、`resource/tasks/images/` 图片保留、独立 `state.json` 与测试收件区 `maa.zip` 原子导入。
   - `MaaPipelineParser.kt`：完整解析 `interface_version: 2`（`group`/`preset`/`task`/`option`/`import`），支持 `select`/`switch`/`checkbox`/`input`（含 RE2/J 正则校验与递归嵌套选项）及节点覆写来源追踪。
   - `MaaVision.kt` / `MaaPipelineEngine.kt`：支持 `DirectHit`/`TemplateMatch`（含缩放 LRU 缓存与原分辨率零缩放快路径）/`OCR`/`ColorMatch`（RGB/GRAY/HSV）/`And`/`Or`/`inverse`，及纯 Kotlin 内置通用 Custom 原语；未挂载外部 Python 扩展标记 `externalCustom = true` 并走 L2 受控策略。
2. **三模式执行与 L1–L4 四层兜底**（`AutomationFallbackPolicy.kt`、`MaaAutomationRunner.kt`）：
   - `single_task` / `single_app` / `multi_app` 共享 `workflowActivityLock` 单执行槽。
   - 多应用启动前一次性全量预检；跨应用有序释放/重建副屏；单应用遇到他应用占用副屏时返回冲突信息，需用户确认后 `forceSwitch = true` 切换。
   - L1（重试 → 弹窗守护 → `on_error`）、L2（外部扩展与普通失败拆开；AI 接手需同时满足 Harness 运行/授权/绑定会话，否则降级人工暂停；跳过前强制归位）、L3（闪退最多重启 1 次 + 跨应用隔离）、L4（系统硬闸门 fail-closed）。
3. **横屏优先副屏、PiP 与悬浮窗协同**（`virtualscreen/`、`overlay/`）：
   - 保留既有 `PORTRAIT = 726×1600`、`LANDSCAPE = 1280×580`，新增 `LANDSCAPE_16_9 = 1280×720@240dpi`、`PORTRAIT_9_16 = 720×1280@240dpi` 预设。
   - `VirtualScreenDisplayPolicy.kt` 提供建屏 flag 分档回退与运行防误触锁（暂停立即解锁手操）。
   - `VirtualScreenPipController.kt` 与 `VirtualScreenActivity.kt` 提供原生 PiP（2.39:1 夹取、API 31+ auto-enter 与低版本 `onUserLeaveHint` 兜底）。
   - `OverlayCoordinator.kt` 提供四态单活交接（`inline`/`overlay`/`pip`/`fullscreen`）、副屏小窗与对话小窗竖屏上下/横屏左右自动避让、悬浮球主球置顶、状态环与暂停气泡提醒。
4. **原地可视化 UI**（`AutomationMonitor.tsx`、`MaaWorkbench.tsx`、`AutomationWorkflowPanel.tsx`、`AutomationParameters.tsx`、`VirtualScreenSettings.tsx`）：
   - 手机竖屏顶部全宽 16:9 副屏 + 分段标签；手机横屏自动左右分栏避免裁切。

## 可复现打包与测试包推送命令

```powershell
# 1. 校验 MR3A 资源包兼容性
node scripts/maa-resource-pack.mjs validate --source "G:\maa\MR3A_UI"

# 2. 打包为标准导入包（仅输出到被忽略的 output/ 目录）
node scripts/maa-resource-pack.mjs bundle --source "G:\maa\MR3A_UI" --out "output/mr3a-pack.zip"

# 3. 离线验证推送目标为测试包 io.deepseekharness.mobile.test
node scripts/maa-resource-pack.mjs push-test --source "G:\maa\MR3A_UI" --dry-run

# 4. 连接手机并开启 USB 调试后：安装测试版 APK 并推送配置包（不触碰正式版）
& "D:\android-sdk\platform-tools\adb.exe" install -r "android\app\build\outputs\apk\debug\app-debug.apk"
node scripts/maa-resource-pack.mjs push-test --source "G:\maa\MR3A_UI"
```

推送完成后，在测试版 App 内进入 `设置 → 自动化 → 运行控制与规则 → 新建 / 录制工作流 → 从测试收件区导入` 即可一键完成校验并打开可视化工作台。

## 执行语义与运行观测（2026-12-27）

针对导入资源包执行器离线复现出的循环、误报完成、等待放大与历史丢失问题，执行器与 runner 补了以下语义。修改相关代码前先读这一节，别把兜底改回去。

### 跨节点循环检测

- 不能只在连续相同 `[JumpBack]` 且点击坐标一致时计数：普通节点跳转会把旧计数清零。现在按**所有命中节点的末尾序列**做后缀周期检测（`A→B→A`、`A→B→C→A` 与 `A→A` 自环都覆盖），最长周期 8。
- 一帧指纹降采样到约 4096 点；画面稳定（默认阈值 0.96）时，多节点周期重复 3 次、自环重复 6 次即判定；画面持续变化时放宽到 6 / 12 次作为硬上限，避免把正常的翻页/点击直到页面变化误杀。
- 周期内任一节点带 `max_hit` 或带 `target` 的 `Count` 计数识别时跳过该周期（配置本身已限次，交给配置语义收口）。`tracePath` 只保留最近 128 个命中，周期检测需要的历史都在其中。
- 判定后发出 `LOOP_DETECTED`（带 `cycle`、`repetitions`、`stable`）并返回 `failed / MAA_LOOP_DETECTED`。**不再**回退到父节点错误分支或上一级路由重试——诊断报告里「检测到停滞 → 返回入口 → 再次进循环」就是旧兜底造成的。旧的 `JUMPBACK_STAGNANT` 事件随之移除。

### 结单语义

`WorkflowExecutionResult.status` 现在明确区分：

| 场景 | status | errorCode |
|---|---|---|
| 正常结束并确认成功（`任务完成`/`✅`/节点名以「完成」「结束」收尾/无提示的 `StopTask`） | `completed` | — |
| 错误出口（focus `任务出错`/`❌`，或节点名含 `任务出错`）无出边且没有可返回的上级（`back` 为空） | `failed` | `MAA_TASK_ERROR` |
| 跳过提示（`跳过`/`未开启`/`非周末`/`当前不为`） | `skipped` | `MAA_TASK_SKIPPED` |
| 警告停止（`⚠️`）或自然走到无出边、无收尾标记的节点 | `unverified` | `MAA_TASK_UNVERIFIED` / `MAA_UNVERIFIED_END` |

- 错误出口**只有在没有上级返回路径时**才以失败结单。`[JumpBack]` 子任务里的「任务出错」是叶子节点，按 MaaFramework 语义返回父列表继续（用本机 MaaFramework v5.16.1 + 最小合成流水线实测：父 `[JumpBack]C` 的 CError 命中后回到父列表继续命中 PError）；MR3A 的「领取奖励」正是通过子任务错误叶子返回父级、最终到达「领取奖励结束」。若在子任务错误节点处直接 fail，会把整条组合任务误杀。
- 普通叶子节点在没有成功/失败标记时不再算完成：`Default_on_error` 这类空尾节点落到根上必须报 `unverified`，否则「找不到下一个节点就 completed」会再次出现。
- 名称含「未完成」的节点不算完成（例如「镜界百器任务未完成」）；`领取奖励结束` 这类无 focus 的收尾节点按资源包惯例算 `completed`。
- `unverified` 在 runner 侧不当作成功：原生执行项/任务会走失败兜底，历史摘要保留原始状态供界面显示。

### 与 MaaFramework v5 对齐的其它执行语义

- **`roi` 节点名引用与 And/Or 子识别**：And/Or 里的节点名引用和 `roi: "节点名"` / `roi_offset` 依赖子识别命中的框。`recognize().sub()` 现在把命中框写回 `boxes[节点名]`（不仅是顶层匹配节点）。MR3A 的 `C级悬赏奖册已购买 = And(悬赏商店识别到C级悬赏奖册, C级悬赏奖册下方是已购买)` 第二个子识别用 `roi: "悬赏商店识别到C级悬赏奖册"`，不保存子框会导致该判断永远失败、反复点击 C 级奖册触发循环。用 MaaFramework v5.16.1 最小 TemplateMatch/And 探针已确认该引用在真实运行时命中。
- **OCR 置信度阈值**：默认 0.3（`threshold` 可为数字或与 `expected` 等长的数组）。低于阈值的 OCR block 不再进入候选，避免把低置信度误识别当命中。
- **`next` 没有可用候选**：列表非空但没有任何存在、启用且未超过 `max_hit` 的节点时立即进入错误分支，不等待 `timeout`（弹窗守护也不做无意义重扫）。`timeout` 仍按上一节的预算切分。
- **`repeat`**：重复过程中单次动作失败不提前中止，最终结果以最后一次动作为准；`repeat_delay` 默认 0，`repeat_wait_freezes` 在每次重复动作前判断。
- **首页检测叶子**：`主页面检测*` 这类无 focus 的叶子按完成处理，供 `back` 归位流判断已回主页。
- **任务级失败不自动重启目标应用**：重启会把游戏退回登录/启动页，后续任务、归位和已积累的页面状态都会报废（实跑中「小屋修炼」失败后重启到登录页，`back` 归位永久等待）。`executeMaaItem` 不再在普通任务失败后 stop/launch 目标应用；`restartOnce` 字段保留给后续 L3 崩溃/挂起恢复入口，任务失败路径不使用。失败由 `failureStrategy` 处理：`pause` 停止、`skip_with_homing` 先跑 `back` 归位并验证完成再跳过（归位失败返回 `MAA_HOMING_FAILED`，禁止盲续），没有 `back` 节点时记录 `HOMING_UNAVAILABLE` 后跳过。

### 完整工作流实测记录（2026-12-27）

真实设备（HONOR AAP-AN00，`io.deepseekharness.mobile.test`，MR3A v1.6.4，11 个勾选任务，`failure=pause`、`restartOnce=true`、`external=skip`）从 MAA 工作台「单应用执行 (11)」跑完整链路时发现：

1. **已修（执行器）**：第一次实跑前 6 个任务完成后在「每日商店」出现 `悬赏商店点击C级悬赏奖册` 低分 OCR（0.468）反复命中（6 次）→ `MAA_LOOP_DETECTED`，随后 `RESTART_APP_ONCE`（旧逻辑没真正重启应用）又在「点击神秘商店」循环。根因是上面的 And 子识别框缺失 + 重试复用旧引擎状态。修复后循环检测仍在（用于兜底真正的死循环），子框缺失导致的假循环消失。
2. **记录、不改配置（MR3A 缺口）**：竞技场点击「开始游戏」后游戏弹出「默认方案…是否切换至该方案」确认框；MR3A v1.6.4 的所有 pipeline 里没有处理这个弹窗的节点（`默认方案`/`是否切换` 均无引用），`点击开始游戏jjc跑酷` 只能等它自己的 600s `timeout` 进错误分支。这属于原始资源缺少的逻辑，不是执行器能通用推断的；按用户要求只记录，不改 MR3A 配置，也不在执行器里写游戏专用弹窗规则。
3. **记录（运行状态约束）**：同样在竞技场结算后，当前节点仍可能在等待自己的 next 列表（`回到了竞技场主页` 未命中）而等到超时；另一次实跑在小屋修炼的「进入了忍者小屋页面」next 列表 20s 未命中后走错误分支。都与游戏当前页面/资源包版本有关，需 MR3A 侧跟进，不作为执行器修复项。
4. **单任务试跑必须对齐初始场景**：完整工作流里「每日商店」开始时游戏已在主页面且已登录。重启后从登录页直接跑单任务会一直卡在 `back` 归位——这类单任务验证必须先跑「启动游戏」（或等价的初始状态准备）对齐主页面场景，不能用重启后的登录页状态冒充完整工作流的前置条件。

### 等待与重试预算

- 节点 `timeout` 是**整个等待**的总预算。策略 `retries` 只把剩余预算均分给各次尝试（显式 `on_error` 时仍强制 0 次重试），不再出现 `480s × 3 = 24min`。
- 每次尝试开始、每秒进度与尝试间重试都会上报 `WAIT` / `RETRY`，字段 `waitElapsedMs`、`waitRemainingMs`、`waitTimeoutMs`、`waitAttempt`、`waitAttempts`；`HIT`/`ACTION_FAILED` 会清掉陈旧等待字段。runner 快照把这些字段透传给工作台与副屏叠加层，实时日志只抽样记录 `WAIT` 防刷屏（历史仍保留节流后的进度点）。
- 等待耗尽后的弹窗守护（`watchdogEnabled`）真正接入执行路径：重扫一次并发出 `WATCHDOG_RESCAN`，再用 `WATCHDOG_RESULT` 的 `recovered` 记录是否恢复；未恢复才进入 `on_error` 或 L2。

### 运行历史与失败现场

- 目录：`filesDir/automation_runs/<runId>/`，`meta.json` + 追加写的 `events.jsonl`；最多保留 60 次运行、单次 20000 条或 4MB 事件。实时界面仍用 400 条环形缓冲，**历史不受它影响**；应用进程退出后未正常收尾的记录在读取时标为 `interrupted`。
- 每次 MAA 运行（含批跑）独立一个 `runId`，原生工作流 runner 也写入同一 store（`source=native_workflow`，事件不写 `matchedText` 原文）。记录只含节点/事件/脱敏配置提示/得分，不写整屏 OCR 或截图。
- `WorkflowFailureStore` 对 `LOOP_DETECTED`、`NODE_FAILED`、`ACTION_FAILED`、`EXTERNAL_UNSUPPORTED`、`TASK_ERROR` 保存现场：元数据 JSON + 最多 4 张 JPEG 帧，帧用 `AutomationWorkflowPreferences` 的 AES-GCM 密钥加密（AAD 绑定 `failure:<runId>:<index>`）。`MANUAL_PAUSE` 不抓帧：`control.pause()` 后取帧会卡在暂停检查上。
- 桥接：`listMaaRunHistory({packageId?,limit?})→{runs}`、`getMaaRunHistory({runId,limit?})→meta+events+failures+eventCount+eventsTruncated`、`getMaaFailureFrame({runId,index})→{runId,index,mime,base64}`。`runId` 统一 `[A-Za-z0-9_-]{6,64}`。
- 前端 `MaaWorkbench` 的「历史」标签与 `AutomationMonitor` 的等待进度/候选节点就是这套数据的消费者；节点图回放用历史事件里的节点命中计数高亮。

### 回归入口

- `MaaExecutionSemanticsTest`：跨 2/3 节点循环、错误空尾与 JumpBack 父节点、跳过/警告/未验证、成功命名收尾、等待预算与进度字段、watchdog。
- `WorkflowRunHistoryTest`：新实例读取、进程中断标记、路径穿越、损坏行、保留窗口、失败帧加密与篡改。
- `output/workflow-lab/diag/loops/verify.ps1`：离线跑真实 MR3A 包（8 个错误空尾、4 个动作拒绝复现、静态帧循环、480s 归位预算、6 分钟启动超时、430 条历史、失败帧加密）；`check.ps1` 已改为断言修复后语义。
