# Agent 须知：这些取舍是刻意的，不要当缺陷改回去

本文件记录**看起来像漏洞、其实是有意为之**的实现决策。后续 agent 在 review、重构或"修 bug"时，
请先读完本文再动手：下面每一条都曾经是真实缺陷的修法，改回去会重新引入问题。

Git 提交/发布规范见 [`.agents/rules/git-workflow.md`](.agents/rules/git-workflow.md)（中文、约定式提交、
发布说明写在 `docs/releases/发布说明-<版本>.md`）。文档放置规范见 [`.agents/rules/docs-layout.md`](.agents/rules/docs-layout.md)：唯一文档根是 `docs/`，根目录只留多语言 README、`AGENTS.md`、`LICENSE` 与 `THIRD_PARTY_NOTICES.md`。

## 1. 不要恢复「打开应用自动进入 Harness」

- `RuntimeSettings` 里的 `autoLaunch` 字段**已整体移除**（前端 types/validation/browser、原生
  RuntimeModels/RuntimeStore/MobileRuntimePlugin 都没有它了）。入口只认用户点击。
- `openHarness` 里的运行期守卫不要删：只有非空字符串才当 `sessionId`，其余一律 `undefined`。
  按钮曾经写成 `onClick={onLaunch}`，React 合成事件被当成 `sessionId` 传给 Capacitor，
  序列化抛 `Converting circular structure to JSON`，promise 永不 settle，界面一直转圈到看门狗超时。
- 首页接线必须是箭头函数（`onLaunch={() => launchHarness()}`），不要改回 `onLaunch={launchHarness}`。

## 2. 启动器首页空闲态**不要**写「正在打开 Harness 对话」

自动启动移除后，开机停在首页是常态。文案按状态区分，只有真的在打开/停止时才用进行时：

| 状态 | 标题 | 卡片标题 | 说明 |
|---|---|---|---|
| 空闲·已就绪 | 对话已就绪 | 点击「打开对话」开始 | 打开对话时才会启动本机服务。 |
| 空闲·服务已在运行 | 对话已就绪 | 点击「打开对话」进入对话 | 本机服务正在运行，打开后即可继续对话。 |
| 打开中（`busy === 'launch'`） | 正在进入对话 | 正在打开 Harness 对话 | 正在启动本机服务并进入对话… |
| 停止中（`busy === 'stop'`） | 正在停止运行环境 | 正在停止本机服务 | 停止完成后即可重新打开对话。 |

用户报过的原话就是"启动器首页正在打开 harness 的表述不恰当"——空闲态写进行时会让人以为卡在启动流程。
`src/App.test.tsx` 里有四条用例钉住这四种状态，别为了让文案"简洁"而合回一套。

## 3. 不要给每次启动加回 PRoot `dsh --version` 自检

`RuntimeLaunchResolver.verifyGuest` 在「启动档来自缓存 + 已证明完整启动成功」时会**跳过探测**，
这是启动提速最大的一块（一次 PRoot+node 冷启真机约 1~3 秒）。

- 缓存只在 `RuntimeSupervisor.startHarness` 走到 RUNNING 之后写入（`markGuestVerified`）；
  **探测通过不算**——探测只跑一条命令，证明不了 node/dsh/端口/鉴权入口都能起来。
- 失效口径不要删：任何启动失败（含非受控异常）、安装/更新/同版本重装/版本切换/清空/中断恢复
  （`RuntimeStore.updateInstalledManifest` / `invalidateInstalledManifest`）都会失效；令牌缺失、
  类型损坏、旧前缀一律按未验证处理，照旧探测。
- **失效标记必须是进程级的**（伴生对象上的 `@Volatile`），不能退回实例字段：调用方会按需现造实例
  （`RuntimeStore.invalidateInstalledManifest` 里 `from(context).invalidate()`），实例字段的失效
  会随那个临时对象一起丢掉，而真正决定跳不跳过自检的是 `RuntimeLaunchResolver` 持有的另一个实例。
  磁盘删除失败时，靠这个进程级标记兜住「继续信任旧令牌」的最坏情况。
- 跳过时仍会每次校验 `RootfsIntegrity.verifyLinks`（链接类损坏）与 `prepareLaunchFiles`
  的 loader 实测（运行器类损坏）。只有"仅影响 `dsh --version`"的损坏会推迟到拉起阶段报错，
  且失败会立即失效缓存，用户重试一次就拿到精确错误码。

## 4. 不要回滚启动等待参数

- `HarnessStartupTimingPolicy.STABILITY_MS = 200`（原 600）：那 600ms 是拿到 401 之后的纯等待，
  真正决定耗时的是 dsh 打印鉴权入口的时刻。更晚的退出由 `watchHarnessProcess` 收尾
  （阶段回落 + 通知 + 诊断），不是静默。
- 轮询自适应：启动前 2.5 秒 100ms，之后 200ms。按"启动已过时长"切换而不是按次数。
- `RuntimePreparationReuse`：同一次启动里 `verifyGuest` 与 `launch` 各准备一遍运行时是无意义重复
  （DNS/hosts 写入带 fsync、沙箱脚本、loader 实测）。去重只在启动事务内、按运行时指纹；
  事务外（终端/插件管理/自检）仍然每次重做。

## 5. 预启动开关 `prewarmHarness` 的"多余逻辑"都是必要的

默认关闭。打开后**只调 `startHarness`，绝不调 `openHarness`**（不替用户跳页面）。以下逻辑不要简化：

1. **触发口径是「设置由关变开」，而且要区分相位**（`prewarmSettingSeen`）：
   - `phase === 'running'` 时**当场消费**这次变更。这是「用户手动停止后不被重新拉起」的守卫：
     开机那一次判定看到 running，若不消费，用户点「停止」把相位带回 ready 时，这次由关变开会被当成
     "条件尚未成熟、留着待触发"，刚被用户关掉的服务立刻又被拉起。
   - 其余未就绪条件（下载解压 / 停止中 / 有待更新 / 还没配模型凭据）**不要提前消费**，留到条件
     成熟的那次渲染再补做；提前消费会让用户"开了开关却要等下次冷启动"，并且全程没有任何提示。
   - 关掉开关要**当场复位** `seen`，否则「关掉再打开」会被当成已经触发过而静默跳过。
   - 总之：不要把它简化成「只看相位」或「只看设置」——两个维度都要。
2. **`prewarmInFlight` 落定即清空**。留着已完成的 promise，之后"先停止、再打开"会拿到过期的
   running 快照，于是跳过 `startHarness` 直接打开，用户收到 `NOT_RUNNING` 错误。
3. **用户中途点「打开对话」时等待在飞的预启动**（带 `HARNESS_START_TIMEOUT_MS` 上限），
   不要并发再发一次 `startHarness`：原生对重复启动会立刻回报"还没运行"，紧接着的打开就失败。
4. 只在 `phase === 'ready'` 时真正发起预启动（不是 `installed`）：避免与运行中/停止中/下载解压竞态。
5. 保存语义照 `overlayBallEnabled`：**省略 = 不改**。否则一次只带部分字段的保存会把用户已开的预启动悄悄关掉。
   缺键读取按 `false`，老用户升级后行为不变。

## 6. 不要删打包脚本里的目录排序

`scripts/build-embedded-runtime.py` 的 `add_windows_tree` 里对 `directory_names` / `file_names`
排序是有意的：`scandir` 顺序由文件系统决定（ext4 是哈希序），同一 inode 的多个硬链接里
"谁先被看到"决定谁落成实体条目。CI 上因此出现过 `git-add` 抢到实体、`git-core/git` 变硬链接，
`Runtime packaging self-check` 随机失败（同一提交两次运行结论不同）。
排序同时让同一份输入的 bundle 字节序稳定（便于比对 sha256）。

## 7. 不要放宽 `mobile-compat-contract` 里的 stopRuntime 断言

`scripts/mobile-compat-contract.test.mjs` 要求 `stopRuntime` 在 `harnessStartGeneration.incrementAndGet()`
之前先 `harnessOpenRequests.invalidate()`。这不是格式洁癖：不失效在途的打开请求时，用户点"停止"后
排队的打开请求仍会开一层 HarnessActivity，出现"停掉了却冒出对话页"。别把它改成可选匹配。

## 8. 诊断字段 `elapsed_ms` 是启动耗时的唯一客观口径

`MobileRuntimePlugin.startHarness` 在 `HARNESS_START` 事件里记 `elapsed_ms`（成功与失败都记）。
没有它，"启动变快了"只能靠体感，无法与"这次网络好"区分。字段在白名单内（纯数字，无路径/凭据），
不要因为"多一个字段"删掉。导出日志里形如：

```
2026-10-20T01:00:00Z|INFO|HARNESS_START|result=ok|phase=running|elapsed_ms=1834
```

- `HARNESS_START.elapsed_ms` 仍是从原生接单到服务就绪的总耗时。分段只记本次实际进入的步骤：`version_ms` 是独立 Harness 的检查和准备，`plugins_ms` 是插件迁移、恢复与修复，`preflight_ms` 是访客自检判定（命中缓存也会计时，是否跳过看 `reason=guest_verified`），`ready_ms` 是进程拉起后等待鉴权就绪和稳定性复核。锁等待、设备桥和其他准备也算在总耗时里，不能用分段之和代替总耗时。失败仍保留已进入步骤的耗时。
- `HARNESS_PAGE|phase=commit_visible|elapsed_ms=…` 单独记录从 `openHarness` 接单到 WebView 首次提交本机页面。它不代表输入框已可用；窗口重建、页面刷新不重复记。服务已运行时可能只有页面记录，预启动与点击也可能重叠，不能把两条记录简单相加当作用户等待时间。旧版 0.4.9 没有分段字段，可用 `CREDENTIALS` 与 `HARNESS_START` 的时间戳差粗估拉起进程到服务就绪的时间。

## 9. 桥接线程不要阻塞

`openHarness`、`startHarness` 必须走 `execute(call)`（后台线程池）而不是 `resolveWhileActive`
（在 Capacitor 串行桥线程上同步执行）。获取运行时凭据要等生命周期锁，阻塞桥线程会让**所有**桥调用排队。

## 10. 发布版不要打开 R8 混淆

`android/app/build.gradle` 的 `release` 是 `minifyEnabled false` + `shrinkResources false`，
原因写在 `docs/android.md` 的「构建策略：发布版不混淆代码」里，别只看着两行就当成遗留配置：

- 体积 98% 是 rootfs，R8 省下的几百 KB 没有实际意义；
- Shizuku 的 UserService（按类名起服务）、Capacitor 插件注册、`FileProvider` 的 authority
  解析都按名字工作，混淆后只会表现为「连接超时」「文件操作失败」这类误导性报错；
- `shrinkResources false` **不等于**资源名没被改：AGP 仍会把 `res/xml/network_security_config.xml`
  改成 `res/8G.xml`，那个开关是 `android.enableResourceOptimizations`，别拿前者推断后者。

要打开混淆必须同时补保留规则、做真机验证（启动/Shizuku/分享打开文件/插件管理），并回写本条。

## 11. 长操作进行中，启动/打开必须快速失败，不能排队

安装、修复、Harness 版本的 npm 安装、插件安装、版本切换、运行库下载与重置都会长时间持有
`MobileRuntimeController.lifecycleLock`（Harness npm 安装上限 20 分钟）。启动请求若排在锁后，
界面会停在「正在进入对话」，安装结束还会替用户把 Harness 拉起来——比直接报错更糟。

- `RuntimeOperationGate` 与两把包装是刻意设计：`withLongOperationLock` **先**
  `operations.begin()` 再拿锁；`withStartOperationLock` 通过 `operations.withStartLock`
  在拿锁前后检查长操作，按 100ms 一片等锁、每片之间重查闸门（有长操作登记即快速失败）。不能退回「先检查再无限等锁」，否则两步之间
  安装抢到锁时，启动仍会排队。也不能退回「100ms 拿不到锁就报忙」：开机时状态读取、设置保存等
  普通短持锁者会被误报成「Harness 版本操作正在进行」（用户报过的真实 bug）；无长操作时等待以 15 秒封顶。
- 新增长操作必须走 `withLongOperationLock`。纯读取列表/检查传 `enabled=false`；Harness
  版本列表会探测访客环境、刷新脚本和恢复未完成的切换，因此也必须登记长操作。
- 拒绝用独立受控码 `RUNTIME_OPERATION_BUSY`，不要复用 `RUNTIME_BUSY`：后者描述的是
  「Harness/终端还在跑，先停掉」，这里描述的是「安装类操作还在跑，等它完成」。
- 前端 `harnessVersionBusy` 只是提前禁用与文案；原生闸门才是兜底，两者都要保留。
- `harnessVersionBusy` 期间首页禁用启动、环境页隐藏「保留数据修复」：npm 安装时
  `runtime.phase` 仍是 `ready`，但它不是可操作的空闲态。
- 回归入口：
  `android/app/src/test/.../RuntimeOperationGateTest.kt`、
  `RuntimeOperationGateContractTest.kt` 与 `src/App.versions.test.tsx` 的
  「Harness 版本安装期间不能排队启动」用例。

## 12. 根通道分级放宽、dsh 官方审批与 App 警告确认页不要退回硬拦截或单布尔

2026-11-22 起（承接 2026-11-08 的 `off`/`read_write` + `strict`/`maximum` 双层结构），根通道静态围栏由「直接硬拦截」演进为**四级风险分类（`RootCommandGuard.classify` 唯一真源）× 双层用户授权**：

- **Tier 0（`LOW`）**：常规只读诊断、`/data/local/tmp`、`/data/adb/modules/<id>` 与 `/dev/null` 重定向直接放行。
- **Tier 1（`ELEVATED`）**：原 `STRICT_RULES`（`mount`/`dd`/`insmod`/`setprop`/写 `/proc/sys` 与非空 `/dev/*`）及动态脚本（`$(...)`/反引号/`sh -c`/`eval`/`source`）。
  - `maximum` 档直接放行；
  - `strict` 档走 **dsh 官方审批**（`ctx.approval.request()`，`displayReason` 展示命令预览，`reason` 仅记脱敏分级以保护会话日志）；
  - 当 dsh 会话处于 `danger-full-access`（`approval.effectivePolicy === 'never'`）时**尊重 dsh 授权**直接凭 `challengeId` 放行，切勿盲目调用 `ctx.approval.request()`（dsh 对 `never` 会直接静默返回 `rejected`）。
- **Tier 2（`HIGH`）**：电源（`reboot`/`poweroff`/`svc power`）、关 SELinux、停关键系统服务、核心分区写入、嵌套 `su -c`/`adb shell`。不再硬拦截：dsh 处于 `ask` 时先走官方审批，最终执行**强制经 Android 宿主 `RootApprovalCoordinator` 打开 `RootCommandApprovalActivity`（应用警告确认页）**。
- **Tier 3（`CRITICAL`）**：bootloader/recovery/fastboot、`/dev/block` 读写、`rm -rf /data` 等数据销毁、`/dev/mem`、`/proc/kcore`。**不再硬拦截**，但**必须打开应用极危警告页**展示完整脚本、命中规则、强制勾选确认框与系统身份确认（生物识别/锁屏凭据；无锁屏设备降级二次弹窗）。
- **不可被访客绕过**：PRoot 单 UID 访客不可自报批准绕过 Tier 2/3；`RootApprovalRegistry.consumeDshApproval` 仅允许兑换 Tier 1，且 `RootExecutionGrant` 构造器为 `internal`，只有 `RootApprovalCoordinator` 在原生确认页结单后才能为 Tier 2/3 签发凭证。
- Root 命令按护栏分级执行，Shizuku 与副屏 Shell 按「AI 高危操作控制」校验命中的细分权限。Root 沙箱解除与跳过应用确认的设置已移除。
- 危险命令仍按**命令位置 + 参数路径**匹配（`echo "run mount now"`、`echo reboot`、`2>/dev/null` 放行，`normalize()` 把换行变 `;` 防止多行漏判）。
- 设置页仍保留快捷手动电源按钮（`MobileRuntimePlugin.requestDevicePowerAction` 经系统身份确认执行编译期常量 `reboot` / `reboot -p`）；AI 发起的电源脚本一律走 `shell` → `HOST_CONFIRM` → `RootCommandApprovalActivity`。
- 实测设备上沙箱降级（`PROPAGATION_FAILED` + `BLOCK_MASK_SKIPPED` + `HARDENING_UNAVAILABLE`）必须如实显示，不能把 `maximum` 说成「已隔离」。
- 不要把 0.3.9 报告里的 `ls /data/data` / `pm list packages` 等隐私词表加回护栏。
- 回归入口：`RootSecurityTest.kt` 的四级分类、`RootApprovalRegistry`、`RootApprovalCoordinator`、`RootCommandRunner.runApproved` 与 `DeviceBridgeServer` 端到端用例；`scripts/mobile-device-tools.test.mjs` 的 dsh 审批与 `danger-full-access` 用例；`RootEngineCard.test.tsx`。

## 13. 认证预载必须随 APK 刷新到已安装运行时

`scripts/mobile-auth-preload.cjs` 是**唯一源文件**；构建时由
`generateAuthPreloadAsset` 生成 `assets/support/mobile-auth-preload.cjs`，每次启动事务里再由
`MobileAuthPreload.install` 原子写入当前运行时的 `/usr/local/lib/dsh-mobile-auth.cjs`。

这不是多余的重复：运行时可以独立于 APK 安装、切换和回退，只更新 APK 里的预载不会影响设备上
已经解压的旧 rootfs。而旧预载把 dsh 令牌的发现押在 stdout 截获上，插件日志先打印一个带
`token=` 的地址就会猜错，外置浏览器随即落到 dsh 的 401 页。不要在 assets 里手抄第二份预载，
也不要删掉启动事务里的刷新；二者任一缺失，都会让旧运行时继续跑旧鉴权逻辑。

回归入口：`MobileAuthPreloadTest.kt`、`scripts/mobile-compat-contract.test.mjs` 的
「installed runtimes receive the APK auth preload before every launch」。

## 14. 语言白名单与词典键的三处同步（新增语言时）

界面语言现在有五个：`zh-CN`（源语言）/ `zh-TW` / `en` / `ja` / `ko`。新增或调整时，
以下三处 + 两处资源必须同时改，少一处就是「切了语言但某些屏幕还是中文」：

1. `src/i18n.ts` 的 `LANGUAGES`（唯一白名单，`isLanguage` 由它派生）；
2. `Android AppLanguage.SUPPORTED`（原生偏好、通知、悬浮球都走它）；
3. `res/values-<语言>/strings.xml`（`scripts/check-android-resources.py` 会挡缺键）；
4. `src/locales/<语言>.ts` —— **键必须是 src 里的简体原文**（`t()` 用它查表），
   不是翻译后的文字；`src/i18n.keys.test.ts` 校验「键都来自 en.ts」与九成覆盖率；
5. `src/downloadTelemetry.ts` 的 `DURATION_UNITS` 之类按语言分支的格式化表。

不允许把这五个值散落在新的 `=== 'en'` 判断里：`Language` 是联合类型，
`LANGUAGES` 是运行时白名单，两处任一漏改都会退化成「非法值当没选过」。
Harness 运行时本身只认 `zh`/`en`，`RuntimeStore.syncHarnessLocale` 集中做映射
（繁→zh，日/韩→en），不要在别处再写一份。

## 15. 硬链接自检项**不要**加回来

访客脚本的 `checkHardlink`、结论码 `HARDLINK_DENIED`、标签「硬链接（原子写入的前提）」已于
2026-11-22 **整体移除**。自检载荷现在是 **17 项 = 访客脚本 13 项（10 项链路 + 3 项编译能力）+ 宿主 4 项**，
契约顺序里 `attachments` 之后直接是 `rg`（`rg` 仍在索引 9）。

- **为什么移除**：P0-1（`write` 新建文件）与 P0-2（附件落盘）两条路径都已经在 pnpm 补丁里回退到
  `rename`（见 [`docs/design/运行时补丁与dsh写入回退.md`](docs/design/运行时补丁与dsh写入回退.md)），
  访客内 `link(2)` 被拒**不再等于写入失败**。探针于是不再指示任何真实故障，却会在每台 PRoot 访客上
  每次都报一条 `fail`，把自检面板的四条红项里固定占掉一条。
- 用户已明确决定**不为硬链接重做 root（运行时根）适配**，所以「补硬链接支持让探针变绿」不是待办；
  把探针加回来等于把一条已知无动作项的告警重新塞给所有用户。
- 这是**契约变更**，四处必须同时改：访客脚本 `runtime-self-check.cjs`、
  `RuntimeSelfCheckPolicy`（id 白名单 + 码表）、前端 `src/runtimeSelfCheck.ts`（id/码/标签/文案）、
  `scripts/runtime-self-check.test.mjs` 的逐字 ID 列表；测试里另有 `take(13)` 与 17 项断言钉着。
- 兼容口径：旧载荷里若仍带 `hardlink`，Kotlin `sanitize` 丢弃该条（不编造结论），
  前端 `validateSelfCheckReport` 对不认识的 id 直接拒收整份载荷（报「自检项标识无效」）——
  因此**不要**只把 id 加回白名单、脚本却不产出：两边必须一致。
- 代价要说清：设备上 `write` 新建文件或图片附件落盘失败时，自检不再单独指认「可能是硬链接被拒」。
  此时看 dsh 报错原文（`EACCES: permission denied, link ...`）与上面那份回退文档。
- `RuntimeCommand.prootArgv` 在 `env -i` 后只给 Harness 会话传入固定的 `ANDROID_ROOT=/system`。
  仅设置外层 `hostEnvironment` 会被清空，导致插件无法选择 Android 备份回退。不要全局把硬链接替换成复制或重命名，
  有些[插件维护锁](docs/design/插件管理.md#访客硬链接与插件维护锁)会核对 inode 和链接数。回归见 `RuntimeCommandSecretTest.kt`。

## 16. 应用内配色只看外壳的 surface，不要交回页面的 `prefers-color-scheme`

同步过主题的 DSH 页面，文字与底色必须由**同一个开关**决定。2026-11-24 的修法（用户报
「应用白字 / 通知黑字」与「黑字压深底」）就是这条，别把判据改回媒体查询：

- 判据是 `HarnessThemeBridge.pagePalette(surface)`：surface 的 WCAG 相对亮度 `> 0.179`
  用浅色调色板（黑字），否则深色调色板（白字），与 `src/theme.ts` 的 `--on-blue` 同一口径。
  写 `data-dsh-theme-resolved` + `--dsh-theme-label-*`；`android.css` 用
  `html[data-dsh-theme-source='shell'][data-dsh-theme-resolved] body`（0,2,2）把官方
  `--dsw-alias-label-*` 接到那三个变量上，压过 `body[data-ds-dark-theme]`（0,1,1）。
  **不要**改官方两套根值（外置浏览器没有外壳同步，会跟着错乱）。
- `system` 模式在桥里也**不查系统**：同步过来的 surface 是外壳在它自己解析出的明暗下算好的；
  WebView 的 `prefers-color-scheme` 跟的是宿主 Activity 的 uiMode（本应用允许外观与系统不同），
  拿它判深浅必然与底色分家。
- 注入脚本会把 `body[data-ds-dark-theme]` 与 html 的内联 `color-scheme` **对齐**到那个结论。
  这是仲裁，不是第二个写入者：值一致就不回写，不会与页面的 `apply` 形成环。删掉它，页面
  运行期 apply 一次就翻回旧排版（边框、代码块、提示气泡全挂在同一个属性上）。
- `android.css` 顶层**不许**出现 `!important`（子模块测试逐条扫）：它对付不了内联样式，
  真正的解法是上面的内联对齐；强制声明只属于窄屏/粗指针查询。
- 注入时机分两层：Activity 里 `installDocumentStart`（document-start，首帧就对）+
  `onPageFinished` 的 `apply()` 兜底；脚本自己等 body（短轮询 + DOMContentLoaded/load +
  documentElement 的 childList/样式 observer），body 被重建也会补上。脚本里带的是**当前**
  主题常量，所以值变了必须用 `replaceDocumentStart` 换注册；取消同步要撤注册并跑
  `RESET_SCRIPT`（从没同步过的页面上它必须零副作用）。注册只归 `attached` 那块页面，
  浮层小窗的 `apply()` 不能把注册抢走。
- 通知的**文字**颜色由 SystemUI 按自己的深色模式绘制，只对齐强调色（`setColor`），
  不要给通知写死 `#FFF`/`#000`。
- 回归入口：`android/.../HarnessThemeBridgeTest.kt`、
  `scripts/android-theme-contract.test.mjs`（两端令牌/色值契约 + jsdom 里跑真实注入脚本）。

## 17. 应用更新只下载启动器，运行时由用户单独更新

- 「应用更新」只下载单启动器 APK，覆盖安装保留现有运行时、设置、会话与文件。若应用与运行时都要更新，
  先更新启动器并重新打开应用，再由用户到「设置 → Ubuntu 运行时」手动选择在线版本。运行时安装继续走
  已有确认与备份流程。首次安装启动器时，可按构建固定的清单下载运行时，支持断点续传和 SHA-256 校验。
- 自 v0.4.8 之后的发布起，旧客户端读取的 `app-release.apk` 是默认单启动器。
  `AppReleaseCatalog` 读取的 `app-remote-release.apk` 是同一份签名 APK 的逐字节副本。
  过渡期继续提供内置运行时的 `app-offline-release.apk`，供用户按需离线安装。
  v0.4.8 的历史发布中，`app-release.apk` 是离线完整版，`app-remote-release.apk` 是单启动器。
- 两种构建共用包名 `io.deepseekharness.mobile` 和现有团队签名。发布流水线检查两种构建的签名与
  运行时内容，并在草稿发布前核对两个启动器文件内容一致。
- 下载速度与预计剩余时间由 `useDownloadTelemetry` 每三秒刷新，已用时间每秒刷新，进度条按字节更新。
- 回归入口为 `scripts/app-update-contract.test.mjs`、`scripts/mobile-compat-contract.test.mjs`、
  `scripts/release-lifecycle.test.mjs` 和 `src/downloadTelemetry.test.ts`。

## 18. 发布运行时保留 pnpm 浅层依赖布局

- PRoot 下 Node 的模块查找会重复遍历目录、解析链接和读取包清单。2026-12-11 在小米 14 Pro 隔离测试包里，仅替换为[候选构建 `075b8f23`](https://github.com/dphmoblie/deepseek-harness-android/actions/runs/48709079290) 中的 `/opt/dsh` 和 `/root/.dsh/profiles/node_modules`，其余 rootfs 沿用原环境。在同一应用进程内连续停止、启动服务，五次 `HARNESS_START.elapsed_ms` 的中位数从 12455 ms 降至 9155 ms（缩短 26.5%）。候选组依次为 9656、9818、9084、9125、9155 ms，均命中 `guest_verified`；另一次带访客自检为 10351 ms。
- **不要把这组局部对照写成正式版冷启动或点击到对话可用的耗时。** `HARNESS_START` 从原生接单计到服务鉴权就绪并进入 `running`，不含此前启动器初始化和此后打开页面的时间。验证正式版要安装完整发布运行时，记录 APK、Ubuntu 运行时版本与 Harness 来源（内置或独立），分开测升级首次、应用进程冷启、同进程重启服务和服务已在运行时打开页面。报告样本数、范围和中位数，并区分 `preflight` 与插件迁移、修复是否执行。
- `RuntimePluginManager.prepareForStart` 让升级迁移与普通启动共用恢复、修复判定。先恢复事务与快照；仅当本次未执行恢复、选择内置 Harness、且 `BundledPluginInventory` 确认账本与磁盘一致、无第三方版本副本时，才可跳过一次多余的访客 Node 修复。保留迁移核对和记账；独立版、异常账本、显式修复不能套用这一捷径。
- Android CI 只在临时运行时构建目录的 `pnpm-workspace.yaml` 写入 `nodeLinker: hoisted`，并用 `--frozen-lockfile` 安装。pnpm 11.19 在实测环境里忽略了 `npm_config_node_linker=hoisted`，所以 CI 同时检查根级 `@deepseek-ai/dsh` 是实体目录。构建和回退仍需兼容旧的 `.pnpm` 隔离布局。
- `prepare-hoisted-runtime.py` 将移动设备插件的同版本 peer 统一链接到运行时根实例。保留 `check-runtime-dedupe.mjs` 对根级、嵌套 `node_modules` 和工作区插件的物理副本检查。Cordis 通过模块导出的 `Symbol` 查找服务，同一版本出现两份实体也会让工具调度找不到服务。
- 保留打包时的 profile 链接、`node-pty` 的 ARM64 ELF 检查与 `spawn-helper` 执行位，以及嵌套客户端的旧 WebView 兼容转换。启动器通过旧版 `dsh-app-boot` 的 `.pnpm` 别名刷新对应兼容补丁。浅层运行时的补丁由锁文件在构建时应用。第 13 条的认证预载刷新照常执行。
- `sandbox-runner.sh` 先找浅层 `landlock-run`，再查旧 `.pnpm`。0.4.8 启动器会随启动刷新只有旧路径的脚本。保留新运行时内指向同一包实体的 `.pnpm` 兼容链接，支持先更新运行时的旧启动器。缺失时 Web 仍能起来，错误会在执行沙箱命令或开启沙箱终端时出现。
- 保留 `dsh-app-boot` 对同一次包遍历中真实路径的复用。`O_PATH` 加 `/proc/self/fd` 的候选曾在真机验证中出现启动超时，已由 `826d0cbe` 回退。Node 编译缓存、延迟加载 MCP 和复用缺失目录查询在同机对比中没有稳定收益。跨启动重放模块解析曾单次测到 **4.06 秒**，继续试验时需要覆盖运行时替换、Harness 版本切换、插件增删和符号链接变化，避免重用过期结果。
- 回归入口为 `scripts/build-embedded-runtime.selfcheck.py`、`scripts/check-runtime-dedupe.test.mjs`、`scripts/webview-compat.test.mjs`、`scripts/sandbox-runner.test.mjs`、`MobileAuthPreloadTest.kt`，以及 Android CI 的 ARM64 鉴权和原生终端冒烟。启动提速以同一设备多次测得的 `HARNESS_START.elapsed_ms` 为准，单独记录包含自检的首次启动。

## 19. 最新版之外，至少保留 3 个可从云端重新下载的旧版 Ubuntu 运行时

- 用户更新后可能遇到兼容问题，也可能已经删除本机旧包。即使没有本地缓存或「上一版本」，停止服务后仍须能从
  「设置 → Ubuntu 运行时 → 在线可用版本」选择旧版，确认、备份后重新下载安装。首次安装保留「选择在线版本（含旧版）」入口，按需联网。
- GitHub Releases 至少保留最近 **3 个不同的可用旧版**，最新版另计。每版必须保留原标签、公开下载地址、
  `runtime-manifest.json` 和对应的 `rootfs.bundle`，清单与镜像的 SHA-256 校验都不能省略。只有 APK、
  npm Harness 包、本地回退副本或会过期的 CI 产物均不计数。**3 个是下限，不是自动清理阈值**：
  发布新版本不要覆盖、隐藏或删除旧资产，旧启动器也可能固定引用这些地址和摘要。
- 首页 `RuntimeReleaseCatalog.checkUpdate()` 只推荐一个更新，不能在启动时拉取完整目录。已安装时从首页在线更新或设置进入
  Ubuntu 运行时页，`OnlineRuntimeInstall` 在可操作时自动读取 `RuntimeReleaseCatalog.list()`。不能只显示推荐项等用户点刷新，
  也不能按「比已安装版本新」过滤。单份清单请求失败仍展示其余已验证版本并提示重试；全部请求失败要报错。
- 发布、清理或修改目录时，核对至少 3 个旧版**在应用内可选**、清单与镜像匹配且下载地址可用。失效或撤回的版本不计数，
  数量不足时停止清理并补齐可用旧版。回归入口：`src/App.versions.test.tsx`、`src/App.test.tsx`、`RuntimeReleaseCatalogTest.kt`。

## 20. 官方按需插件的兼容处理放在移动端

- 保留从 npm 下载独立 Harness 的能力。不要为插件问题修改官方前后端、覆写官方包或放宽安装摘要校验。官方安装树与用户的 web 配置目录分开处理。
- Codex 和 Claude Code 子智能体由用户按需下载。切换 Harness 时，只有 `SHARED_PLUGIN_DEPS` 列出且清单匹配的间接依赖可接到当前运行时。升级 Ubuntu 时，`RuntimeTerminalPluginBackup` 搬运包目录，但只恢复原来启用的组合包，不能把上百个普通依赖都写进 `bundles`。
- 官方页重新启用时只更新 `dsh.profile.bundles`。启动器读取时以它为准，在保存快照时清理重复的停用项。下载缺少平台组件时参见[插件管理](docs/design/插件管理.md#官方插件下载后无法使用时的排查)。

## 21. 独立 Harness 先直接启动，仅在出现问题时复核安装包

- 不要在普通冷启动或切换前调用 `verify`、`verifyAndPrepare`，也不要常规遍历 `inventory.json` 逐文件算摘要。
  小米 14 Pro 上独立 npm 版 `0.3.0-rc.4` 的旧启动器曾记录 `elapsed_ms=289079`。改为直接启动后，
  同机两次启动的 `elapsed_ms` 为 35699、24357，`version_ms` 仅 8、2，`ready_ms` 仍有 31175、21584。
  旧版没有分段，无法把全部差值归给校验。第 18 条内置包的数字不能用于估计独立版。
- 仍要检查版本号、目录边界、`ready.json` 和入口文件属性。切换时复用接链进程比对 ABI，普通启动仅在
  profile 核心链接异常或发现官方按需包的实体依赖时重新接链。安装下载来源、锁文件、完整性和原生模块冒烟保持原样。
  `pendingAdaptation` 或 `pendingBridge` 表示上次适配或设备桥更新中断，必须先按预记摘要恢复。
  切换前保留 `RuntimeModuleCache.invalidate(context)`，避免复用旧版模块解析结果。手动复核和安装操作也保留原校验。
- `HarnessLaunchRecovery` 对独立包的自检失败、模块缺失、原生模块错误或进程异常退出最多复核一次、重试一次。
  用户停止、宿主进程创建失败、端口冲突、鉴权入口缺失和超时不得追加全扫描。准备 profile 出错不能判为包损坏。
  重试时各分段耗时累加，总耗时仍看 `HARNESS_START.elapsed_ms`。保留第 3、4 条的访客探测缓存和鉴权就绪判定。
- 切换时保留插件快照、接链、插件修复与声明检查。只有启动代次未变、状态为 `RUNNING` 且进程存活才提交选择。
  中断或失败按 `pending/previous` 恢复，事务登记前失败无需重建旧链接。恢复时旧包确实已失效才回内置，
  链接恢复成功后才清除待恢复记录。回归见 `HarnessLaunchRecoveryTest.kt`、`HarnessSwitchRecoveryContractTest.kt`
  和 `scripts/harness-packages.test.mjs`。

## 22. 独立 Harness 安装优先使用匹配的依赖锁，保留官方新版在线安装

- 「解析依赖版本」15% 是 npm 在求解依赖。安装 `0.3.0-rc.4` 时，电脑空缓存指定 Linux ARM64 的一次求解用了约 297 秒。
  这是安装阶段的单次观测，不能当作手机启动或下载耗时。不要恢复每次删锁再全量解析两遍的流程。
- `assets/support/harness-locks/<精确版本>.json` 只随启动器提供 npm 锁文件。更新锁时按
  `harness-packages.cjs` 的五个直接依赖，在空目录用官方 npm 仓库执行
  `npm install --package-lock-only --ignore-scripts --no-audit --no-fund --os=linux --cpu=arm64 --libc=glibc`。
  核对每个包的来源、SHA-512、核心版本和 ARM64 平台包，用运行时自带的 npm 验证 `ci`。不要提交缓存或依赖目录。
- 版本目录仍由官方 npm 提供。安装时仅在宿主投递摘要、线上主包摘要、运行时依赖和整份锁校验通过后复用。
  未收录版本、主包摘要变化或运行时配置不同都应在线解析。首轮锁合规就直接下载，只有核心依赖版本分裂才重新求解。
  投递文件被替换应中止安装。不得取消原生模块冒烟、安装指纹或切换失败回退。
- 安装专用挂载只在本次安装生效。可复用上次中断的已下载归档，解析元数据仍用本次新缓存。保留 npm 请求和重试计数，
  不向页面或诊断转发 npm 日志正文。回归见 `scripts/harness-packages.test.mjs`、`HarnessInstallFilesTest.kt`、
  `ProcessOutputTailTest.kt` 和 `HarnessVersionsSection.test.tsx`。

## 改动前先跑这些

本机 pnpm 不可用时用 node 直调（PATH 前置 `node` 目录）：

```
node node_modules/typescript/bin/tsc -b
node node_modules/eslint/bin/eslint.js . --max-warnings 0
node node_modules/vitest/vitest.mjs run --reporter=basic
node --test scripts/*.test.mjs
node scripts/gate-check.mjs
cd android && ./gradlew :app:compileDebugUnitTestKotlin :app:testDebugUnitTest
```

若改动涉及启动链路，还应在真机上看 `elapsed_ms` 的实际数值，而不是只看测试绿。
