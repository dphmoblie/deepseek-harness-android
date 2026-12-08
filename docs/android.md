# Android native runtime

> 本文件是 Android 构建、签名与运行时边界说明，统一放在 `docs/`；原 `android` 目录下的 README 已收编到此处，文档总入口见 [README](README.md)。

This directory is the Capacitor 7 Android platform for the DeepSeek Harness mobile control surface. It targets API 35, requires Android 8.0 or newer, and packages only `arm64-v8a`.

## Build

1. Install the JavaScript dependencies from the repository root with Node.js `^22.19.0 || >=24.0.0` and `pnpm install --frozen-lockfile`.
2. Import the release-pinned ARM64 PRoot runner and loader as `android/app/src/main/jniLibs/arm64-v8a/libdsh_proot.so` and `android/app/src/main/jniLibs/arm64-v8a/libdsh_proot_loader.so`. Both generated files are intentionally ignored by Git.
3. Choose the runtime distribution described below. For the default embedded build, generate the ignored `android/app/src/main/assets/runtime/runtime-manifest.json` and `android/app/src/main/assets/runtime/rootfs.bundle` from the same source revision before Gradle runs. Transaction `.bak` and `.part` files must not be present.
4. Run `pnpm run android:sync`, then build with Android SDK 35, NDK, CMake 3.22.1, JDK 23, and Gradle 8.11.1.

The Gradle wrapper JAR and Capacitor-generated files are not committed. Generate the wrapper with a trusted Gradle 8.11.1 installation when preparing a clean build machine. Do not store signing passwords, download credentials, API keys, database credentials, or tokens in Gradle files or `local.properties`.

## 两种发布安装包

新版 GitHub Release 提供两种 APK，两者使用相同的运行时和应用功能。

| 安装包 | 运行时交付方式 |
| --- | --- |
| `app-release.apk` | 启动器版，供下载和默认更新使用。首次安装运行环境时下载构建配置中指定的清单和镜像，支持断点续传和 SHA-256 校验。 |
| `app-offline-release.apk` | 离线版，包含 `rootfs.bundle`，可离线安装运行环境。 |

新版的 `app-remote-release.apk` 与 `app-release.apk` 字节完全相同，供 v0.4.8 中的应用内更新使用。v0.4.8 发布页的启动器版为 `app-remote-release.apk`，离线版为 `app-release.apk`。

两版均使用 `io.deepseekharness.mobile` 和同一团队签名。同版本覆盖安装可切换安装包，并保留已有运行环境、会话、设置和文件。「应用更新」只下载启动器 APK。应用和运行时都需要更新时，先安装应用更新，重新打开应用后再按需前往「设置 → Ubuntu 运行时」选择在线版本。

在本地同步和构建启动器版之前，设置以下环境变量。

```powershell
$env:DSH_RUNTIME_DISTRIBUTION = 'remote'
$env:DSH_RUNTIME_MANIFEST_URL = 'https://你的发布主机/runtime-manifest.json'
$env:DSH_RUNTIME_MANIFEST_SHA256 = '<清单文件的 64 位 SHA-256>'
```

将示例地址和摘要替换为实际发布的清单值，地址使用 HTTPS。构建启动器版前，将 `android/app/src/main/assets/runtime/` 中已有的 `rootfs.bundle` 和 `runtime-manifest.json` 移到资产目录之外备存。构建离线版时使用默认配置（清除 `DSH_RUNTIME_DISTRIBUTION`，或设为 `embedded`），再把两个资产放回原路径。

Gradle 每次都会输出到 `android/app/build/outputs/apk/release/app-release.apk`。构建启动器版后，把输出复制到发布目录的 `app-release.apk` 和 `app-remote-release.apk`。再构建离线版，将输出复制为 `app-offline-release.apk`。

CI 使用同一份运行时生成离线版并固定启动器版的清单 URL 和 SHA-256。CI 校验两个启动器文件的内容一致，并在 APK 校验通过后将资产上传到同一发布页。

## 团队统一签名（签名一致性）

所有构建变体（debug/release）统一使用团队共享密钥库 `dsh-mobile-team.jks` 签名，包名固定为 `io.deepseekharness.mobile`（`android/app/build.gradle` 的 `applicationId`）。这样任何开发者或 CI 产出的 APK 都可以互相覆盖安装，不会出现「应用签名与已安装版本不一致」的提示。密钥库与密码**严禁提交 Git**（`.gitignore` 已排除），按以下方式获取：

1. **本地开发**：向团队负责人索取 `android/keystore/dsh-mobile-team.jks` 与 `android/keystore.properties`（模板见 `android/keystore.properties.example`），放入 `android/` 目录后即可直接构建。
2. **CI 构建**：由 GitHub Secrets 注入环境变量 `DSH_KEYSTORE_BASE64`（密钥库文件的 base64 编码）与 `DSH_KEYSTORE_PASSWORD`，构建时自动解码使用。
3. **缺失即失败**：两者都缺失时 Gradle 配置阶段直接终止（fail-closed），防止有人用个人 debug 密钥产出签名不一致的 APK。

签名一致性校验：`python3 scripts/verify-apk-signature.py --apk <apk 路径>`，比对 APK 签名证书的 SHA-256 指纹是否与团队证书一致（指纹固定于脚本内，CI 构建后自动执行）。团队成员可先用该脚本校验收到的 APK 再安装。

## 构建策略：发布版不混淆代码

`android/app/build.gradle` 的 `release` 构建**关闭了 R8 代码混淆**（`minifyEnabled false`）、**关闭了资源裁剪改名**
（`shrinkResources false`）。这是项目约定，不是遗留配置，不要为了「瘦身」改回去：

1. **离线版的收益可以忽略**：离线 APK 体积 98% 来自 rootfs bundle，R8 省下的几百 KB 对安装包大小没有实际意义；下载版沿用同一套不混淆策略，保证下面这些依赖类名的链路一致。
2. **混淆会打断按名字工作的链路**：Shizuku 的 UserService（`MobileRuntimePlugin` 起服务时按类名反射）、
   Capacitor 插件注册、以及 `FileProvider` 的 authority 解析都依赖可读的类名/资源名。R8 改写后表现为
   「连接超时」「文件操作失败」这类与真实原因无关的报错，排查成本高（0.3.5 的 Shizuku 连接超时即走过这条路）。
3. **崩溃栈可读**：用户上报的堆栈不需要再对照 `mapping.txt` 反混淆，才可能在没有稳定复现步骤时定位问题。

如果将来确有必须混淆的场景（例如合规要求），需要同时满足：补齐 Shizuku / Capacitor / FileProvider 的
`android/app/proguard-rules.pro` 保留规则；跑一遍 `assembleRelease` 后的真机验证（启动、Shizuku 连接、分享/打开文件、
插件管理）；并在 `AGENTS.md` 里记录新的取舍。

补充：`shrinkResources false` **不会**阻止 AGP 的资源优化把 `res/xml/network_security_config.xml`
改成 `res/8G.xml` 这类短名（这是 `android.enableResourceOptimizations` 控制的另一套机制）。当前不打开
该开关，是因为它属于未经真机验证的构建改动；如果后续确认资源改名会引发问题，再单独评估。

## Runtime boundaries

- `MobileRuntimePlugin` is the only JavaScript bridge. Every bridge input is validated again natively.
- `MainActivity` opens without user login or Android device-credential authentication. Once the runtime is ready it launches the non-exported `HarnessActivity` directly; its native toolbar returns to the management settings surface.
- `RuntimeInstaller` verifies the embedded archive's declared size and SHA-256. Remote replacements accept only digest-pinned HTTPS manifests and archives. Pinned DNS results reject every private, loopback, link-local, ULA, unspecified, or multicast A/AAAA answer before those same addresses are used for the connection. Remote transfers persist only the matching app-private `rootfs-<sha256>.part` file across restarts and resume with Range. A resume must return HTTP 206 and an exact `Content-Range`; HTTP 200 or 416 triggers a clean download from byte zero. Network, TLS, and timeout failures enter an explicit error state and retain the bounded app-private partial. Installation otherwise uses random app-private staging paths, no-follow/create-new file operations, fixed size limits, and atomic renames.
- The embedded `.bundle` must remain uncompressed in the APK. It is read through a bounded `AssetFileDescriptor` stream; `python scripts/verify-bundle.py --apk <apk>` checks this packaging contract and the embedded size/SHA-256 before publication. `BundledRuntimeAssetTest` verifies the same read path on an Android device without installing or resetting the runtime.
- Absolute guest symlinks are rewritten as relative links inside the staged root. Relative links that normalize outside it are rejected. Tar hardlinks are delayed until regular extraction completes and may target only no-follow regular files inside the staged root.
- `libdsh_proot.so` and `libdsh_proot_loader.so` must come from the pinned runtime toolchain. Either file missing returns `RUNNER_UNAVAILABLE`; startup uses app-private links whose targets remain the APK native libraries, and downloaded executable code is never launched. Before a shell or Harness starts, the app probes the runner, selects the compatible seccomp profile, and adds only validated `/dev`, `/proc`, and resolver bind mounts that the device accepts.
- Ubuntu entrypoints are allowlisted fixed argument vectors. Harness always binds `127.0.0.1`; a per-start 256-bit credential protects HTTP and WebSocket requests before dispatch, and `HarnessActivity` blocks navigation and HTTP resources outside the same loopback origin.
- Shizuku is optional. The manifest declares the official `ShizukuProvider`; authorization and UserService connection remain separate visible states. Startup, returning to the launcher, and binder arrival automatically attempt a connection when Shizuku is running and already authorized; Settings retains an explicit reconnect action. Once connected, its UserService starts only `/system/bin/sh` and exposes that process only through a visible terminal session. Binder or UserService death invalidates sessions. The bridge reports `connected=true` only when permission is granted and the UserService binder is live. This is Android shell UID access, not root and not a general-purpose remote ADB client.
- Reset first stops Harness and all PTY sessions, then removes only the app-private runtime tree without following symbolic links.
- Audit records are stored under `noBackupFilesDir` with directory mode `0700` and file mode `0600`. UTC daily files retain the 90-day boundary and contain only a timestamp plus fixed event and result enums.

The app does not expose an install-cancel bridge method. Destruction still cancels an active internal download. A digest-matching remote partial is retained for a later installation attempt; unrelated resume files and interrupted random staging workspaces are removed during the next install or reset. Download, verification, and extraction are distinct states, so a network failure cannot be presented as installation progress. Copying an explicitly embedded APK asset uses the `preparing` phase. Android loopback limits reachability but is not treated as authentication; the rootfs-packaged Node preload enforces the app-generated ephemeral credential independently of upstream browser-trust checks.
