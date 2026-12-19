# Android 架构与安全边界

启动器使用 Capacitor（原生桥接框架）和 React 管理首页、插件与设置。对话由未导出的 `HarnessActivity` 承载，通过 WebView（内嵌网页组件）访问本机 Ubuntu 中的 `dsh web`。`harness-web` 在官方前端上适配安全区、输入、主题和移动导航，不维护另一套消息或会话实现。

启动器不会在安装完成或恢复前台时自行跳进对话。用户从首页明确打开对话或指定历史会话；配置的预启动只提前启动服务。系统智能助理和悬浮球复用已有授权，不代替用户启用设备能力。具体操作见[日常使用指南](operations/使用指南.md)。

## 运行时安装与更新

1. 构建阶段生成 `runtime-manifest.json` 与 `rootfs.bundle`。启动器版固定远端清单地址及 SHA-256，离线版内置经校验的清单与镜像。PRoot 运行器和加载器作为原生库随两种 APK 分发。制作镜像和替换对话前端的脚本不得把临时副本打进安装包。
2. 先校验清单摘要，再解析版本、架构、压缩格式、入口白名单、长度与镜像摘要。远程下载要求 HTTPS，逐跳校验目标地址和解析结果，拒绝私网与回环地址。用户主动配对的设备网关不属于运行时下载源。
3. 下载中断时仅保留应用私有目录内与镜像摘要匹配的分段文件。续传要求 HTTP 206、起点及总长匹配；200 或 416 从头下载，异常范围不继续拼接。只有完整长度与 SHA-256 均匹配才解压。
4. 暂存目录内拒绝目录越界、设备节点、不安全的硬链接及超出数量或解压体积限制的条目。符号链接延后创建。完成后按事务切换根目录，升级时迁移访客用户空间并排除旧令牌和运行时生成物。详见[更新与数据保留](design/运行时更新与数据保留.md)。
5. 应用内更新只替换启动器。首页只检查推荐的运行时更新，完整在线目录由「设置 → 版本管理 → Ubuntu 运行时」按需读取，旧版也可重新下载。独立 Harness 与本机运行时回退分别管理，见[首次配置与版本更新](operations/首次配置.md)。

## 运行时依赖版本钉与 Symbol 身份（dsh 全家桶必须整族同版本）

移动运行时依赖的整个 `@deepseek-ai/dsh` 家族必须**精确钉死在同一版本**（当前 `0.2.2-rc.5`），
并由 `scripts/runtime-profile/pnpm-workspace.yaml` 的 `overrides` 兜底。这不是洁癖，是硬约束：

1. `@deepseek-ai/dsh-tools` 导出 `TOOL_RUNTIME_SCHEDULER = Symbol('@deepseek-ai/dsh-tools.scheduler')`。
2. dsh 的 `ToolRuntime` 服务用这个 Symbol 作为 key，把调度器挂进 cordis 注册表。
3. `dsh-agent-loop` 用 `ctx.tools[TOOL_RUNTIME_SCHEDULER].prepare(call.exec)` 把它取回来。
4. Symbol 是**每个物理模块副本各造一个**。树里只要存在两份 `dsh-tools`，两边的 Symbol
   就不相等，`ctx.tools[symbol]` 得到 `undefined`，于是每次工具调用都在 `.prepare` 上抛
   `Cannot read properties of undefined (reading 'prepare')`——对话本身完全正常，只有工具全挂。

历史事故成因：插件的 `package.json` 用**精确版本**把 `peerDependencies` 钉在 rc.1，而
`@deepseek-ai/dsh` 自己的内部依赖写的是**范围** `^0.1.5-rc.1`（会解析到 rc.2）。pnpm 为了
同时满足两者，额外装了一份 rc.1 → 两份物理副本 → 两个 Symbol 实例。

注意重复副本不一定来自两个版本：同一个版本因为 peer 组合不同被 pnpm 拆成两个虚拟store
条目，同样会产生两份物理模块、两个 Symbol。因此判定必须按物理副本数，而不是只比版本号。

发布运行时在临时构建目录使用 pnpm 的 `hoisted`（浅层依赖布局），减少 PRoot 下重复的目录遍历和链接解析。构建要核对根级 DSH 是实体目录，将移动插件同版本的对等依赖指向同一实例。旧运行时仍可能采用 `.pnpm` 隔离布局，启动器刷新脚本、沙箱工具查找与版本回退必须兼容两者。

永久护栏：

- `scripts/check-runtime-dedupe.mjs [根目录]`：检查根级与嵌套 `node_modules`、工作区插件及 `.pnpm`，按包内 `package.json` 的**真实
  `version`** 归类，不依赖目录名（pnpm 会截断过长的目录名，例如包名被砍成
  `@deepseek-ai+dsh-system-pro`、版本被砍成 `0.1.`），并用文件系统类型区分「包本体」与
  「依赖引用」。任一带 Symbol 的服务包出现 ≥2 份物理副本就打印分组并 `exit 1`。
  默认检查 `scripts/runtime-profile`。
- CI 的 `build-rootfs` 作业在 “Verify runtime artifacts before upload” 步骤里，对构建产物
  `/tmp/dsh-root` 运行该脚本，并把 `dsh-tools` 的物理副本清单打进日志。该断言是**致命**的，
  不是 advisory：出现重复副本就阻断上传。
- `scripts/mobile-compat-contract.test.mjs` 断言所有版本钉文件（两个 `package.json`、
  插件 peer、`harness-web`、`build-embedded-runtime.py` 默认值、`overrides`、示例清单）声明的
  dsh 版本完全一致，并断言 lockfile 里没有残留其它 `0.1.5` 预发布版本；只改一处会被
  `node --test scripts/*.test.mjs` 挡住。

## 打开对话与服务就绪

Ubuntu 终端通过 PRoot 使用清单允许的固定入口；终端按键是有长度上限的进程输入，不拼接成宿主命令。对话服务只监听 `127.0.0.1`。每次启动都更换临时访问凭据，认证预载在分派 HTTP 及 WebSocket 请求前检查授权。应用内页面由原生处理 HTTP 基本认证，并为本机源设置脚本不可读的 Cookie，以支持 WebSocket 握手。外置浏览器使用另行生成的临时授权链接，停止服务后失效，不能转发。

在「运行与网络 → 网络与浏览方式」中，用户可以指定能处理本机 HTTP 的第三方浏览器，或每次交给系统选择。点击打开时复用启动与预启动等待流程，不先打开应用内对话。浏览器先向本机预载兑换应用会话，再由同站中间页通过替换导航发起 DSH 登录，避免跨站跳转链丢失 `SameSite=Strict` 会话。中间页只接受当前浏览器凭据和固定格式的查询串，不缓存、不发送来源地址，正文不包含令牌；DSH 仍独立校验启动令牌并签发自己的会话。

1. **接单与互斥**：`startHarness` 和 `openHarness` 使用后台线程池，不占用串行桥线程。`RuntimeOperationGate` 在获取生命周期锁前和等待期间检查长操作。安装、修复和版本切换期间拒绝排队启动；停止先使在途打开请求失效。用户点击时如有预启动在途，前端等待同一请求并保留超时上限。
2. **准备与自检**：先核对版本、插件迁移和恢复。仅在启动档匹配且此前完整启动成功时才可跳过 `dsh --version`，仍校验关键链接并实测加载器。同一启动事务内复用已准备的运行文件，不跨事务省略认证预载刷新。启动失败会令验证结果失效。
3. **服务就绪**：启动进程后等待本机鉴权入口与稳定性复核。只有实际进入 `RUNNING` 才认可本次验证。此时对话页未必已经打开，更不等于用户能够输入。

### 内置模块解析缓存

`RuntimeModuleCache` 仅在内置 Harness、插件清单与磁盘一致、没有第三方版本副本或未完成恢复时启用。宿主先消费上一次授权，核对启动档、安装树指纹、链接和文件摘要。`mobile-auth-preload.cjs` 只在本次启动阶段使用 Node.js 的 `registerHooks`，在鉴权入口出现时撤销钩子。只复用受限依赖目录中成功的 ESM（标准模块）解析结果，区分调用方、导入名与解析条件；不缓存代码、导出对象、失败查找、用户文件、CommonJS、JSON 或原生扩展。

新表上限为 8192 条、2 MiB。原生层在启动成功后复核本次签发的消息认证码和安装树指纹，才保存下一次可核验的摘要。重装、切换、恢复、插件变动及启动失败后不能沿用旧授权。独立 Harness、异常账本、文件不符或运行时缺少所需接口时，退回正常解析，不放宽鉴权或启动检查。

### 首次连接与输入就绪

`HarnessDiagnostics` 只处理前台本机顶层页面、同端口且路径为 `/api/remote.mux` 的首条连接。3.5 秒后如果握手仍未结束，或已经连接却没有收到首帧，最多触发一次关闭，让原传输层重试。已连接但关闭也卡住时通知传输层出错。收帧、隐藏或离开后取消；不重载页面、不重放用户消息，不修改后续正常长连接。

`HarnessInputReadiness` 跨帧确认输入区可见、可编辑且无遮挡，不读取输入内容、不操作焦点或代替用户解锁。首次提交后约 25 秒仍无法确认时只记 `input_unavailable`，不会把已就绪服务标为失败。服务耗时与页面耗时的起点不同，见[诊断日志](design/诊断日志.md#打开对话的三个时间点)。

## Harness WebView 与其文件选择器

应用内对话以已授权的回环地址为主页面，外部资源请求由「设置 → 运行与网络 → 网络与浏览方式」的策略控制。默认仅允许固定来源，额外的 HTTP 与 HTTPS 权限分开配置，不解除浏览器同源策略。开放 HTTP 有明文传输风险。官方登录跳转与回调另有专门的地址检查。关闭任意文件路径访问和多窗口；受控文件选择是独立能力。

**`<input type="file">`**：WebView 只有设置了 `WebChromeClient.onShowFileChooser` 才会响应
文件选择。此前该回调缺失，页面上任何"选择文件"入口在手机上都是死按钮 —— 皮肤中心的壁纸
导入只能靠手填容器路径绕过，官方附件上传入口同样点不动。现在的实现：

- 按页面请求的模式走 SAF 契约：单选用 `OpenDocument`，多选用 `OpenMultipleDocuments`。
  结果一定是 `content://`；刻意不用 `ACTION_GET_CONTENT`，因为部分 provider 会返回
  `file://`，而 `allowFileAccess` 保持关闭。
- 页面的 `acceptTypes` 只接受标准 MIME（含 `/`）；只给扩展名（如 `.png`）时回退到任意
  类型，因为 SAF 不接受扩展名过滤。
- 回调**恰好回传一次**：取消、拉起失败与 Activity 销毁都回传 `null`，否则该 input 会永久
  停在"等待选择文件"；同一页面重复触发时先取消上一个挂起请求。
- 为让 WebView 读取选中的 `content://`，`allowContentAccess` 必须为 `true`。这**不**等于
  放开任意 provider 读取：页面自身发起的 `content://` 加载依旧被 `shouldInterceptRequest`
  拦成 403，放开的只是"读取用户在系统选择器里明确选中的那一个文件"。

## 外壳返回键与视图历史

外壳（`MainActivity` 里的 Capacitor WebView）过去只改 React 状态来切换视图，WebView 里
不存在任何可回退的历史，`canGoBack()` 恒为 false：在设置二级页按返回键会被 Capacitor 外壳
直接结束 Activity，用户看到的就是「按返回直接退出应用」。现在的分工是：

- `src/App.tsx`：每次视图切换都 `history.pushState`，视图名同时写进 `history.state`
  （`dshView`）与地址片段（主视图保持根地址干净）。`popstate` 把视图恢复成历史记录里的那一条，
  且**不再写新历史**，否则回退过程中会不断堆积记录、返回键永远回不到上一级。
  同一视图重复导航（例如启动成功后再次切到设置）不压新记录；屏幕内的返回按钮在上一级正好是
  目标视图时走 `history.back()`，避免留下「按系统返回又被送回二级页」的记录。
- `MainActivity`：注册唯一的 `OnBackPressedCallback`。`canGoBack()` 为 true 时 `goBack()`；
  历史见底时 `moveTaskToBack(true)` 把任务退到后台，**不** `finish()` Activity，
  正在运行的本机运行时与 WebView 状态原样保留。Capacitor 7 的 `BridgeActivity` 本身没有
  `onBackPressed` 实现，因此不存在「既 goBack 又 finish」的双重处理。
- `HarnessActivity` 的系统返回键与手势打开退出确认框。点击「返回应用」，或在两秒内再次返回，
  会切回管理界面并将当前 DSH 页面留在后台。超过两秒再次返回会保留确认框并重新计时。
  会话和文件面板使用各自的网页控件。系统返回不遍历 WebView 历史。

## 设置草稿与未保存的输入

设置区是「设置首页 + 各二级页 + 两个从设置首页进入的一级页（文件管理、版本管理）」，
它们是**不同的组件**：草稿（用户尚未保存的编辑内容）
如果放在页内状态里，切一次页就会随组件卸载消失——典型后果是用户刚输入的 API Key
「做点别的就没了」。因此：

- **草稿由 `App` 持有**（`SettingsDraft`：设置字段、正在编辑的供应商、悬浮球开关草稿、
  凭据输入、待清除项），设置区内所有页面共享同一份；`SettingsScreen` 只读写它。
- **草稿的作用范围就是设置区**：离开设置区（回到对话、终端、插件或运行环境）立即丢弃，
  未保存的输入与内存里的密钥都不再保留；下次进入以落盘值重建。
- **「脏」标记**（`settingsDraftDirty`）保证后台刷新不覆盖草稿：进入二级页仍会重读设置
  （用于同步原生侧改动，例如悬浮球菜单关掉了球），但只有在用户**没有**未保存输入时才用
  落盘值重建草稿。保存成功后由落盘值重建并解除标记 —— 否则旧草稿会在下一次刷新时把
  刚保存的值反向覆盖回去。切换供应商下拉框只改「正在看什么」，不算未保存输入。
- **隐私边界**：整份草稿只存在于内存（React 状态），不写 `localStorage`/`sessionStorage`、
  不进诊断日志；密钥落盘后原生侧不回显，草稿里那份输入在保存成功时清空。
  浏览器预览桥接与生产同构：保存结果里不含凭据字段，网页存储里也不留痕。

## 后台保活与恢复

「后台保活 Harness」是一个显式开关（`keepRuntimeInBackground`，默认 `false`，旧配置缺键时同样按
`false` 处理）。开启且 Harness 由本进程成功启动后，应用启动一个 `specialUse` 前台服务
（`HarnessKeepAliveService`）并显示常驻通知，把本应用进程标记为前台服务；通知文案来自固定资源
字符串，不含 URL、端口、凭据、终端内容或会话标识。服务本身不执行 Shell 命令、不连接 Shizuku、
不持有任何凭据，也不承诺进程不会被系统或厂商策略结束。Android 13 及以上会在开关打开时申请
`POST_NOTIFICATIONS`；被拒绝时服务照常运行，只是不显示常驻通知。

`MobileRuntimeController` 的实际持有者是进程级 `RuntimeHost`，而不是 Capacitor 插件：插件的
`handleOnDestroy()`（划掉最近任务也会触发）只回收插件自有资源并注销事件订阅者，前台服务仍在
负责运行时时不调用 `shutdown`，因此 PRoot→node 的 Harness 子进程与内存中的临时会话凭据得以
保留；插件或服务都不再持有时才释放运行时，语义与旧实现一致。事件出口是可替换的
`RuntimeEventSink`，没有订阅者时事件被丢弃而不缓存。

恢复语义：`RuntimeStore` 只持久化运行意图（`running`/`stopped`/`unknown`）、最近阶段与时间，
不含凭据。应用进程被系统回收后，`RuntimeStatus` 不会把状态恢复成 `running`；
`RuntimeSupervisor.hasResidualHarness()` 以只读方式（pid 文件 + `/proc/<pid>/cmdline` 必须匹配
受信任运行器路径）判断是否存在无法复用的残留进程。只要本进程未持有正在运行的 Harness，且
检测到残留进程或上次意图为运行中，界面就显示「需要重新连接」，由用户显式重启一个新的会话。
前台服务在没有可管理运行时时立即结束，避免留下无法解释的通知。逐项行为与限制见
`docs/design/后台保持与恢复.md`，真机验收步骤见 `docs/mobile-acceptance-checklist.md` 的 5.1 小节。

## 设备控制与协同

Shizuku 是可选的 Android 设备控制服务，应用声明其提供组件但不捆绑 Shizuku APK。系统授权与用户服务连接是两个状态。已授权且服务可用时尝试重连；连接失效后终端会话作废。设备终端从固定的 `/system/bin/sh` 启动。AI 调用设备命令另需显式开启并接受原生权限检查，不因能使用 Ubuntu 终端而获准。

访客通过已鉴权的回环设备桥提交有界、受控的请求。Root（超级用户）通道是独立授权，高危与极危命令仍需原生确认。权限说明见[应用自动化能力](design/应用自动化能力.md)。保活服务不依赖 Shizuku，也不持有命令权限。

设备协同不把本机 DSH 网页对外开放。配对只是确认设备身份，原设备单独授予会话、工作区及命令权限。文件操作复查设备、会话、工作区、相对路径和内容摘要。撤销共享会一并撤销该会话的文件与命令授权。详见[设备协同](operations/设备协同.md)。

## Operit2 runtime boundary

The Capacitor bridge, download verifier, extractor, PTY wrapper, and fixed
Shizuku UserService contract in this repository remain independently
implemented. The release-native PRoot artifacts are a separate boundary: the
APK packages `libdsh_proot.so` and `libdsh_proot_loader.so` obtained from the
Operit2 Android runtime toolchain at commit
`dc4c3a9405dc7ed3ef69b2ac9a6ace65374d77cf`, under
`tools/android-runtime/`. The runner is used through app-private links to the
APK native libraries. PRoot rewrites a confined tracee's `execve` into an
`execve` of `PROOT_LOADER`, so the loader's placement is what decides whether a
guest program can start at all — and placement is not portable across ROMs, so
the app now **probes the real thing**: it tries the loader forms in order —
a real file inside the runtime root (`root/.dsh-mobile/dsh-runner/loader`,
the form Landlock needs because it authorizes the runtime root), a symlink in
the same place pointing at the packaged loader in `nativeLibraryDir` (whose
target is an `apk_data_file`, executable by system policy), and finally an
app-private copy — and keeps the first form whose `exec` actually started
(`exec probe: name=loader,path=…,result=started,exit=N`, recorded on every
launch). The winning form is remembered in the app's preferences so later
launches do not rewrite the file back and forth, and a `RUNTIME_PHASE|phase=launcher`
line is written for every launch. Byte-identity and permission bits are *not*
sufficient evidence: a device build of 0.2.4 demonstrated a root copy that was
byte-identical, `mode=0700`, `access(X_OK)`-positive, SELinux-`granted` and on a
mount without `noexec`, and still could not be executed by the app
("`PRoot 无法加载 Ubuntu 程序。`"). The app can neither create the
`security.android.exec` attribute it would need (`Os.setxattr` fails silently,
observed as `stamped=false`) nor rely on `File.setExecutable`, which ignores its
return value here. Content is still verified: a root copy is byte-compared
against the packaged file and rewritten from it whenever it differs, and the
PRoot binary itself is never copied into guest storage. The app-private form
keeps unconfined startup working only; confined (`workspace-write`) execution
still requires a loader reachable inside the authorized root. Every launch
records `RUNTIME_PHASE|phase=launcher` so the chosen form is visible in an
exported diagnostic log.

The same failure class reaches further into the guest. SELinux on some ROMs
(for example Honor builds) forbids the app from creating symlinks and hardlinks
inside app data, so the rootfs extractor degrades those archive entries by
copying the link target's contents. Those copies used to set the execute bit
with `File.setExecutable`, which fails silently on exactly those ROMs, so a
degraded `/lib/ld-linux-aarch64.so.1` chain could end in a dynamic loader copy
without the owner execute bit and every dynamically linked guest program would
die in `execve` with `EACCES` (`proot error: execve("/usr/bin/env"): Permission
denied`) while SELinux still logs `granted { execute }` for the program itself,
because the interpreter check is denied in DAC before any hook runs. Device
evidence later showed this was *not* what blocked the 0.2.4 device build — all
nine probed paths reported `execAccess=true`, the interpreter copy was `0755`,
and the failure was unchanged — so it is kept as hardening rather than as the
root cause: degraded copies apply the source file's mode with `Os.chmod`, and
every launch performs one bounded pass over the runtime root that adds the owner
execute bit to regular files whose header is ELF or `#!` and that lack it. Each
runtime root is scanned once (a marker file inside the loader directory is
removed when the loader is rewritten) and records
`RUNTIME_PHASE|phase=exec_repair`; permission details stay in logcat only. The
direct `exec` probe of the loader path runs on **every** launch, independently
of the scan marker, so "the scan already ran" can never hide the executable
evidence again.

### Mobile sandbox (confined execution)

`workspace-write` cannot use the upstream defaults on this platform. The
upstream landlock rung authorizes only the guest root (`--ro /` plus `/tmp` and
the workspace), while PRoot rewrites a confined tracee's `execve` into an
`execve` of `PROOT_LOADER` — a file in the APK's `nativeLibraryDir`, that is,
outside every authorized root — so the kernel denies it (exit code 125,
`landlock-run: exec failed: Permission denied`) and the harness reports the
user's own command as permission-denied. Upstream offers no way to add a grant:
`landlock-run` reads argv only (its source has no `getenv`). The app therefore
uses the provider's documented seam, `runnerCommand`, through the same Cordis
overlay file that carries provider configuration:

```json
{"id":"sandbox","config":{"runnerCommand":["/bin/sh","/root/.dsh-mobile/sandbox-runner.sh"],
 "runnerFailureSignatures":["dsh-sandbox-runner: "]}}
```

The entry id is `sandbox`, not the package-derived `sandbox-local`: `dsh-base`'s
own `cordis.patch.yml` declares `- id: sandbox` with
`name: '@deepseek-ai/dsh-sandbox-local'`, and an overlay targets an entry **by id
only**. A non-matching entry is warned about and skipped
(`dsh-app-boot@0.2.1-rc.1`: `patch: entry %C not found`), so a wrong id fails
silently — the sandbox keeps denying commands with no hint that the runner was
never called. The same overlay replaces the entry's whole `config` (upstream
replaces rather than deep-merges); that entry ships without one, so nothing else
is lost.

It binds `nativeLibraryDir` to the guest path `/.dsh-native` (a requirement-class
mount that no compatibility fallback drops) and ships
`assets/support/sandbox-runner.sh`, written to the guest on every launch. The
wrapper translates the bwrap-shaped profile arguments the provider would
otherwise pass to bwrap into `landlock-run` grants (`--ro-bind`/`--bind` →
`--ro`/`--rw`, `--tmpfs` → `--rw` only when the path exists, `--dev`/`--proc`/
`--unshare-pid`/`--die-with-parent` are ignored because upstream's landlock rung
has no PID or mount isolation either), appends grants for the loader directory
and for `/dev`, `/proc`, `/dev/null`, `/dev/ptmx`, `/dev/pts` (host bind mounts
whose real paths lie outside the guest root), and fails closed with
`dsh-sandbox-runner: …` at exit 125 on any argument it does not recognize — an
upstream profile change can never make it silently run a command with the wrong
grants. The overlay file is rewritten on every launch and written even when no
model provider is configured, and the cached launch profile key carries a
constant segment for this binding, because devices that cached a profile before
the binding existed would otherwise keep reusing it.

What confined execution provides is therefore **Landlock file-effect confinement
only**: no PID namespace and no mount namespace (Android apps cannot create user
namespaces). Verified on the device through a shell-uid reproduction tree —
sandboxed `/bin/true` exits 0, `/dev/ptmx` opens, writes outside the grants are
denied, and a missing loader grant fails closed with 125. App-uid verification of
this layer is still pending.

PRoot is GPL-2.0-or-later. Operit2 is AGPL-3.0. Release provenance must retain
the exact upstream revision, the hashes of both shipped ELF files, all local
patches, and usable build/source instructions. Distribution must include the
applicable license texts and make complete corresponding source available by a
method allowed by those licenses. Recording the commit and hashes is necessary
but is not, by itself, corresponding source. The current import record does
not assert that the shipped binaries can be rebuilt bit-for-bit.

## 凭据与日志

管理端使用 Android Keystore（系统密钥库）加密保存模型凭据。`RuntimeStore.prepareRuntimeSecrets` 优先合并到访客私有的 `~/.dsh/.credentials.yaml`（权限 `0600`），无法安全编辑时回退到私有环境文件。每次启动的临时凭据只经受限环境文件投递，不写入长期模型文档或命令行参数；旧值不能用于下次启动。原生状态接口不回传已保存密钥。签名材料、私有配置、镜像、临时文件、日志和构建产物均不入库。

原生审计日志保存在禁止备份的私有目录，按 UTC 日期轮转，保留 90 天，仅记录时间和受控事件、结果。诊断时间线、前端与会话异常、进程输出是不同来源。导出可包含脱敏异常；可选附加的运行日志需要再次确认，仍可能含路径、会话和代码。分享前请复核内容，见[诊断日志](design/诊断日志.md)。
