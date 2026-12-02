# Android architecture

The APK combines a Capacitor management surface with a native Harness activity. The installed Ubuntu environment runs `dsh web` on Android loopback behind the packaged mobile-auth Node preload. The packaged frontend uses the official Harness distribution and its plugin loader, with a small Android stylesheet for safe areas and input sizing. There is one root frontend and no separate mobile conversation implementation. Once the runtime is ready, the user taps the launch button to open `/` in the internal navigation-restricted WebView; the app never opens Harness on its own. Returning from the native Harness toolbar lands on Settings, where service, model provider credentials, runtime, terminal, reset, source, and Shizuku controls are grouped.

## Runtime installation

1. The official `0.3.6` workflow builds `rootfs.bundle` and
   `runtime-manifest.json`, packages the Android-adapted official frontend,
   and embeds both verified assets in the matching APK. The same files are
   published under the corresponding Release tag for inspection and explicit
   remote installation. The manifest records the archive length, SHA-256,
   architecture, compression, and runtime version.
2. Before Gradle builds the APK, CI verifies the finished manifest and copies
   it and the bundle into `app/src/main/assets/runtime/`. `.bak`, `.part`, and
   unrelated generated runtime files are rejected. `RuntimeStore` treats the
   embedded manifest as the default source, so an official APK needs no
   post-install source entry and can install while offline.
3. The manifest bytes must match the APK-pinned digest before parsing. The
   native layer validates schema, architecture, HTTPS/public-destination
   policy on every redirect, byte limits, gzip compression, entrypoint
   allowlists, and digest formats. Rootfs bytes are checked against the exact
   manifest length and SHA-256.
4. The UI advertises the embedded runtime as an update only when the installed
   and bundled manifests use the same runtime ID, the bundled version is a
   strictly newer bounded release, and the rootfs digest differs. A digest
   mismatch alone never replaces an explicitly configured newer remote runtime.
5. The rootfs download uses an app-private
   `rootfs-<manifest-rootfs-sha256>.part` file. The digest-derived name lets the
   same pinned artifact resume across process or app restarts. A resumed
   request must receive HTTP 206 with the exact start offset and total in
   `Content-Range`; a malformed range fails closed, while HTTP 200 (Range
   ignored) or HTTP 416 (stale range rejected) restarts the transfer from byte
   zero. Network, TLS, and timeout failures use fixed error codes and retain the
   bounded app-private partial for a later retry.
6. Only after download completion and digest verification does state advance
   through verification and extraction. Extraction rejects path traversal,
   device nodes, unsafe hard links,
   excessive entry counts, and extracted-size overflow. Symbolic links are
   created only after regular entries have been written.
7. A completed environment is atomically promoted. Reset never follows
   symbolic links and is limited to the app-private runtime directory.

`scripts/build-embedded-runtime.py` produces the gzip bundle and manifest
without checking generated artifacts into Git. `scripts/rebuild-rootfs-frontend.py`
replaces the Harness frontend transactionally and deletes its temporary `.bak`
files after verification so Android cannot package two rootfs copies. The
official `0.3.6` build is embedded and uses the same archive verification and
extraction boundaries as an explicitly configured remote build.
The PRoot-compatible runner and loader are executable native libraries and
must always be packaged in the APK because current Android versions do not
allow executing newly downloaded code from writable app storage. Generated
`.so` files are ignored by Git.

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

永久护栏：

- `scripts/check-runtime-dedupe.mjs [根目录]`：遍历 `.pnpm`，按包内 `package.json` 的**真实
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

## Terminal and Harness

The Ubuntu terminal always starts a manifest-validated fixed entrypoint through PRoot. Terminal keystrokes are length-limited byte input to an existing process; they are never concatenated into a host shell command. Harness starts only on `127.0.0.1`. Each start receives a fresh 256-bit token through a fixed environment field; a Node preload removes the field after deriving a constant-time Basic-auth check and rejects unauthenticated HTTP and WebSocket upgrades before route dispatch. The token is held only in process memory. The non-exported internal WebView answers the HTTP Basic challenge transparently and also installs a JS-inaccessible, origin-scoped cookie before the first page load because WebView does not surface a Basic challenge for WebSocket upgrades. Neither credential is added to the URL. Neither direct conversation startup nor Settings invokes Android device-credential authentication.

## Harness WebView 与其文件选择器

`HarnessActivity` 承载官方前端，并把页面限制在单一回环源：`shouldInterceptRequest` 与
`shouldOverrideUrlLoading` 把任何非 `http://127.0.0.1:<port>` 的请求拦成 403，同时关闭
`allowFileAccess`、禁止混合内容与多窗口。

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

## Background keep-alive and recovery

「后台保持 Harness」是一个显式开关（`keepRuntimeInBackground`，默认 `false`，旧配置缺键时同样按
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

## Shizuku

Shizuku is optional and user-authorized. The app declares the official
`rikka.shizuku.ShizukuProvider` and API dependencies but does not bundle the
Shizuku APK. The runtime listens for binder availability and death, binds a
non-daemon UserService after permission is granted, and invalidates terminal
sessions when either binder layer dies. Authorization and connection are
separate visible states. On startup, return to the launcher, or binder arrival,
the native layer attempts a best-effort UserService connection only when Shizuku
is running and already authorized. Settings and the device-terminal empty state
retain an explicit Connect Shizuku action for recovery. A failed attempt never
marks the terminal ready. The public `connected` state is true only when Shizuku is
running, permission is granted, and that UserService binder is alive. Device
sessions then start a fixed `/system/bin/sh`. The Capacitor bridge cannot
choose another executable, add process arguments, or run a background command
without an open user-visible terminal session. Shizuku UserService 权限取决于启动模式；应用仍通过
固定白名单限制命令；文件命令仅能访问投递区 inbox/outbox 的相对路径，采用 128 KiB 小文件上限，
不提供 Android 硬件虚拟化或通用 Shell。`healthCheck()` is a
read-only snapshot used for degraded-mode decisions and the background
keep-alive status line: it never throws, never runs a command, and never logs,
so it cannot leak credentials or command arguments. Shizuku never influences
keep-alive decisions — the foreground service does not depend on it.

容器无法直接访问 Android Binder。`dsh-device` 使用 Harness 启动时注入的随机回环端口和进程级临时令牌请求宿主桥；宿主桥只接受有界的固定命令类型，并通过已授权的 Shizuku UserService PTY 执行。令牌不持久化，不写入 URL 或日志。Shizuku 不可用、未授权或 UserService 断开时请求明确失败。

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

## Secrets and logs

Built-in and custom provider credentials entered in the management UI are encrypted with Android Keystore and only injected into the PRoot process environment. Credential values never return to the WebView. Saving model configuration restarts a running Harness before reporting success so the generated Cordis overlay and environment agree with the displayed state. The management surface opens directly and does not use Android device-credential authentication. The ephemeral Harness transport credential is generated with `SecureRandom`, never persisted, never returned to JavaScript, and supplied to the internal WebView without a user-facing prompt. The WebView-side reference is cleared when the internal WebView stops, while the server-side reference is cleared when the Harness process stops. Signing material, local Gradle properties, generated rootfs archives, generated manifests, native runners, `.env` files, build output, and logs are ignored by Git.

Native audit files live in `noBackupFilesDir`, use owner-only directory/file modes, rotate by UTC date, and retain the 90-day boundary plus newer files. Each line contains only an ISO timestamp, a fixed event enum, and a fixed result enum. URLs, commands, session identifiers, terminal data, credentials, and exception details are never written.
