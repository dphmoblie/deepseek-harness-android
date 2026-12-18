# Android 构建、签名与运行时

`android/` 为 Capacitor 7 的 Android 工程，目标 API 35，最低 Android 8.0（API 26），只打包 `arm64-v8a`。安装使用见[首次配置](operations/首次配置.md)，其他资料见[文档索引](README.md)。

## 从源码构建

1. 在仓库根目录执行 `git submodule update --init --recursive` 初始化已锁定的对话前端，再用 Node.js `^22.19.0` 或 `>=24.0.0` 和 pnpm 11 执行 `pnpm install --frozen-lockfile`。
2. 按[第三方声明](../THIRD_PARTY_NOTICES.md)核对固定版本与摘要，把 ARM64 运行器和加载器放到 `android/app/src/main/jniLibs/arm64-v8a/`，文件名分别为 `libdsh_proot.so`、`libdsh_proot_loader.so`。两者都不入库。
3. 按下节选择分发方式。默认本地构建为内置模式，需从同一份源码生成 `android/app/src/main/assets/runtime/` 下的 `runtime-manifest.json` 和 `rootfs.bundle`，不要留下 `.bak` 或 `.part` 临时文件。默认发布给用户的 `app-release.apk` 则是启动器版。
4. 执行 `pnpm run android:sync`，使用 Android SDK 35、NDK、CMake 3.22.1 和 Gradle 8.11.1 构建。应用的 Java 与 Kotlin 编译工具链为 JDK 21；CI 使用 JDK 23.0.1 启动 Gradle，编译目标仍是 21。

Gradle 包装器的 JAR 和 Capacitor 生成物不入库。全新环境需使用可信的 Gradle 8.11.1 生成包装器。不要把签名密码、下载凭据或密钥写入 Gradle 配置或 `local.properties`。

## 两种发布安装包

新版 GitHub Release 提供两种 APK，两者使用相同的运行时和应用功能。

| 安装包 | 运行时交付方式 |
| --- | --- |
| `app-release.apk` | 启动器版，供下载和默认更新使用。首次安装运行环境时下载构建配置中指定的清单和镜像，支持断点续传和 SHA-256 校验。 |
| `app-offline-release.apk` | 离线版，包含 `rootfs.bundle`，可离线安装运行环境。 |

新版的 `app-remote-release.apk` 与 `app-release.apk` 字节完全相同，供 v0.4.8 中的应用内更新使用。v0.4.8 发布页的启动器版为 `app-remote-release.apk`，离线版为 `app-release.apk`。

两版均使用 `io.deepseekharness.mobile` 和同一团队签名。同版本覆盖安装可切换安装包，并保留已有运行环境、会话、设置和文件。「应用更新」只下载启动器 APK。应用和运行时都需要更新时，先安装应用更新，重新打开应用后再按需前往「设置 → 版本管理 → Ubuntu 运行时」选择在线版本。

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

## 运行时边界

- `MainActivity` 打开启动器。安装完成不会自动打开未导出的 `HarnessActivity`。预启动默认关闭，开启时也只启动服务。普通打开与指定会话使用同一套原生校验，长操作期间不排队启动。
- `RuntimeInstaller` 核对内置镜像长度与 SHA-256，远程清单与镜像使用固定摘要、HTTPS 和目标地址校验。续传仅接受匹配的分段文件及正确的 `Content-Range`；下载、校验、解压分阶段显示。解压到应用私有的临时目录，拒绝越界和非法链接，最后以事务切换根目录。
- 离线 APK 中的 `.bundle` 必须保持不压缩，以便 `AssetFileDescriptor` 有界读取。发布前用 `python scripts/verify-bundle.py --apk <APK路径>` 校验打包方式、大小和 SHA-256。`BundledRuntimeAssetTest` 可在不安装或重置运行时的情况下核对读取路径。
- `libdsh_proot.so` 和 `libdsh_proot_loader.so` 来自固定工具链，缺失时报 `RUNNER_UNAVAILABLE`。启动时校验运行器、加载器和挂载参数。启动器每次启动事务都刷新认证预载；已有环境不依赖重新解压才能获得新版预载。
- 访客入口使用白名单和固定参数。Harness 仅监听 `127.0.0.1`，每次启动重新生成访问凭据。内置页面的外部资源访问按设置控制，外置浏览器的临时授权链接到服务停止时失效。模块缓存不替代鉴权、自检或稳定性复核。详见[架构与安全边界](ARCHITECTURE.md)。
- Shizuku 授权与用户服务连接分别判断，连接断开后会话失效。设备命令、无障碍、根通道、设备协同都需要相应授权，普通对话不依赖这些能力。
- **重置会删除运行环境中的数据。** 先停服务与终端，只清理私有运行时目录，不跟随符号链接。普通更新与重置不同，参见[更新与数据保留](design/运行时更新与数据保留.md)。
- 审计记录位于 `noBackupFilesDir`，目录权限 `0700`、文件权限 `0600`，按 UTC 日期轮转并保留 90 天，不随诊断文件导出。
