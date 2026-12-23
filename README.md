# DeepSeek Harness 安卓版

[English](README.en.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [日本語](README.ja.md)

[![正式版](https://img.shields.io/github/v/release/dphmoblie/deepseek-harness-android?label=%E6%AD%A3%E5%BC%8F%E7%89%88&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)
[![下载总量](https://img.shields.io/github/downloads/dphmoblie/deepseek-harness-android/total?label=%E4%B8%8B%E8%BD%BD%E6%80%BB%E9%87%8F&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases)
[![许可证](https://img.shields.io/github/license/dphmoblie/deepseek-harness-android?label=%E8%AE%B8%E5%8F%AF%E8%AF%81)](LICENSE)
[![最近提交](https://img.shields.io/github/last-commit/dphmoblie/deepseek-harness-android?label=%E6%9C%80%E8%BF%91%E6%8F%90%E4%BA%A4)](https://github.com/dphmoblie/deepseek-harness-android/commits)
[![欢迎 PR](https://img.shields.io/badge/PR-%E6%AC%A2%E8%BF%8E%E8%B4%A1%E7%8C%AE-brightgreen.svg)](https://github.com/dphmoblie/deepseek-harness-android/pulls)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](https://developer.android.com/)
[![arm64-v8a](https://img.shields.io/badge/ABI-arm64--v8a-3DDC84?logo=arm&logoColor=white)](https://developer.android.com/ndk/guides/abis)
[![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![QQ群](https://img.shields.io/badge/QQ%E7%BE%A4-1108895375-12B7F5?style=for-the-badge)](#qq-group)
[![Discord](https://img.shields.io/badge/Discord-%E5%8A%A0%E5%85%A5%E7%A4%BE%E5%8C%BA-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/4fWdNYntve)

<p align="center"><img src="docs/images/app-icon-512.png" width="256" alt="DeepSeek Harness 安卓版应用图标"></p>

**装在手机里的本地 AI 工作台。** 它将 [DeepSeek Harness](https://github.com/deepseek-ai/dsh)、Ubuntu 运行环境、对话会话、插件系统与文件管理整合到同一个 Android 应用中。在你主动开启授权后，AI 还可以配合 Shizuku 执行手机端命令行任务，或通过无障碍服务辅助操作指定应用。

无需 Root 权限。Ubuntu 环境通过 [PRoot](https://github.com/proot-me/proot) 直接在普通手机上运行，控制台由内置 WebView 呈现，模型推理则连接你自己配置的模型服务或 DeepSeek 账号。

| 项目 | 说明 |
| --- | --- |
| 应用包名 | `io.deepseekharness.mobile` |
| 系统要求 | Android 8.0（API 26）及以上 |
| 目标应用副屏 | Android 10（API 29）及以上，需配合 Shizuku 使用 |
| CPU 架构 | 仅支持 `arm64-v8a`（64 位 ARM） |
| 运行环境 | Ubuntu 24.04 ARM64 · Node.js 24.23.0 · `@deepseek-ai/dsh` 0.2.2-rc.5 |
| 开源协议 | MIT（内置运行时组件沿用各自协议，见[许可证](#许可证)） |

> 本页介绍当前分支的功能。已安装版本有哪些功能，请以[对应版本的发布说明](https://github.com/dphmoblie/deepseek-harness-android/releases)为准。

[首次配置](docs/operations/首次配置.md) · [打开对话与日常使用](docs/operations/使用指南.md) · [手机与电脑协同](docs/operations/设备协同.md) · [全部文档](docs/README.md)

## 目录

- [看板娘表情包](#看板娘表情包)
- [界面预览](#界面预览)
- [功能特性](#功能特性)
- [工作原理](#工作原理)
- [安装与首次配置](#安装与首次配置)
- [打开对话与设备协同](#打开对话与设备协同)
- [模型供应商](#模型供应商)
- [可选的 Shizuku 与自动化集成](#可选的-shizuku-与自动化集成)
- [目标应用副屏](#目标应用副屏)
- [从源码构建](#从源码构建)
- [安全与隐私](#安全与隐私)
- [参与贡献](#参与贡献)
- [项目数据](#项目数据)
- [许可证](#许可证)
- [相关文档](#相关文档)

## 看板娘表情包

> 蓝鲸看板娘陪你在手机上跑起 Ubuntu 与 DeepSeek Harness ✨

| 欢迎上手 | 终端搬砖 | 环境就绪 | 隐私守护 | 好奇提问 | 点 Star 欢呼 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/stickers/welcome.png" width="112" alt="欢迎上手"> | <img src="docs/images/stickers/coding.png" width="112" alt="终端搬砖"> | <img src="docs/images/stickers/ready.png" width="112" alt="环境就绪"> | <img src="docs/images/stickers/shield.png" width="112" alt="隐私守护"> | <img src="docs/images/stickers/thinking.png" width="112" alt="好奇提问"> | <img src="docs/images/stickers/cheer.png" width="112" alt="点 Star 欢呼"> |
| 免 Root 开箱即用 | `>_` Ubuntu 本地执行 | SHA-256 校验通过 | 高危权限默认关闭 | 有疑问看 FAQ | 欢迎来点个 Star |

## 界面预览

| 首页与会话工作区 | 插件管理 | 设置中心 | 外观与显示 |
| :---: | :---: | :---: | :---: |
| <img src="docs/images/screenshots/home.png" width="200" alt="首页与会话工作区"> | <img src="docs/images/screenshots/plugins.png" width="200" alt="插件管理"> | <img src="docs/images/screenshots/settings.png" width="200" alt="设置中心"> | <img src="docs/images/screenshots/appearance.png" width="200" alt="外观与显示"> |

## 功能特性

### 本地运行与移动端体验

- **免 Root 运行完整 Linux 环境**：通过 PRoot 在手机本地运行 Ubuntu 24.04，不需要云服务器或远程桌面，也不强制注册应用账号。
- **两种安装包，同一套运行环境**。启动器版首次安装时下载运行环境，支持断点续传和 SHA-256 校验。离线版内置经过校验的 `rootfs.bundle`。
- **为手机重新梳理的界面**：底部以「首页、插件、设置」三大入口组织功能，适配窄屏、横屏与刘海屏安全区，并将历史会话管理整合到首页。
- **终端与浏览器**：可使用 Ubuntu 终端和可选的 Shizuku 设备终端。要在系统浏览器中使用对话，进入「设置 → 运行与网络 → 网络与浏览方式」。
- **按需启动**：默认点「打开对话」才启动本机服务。内置 Harness 可复用已验证的模块解析结果；本机对话页首次连接卡住时会尝试重连。也可手动开启预启动，不会自动跳转页面。
- **外观与显示**：可设置图片或视频背景、卡片透明度、边框和强调色，还可同步背景和边框光效至应用内对话页。偏好简洁界面时可关闭「深海星辉动效与鲸鱼娘互动」。

### 模型、插件与文件管理

- **多模型接入与官方登录**：内置 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral，同时支持任意 OpenAI 兼容的自定义接口；DeepSeek 还支持直接登录官方账号使用。
- **灵活的插件管理**：支持通过 npm 包名、HTTPS 压缩包或 `git+https` 仓库导入插件，自由启停插件包与子插件；更新时自动按规则保留数据，支持一键回退到上一版本。存在原生编译或特殊依赖的插件限制详见[插件管理](docs/design/插件管理.md)。
- **文件管理与分享**：在工作区、投递区和共享目录中管理文件，支持批量复制、移动、分享及工作区归档导入导出。
- **设备协同**：配对手机与电脑后，可继续另一台设备共享的会话、查阅获准的工作区。修改文件和运行远端命令需要另外授权。
- **加密数据备份**：支持对会话、设置、模型凭据、技能与附件进行备份与恢复，生产环境逐文件经 Android Keystore 加密保护。

### 后台体验与排障工具

- **悬浮球与系统智能助理**：悬浮球默认以半露鲸鱼贴边，轻点展开菜单，长按打开对话小窗。可设置任务成功时的气泡提示。支持的手机还可在系统中选择本应用作为默认助理。
- **后台保活与通知**：按需开启前台服务，任务进度与结果通过系统通知提示。能否常驻仍受省电策略、可用内存与通知权限影响。
- **17 项应用内自检与一键修复**：无需手动输命令排查，自检覆盖 bash、Node.js、Landlock 沙箱、PTY 终端、目录可写性、ripgrep、C/Make/Python 编译环境，以及手机侧插件链接、无障碍、悬浮窗与系统 WebView 状态；检测到权限位或目录缺失时可一键修复，并在剩余空间不足 512 MB 时及时提醒。
- **排查与反馈**：在「设置 → 诊断与自检 → 日志记录与导出」查看日志或复制问题反馈包。复制不会自动上传；分享前请检查内容。

## 工作原理

应用整体分为三层：

1. **管理界面（Capacitor + React）**：负责环境安装与版本管理、服务启停、模型配置、内置终端与文件管理。
2. **原生运行层（Kotlin）**：负责镜像校验与解压、PRoot 运行器管理、Harness 与终端进程监管、权限与安全审批，以及用户授权后的 Shizuku 通道连接。
3. **Ubuntu 运行环境（PRoot）**：在 Ubuntu 24.04 内通过固定入口启动 `dsh web`，仅监听本机回环地址 `127.0.0.1`。Node.js 预加载模块会拦截并校验每次启动生成的临时访问令牌，内置 WebView 也限制在同源范围内。

完整架构与安全边界说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 安装与首次配置

1. 从[最新正式版](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)选择下表中的 APK，并阅读该版本的发布说明。同一发布页同时提供两种安装包。如需试用新功能，可在[测试版发布列表](https://github.com/dphmoblie/deepseek-harness-android/releases)选择标有「预发布」的版本。
2. 在手机上安装 APK（按系统提示允许安装来自可信来源的应用）。
3. 首次打开应用，跟随三步引导完成初始化：**免费声明 → 配置模型 → 安装运行环境**：
   - **免费声明**：本项目完全免费开源，官方渠道仅有本 GitHub Releases；不存在付费版或付费代装，如遇收费请及时退款并举报。
   - **配置模型**：可保存 DeepSeek API Key，也可点「下一步」跳过，进入对话后登录 DeepSeek 账号或另配供应商。首次输入为明文，请勿截屏或投屏。
   - **安装运行环境**：点击「安装运行时」。离线版读取 APK 内置镜像；下载版使用该构建固定的远程清单与镜像，建议连 Wi-Fi。下载中断后重试可继续下载，完成校验后才会解压。
4. 安装完成后回到首页，点击**打开对话**。首次进入时按页面提示选择工作区；实际使用模型需要可用的账号或接口凭据。

| 新版安装包 | 适用场景 |
| --- | --- |
| `app-release.apk` | 推荐的启动器版，首次安装运行环境需要联网。 |
| `app-offline-release.apk` | 离线版，内置运行时镜像，可离线安装运行环境。 |

新版的 `app-remote-release.apk` 与启动器版内容相同，供 v0.4.8 的应用内更新使用。在 v0.4.8 发布页，启动器版仍叫 `app-remote-release.apk`，离线版叫 `app-release.apk`。更早版本的文件名请以对应发布说明为准。

两版使用相同的运行时、应用包名和签名，功能相同。已有用户按 Android 提示直接覆盖安装即可切换；已安装的运行环境、会话、设置和文件会保留，无需卸载或重新安装运行时。

「设置 → 版本管理 → 应用更新」只更新启动器。需要同时更新运行环境时，先更新应用，重新打开后停止服务，再进「设置 → 版本管理 → Ubuntu 运行时」选择在线版本（可选旧版）。本机回退在「运行时版本」，独立安装的 DSH 在「Harness 上游版本」。详见[首次配置与更新](docs/operations/首次配置.md)。

### 打开对话与设备协同

- **继续本机对话**：在首页「会话工作区」搜索并点选目标会话。只想打开控制台就点「打开对话」，不用先选历史会话。
- **减少点击后的等待**：在「设置 → 运行与网络 → 后台保活与悬浮球」开启「打开应用时预启动服务」。环境就绪且已检测到模型凭据时，应用可提前启动服务。手动停止后不会立即拉起；保持后台运行是另一个开关。
- **换设备继续**：在电脑 DSH 的「设备协同」生成邀请，手机进「设置 → 设备协同」扫码。配对后在原设备的对话侧栏选择「设备协同 → 会话」并共享给对方。另一端可以接着发消息，任务仍由原设备执行。见[电脑插件安装、文件授权与撤销](docs/operations/设备协同.md)。

### 运行要求

- Android 8.0 及以上系统，**arm64-v8a**（64 位 ARM）处理器手机。
- 约数 GB 可用存储空间，用于存放解压后的 Ubuntu 环境及会话数据。
- 即使目录可写，Android 也可能拒绝 PRoot 访客创建硬链接（`link` / `linkat` 返回 `EACCES`）。依赖硬链接的插件可能无法备份或加锁，详见[访客硬链接与插件维护锁](docs/design/插件管理.md#访客硬链接与插件维护锁)。
- 发送模型请求时需要可用的模型服务和相应凭据；安装环境、打开对话页不要求预先填写 API Key。
- 离线版可离线安装运行环境；下载版首次安装运行环境需要联网。两版安装完成后均可使用本机运行环境，模型服务的网络要求另计。

## 模型供应商

- **内置供应商**：DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral。
- **自定义供应商**：支持添加任意 OpenAI 兼容接口（自定义地址、API Key 与模型列表）。
- **在线拉取模型**：点击「获取模型」可从上游拉取可用模型列表并自动填充默认项，同时保留你已手动调整过的自定义模型参数与上下文长度。

管理端使用 Android Keystore 加密存储 API Key。运行时优先写入 Harness 私有凭据文件 `~/.dsh/.credentials.yaml`，无法安全合并时使用受限的环境文件（均为 `0600`）。管理接口不回传已保存的密钥。保存修改时若服务正在运行，应用会自动重启 Harness 让新配置立即生效。

### DeepSeek 账号登录

在 **设置 → 模型与密钥** 点击「登录 DeepSeek 账号」后，应用会打开 Harness，在侧栏「更多」菜单中完成官方登录即可。授权成功后返回设置页会自动刷新登录状态，且不会丢失尚未保存的 API Key 草稿；账号登录与 API Key 相互独立，互不影响。

登录授权页仅放行官方 `https://platform.deepseek.com/dsh/authorize` 地址跳转至系统浏览器，回调仅放行 `/oauth/callback`，应用本身不读取也不转发你的账号令牌。

## 可选的 Shizuku 与自动化集成

Shizuku 完全可选，不会随应用捆绑安装：

1. 先按 [Shizuku](https://shizuku.rikka.app/) 官方指引在手机上安装并启动服务（如通过无线调试启动）。
2. 打开本应用并授予 Shizuku 权限；后续只要 Shizuku 在运行且授权有效，应用会自动重连，失败时也可手动点击**连接 Shizuku**。
3. 在 **设置 → 设备控制 → Shizuku 与设备 Shell** 中连接成功后，按需开启「允许 AI 调用 Shell」。高危操作的细分权限在「设置 → 安全与权限 → AI 高危操作控制」。

开启后，AI 可借助 Shizuku 的 Android Shell 权限读写指定文件、查询应用进程与活动状态。**Shizuku 提供的是普通 Shell 权限而非 Root 权限**；若你在 Root 设备上额外启用了高级根通道，高危命令会受分级审批与原生警告确认页保护，同时应用内还提供 AI 高危操作控制。命令正文与输出不会写入诊断日志，但仍请避免让 AI 读取短信、通讯录、密码或令牌等隐私信息。

- **无障碍自动化**：在「设置 → 自动化 → 无障碍与白名单」按提示前往系统授权，建议开启白名单限制，只添加需要操作的应用。白名单不能绕过敏感页面和锁屏限制。
- **自动化工作流**：在「设置 → 自动化 → 运行控制与规则」手动编排步骤，或录制副屏操作并调整离线文字识别（OCR）规则。检查目标应用后执行，可暂停、继续或停止。见[日常使用指南](docs/operations/使用指南.md)。
- **故障隔离**：当 Shizuku 未启动、未授权或断开时，仅设备工具会报错，不影响 Ubuntu 运行环境与正常对话。
- **更新后连接超时**：若 Shizuku 更新后仍在运行旧服务，先在 Shizuku 中重启服务，再回应用重连。

## 目标应用副屏

在 **设置 → 自动化 → 目标应用副屏** 中选择目标应用，可尝试将其启动到独立的虚拟显示屏中，并通过应用内预览页或可拖动悬浮小窗观看与操控（此小窗显示的是目标应用画面，与 AI 对话悬浮窗相互独立）。

- **前置条件**：Android 10 及以上、已授权并连接 Shizuku、已开启 AI Shell；手机锁屏或熄屏时自动暂停读取与输入。
- **支持能力**：查看副屏状态与性能指标、截取 PNG 画面、读取副屏专属无障碍控件树与无截图结构变化检测、点击/滑动/返回、中文文本输入（无障碍写入并支持剪贴板兜底）、15/30/60 fps 等帧率档位切换与结束会话。画面采用逐帧抓取而非视频流编码。
- **兼容性**：部分系统或应用不允许在副屏运行。工具缺失时先检查设备权限、插件启用状态和运行时版本，不需要自行打包插件。详见[目标应用副屏](docs/design/目标应用副屏.md)。

## 从源码构建

### 构建环境

- Node.js `^22.19.0` 或 `>=24.0.0`，以及 [pnpm](https://pnpm.io/) 11
- Android SDK 35、NDK、CMake 3.22.1、JDK 21、Gradle 8.11.1
- 来自 Operit2 工具链、与版本对应的 ARM64 PRoot 运行器与加载器（`libdsh_proot.so`、`libdsh_proot_loader.so`），具体版本与哈希见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- 如需构建离线完整版 APK，还需准备同版本生成的 `runtime-manifest.json` 与 `rootfs.bundle`

### 编译 Web 与 Android 工程

```bash
git submodule update --init --recursive  # 初始化锁定的对话前端
pnpm install --frozen-lockfile
pnpm run build          # TypeScript 类型检查 + Vite 生产构建
pnpm run android:sync   # 同步前端产物到 Android 工程
pnpm run android:open   # 用 Android Studio 打开，或直接通过 Gradle 构建
```

本地构建下载版时，设置 `DSH_RUNTIME_DISTRIBUTION=remote`，并同时配置 `DSH_RUNTIME_MANIFEST_URL` 和 `DSH_RUNTIME_MANIFEST_SHA256` 固定远程清单。默认离线版的镜像资产放在 `android/app/src/main/assets/runtime/`。CI 会构建两版并附到同一发布页；完整构建步骤与签名配置见 [docs/android.md](docs/android.md)。

### 运行检查与测试

```bash
pnpm test          # Vitest 单元测试
pnpm --dir scripts/runtime-profile install --frozen-lockfile --ignore-scripts  # 安装插件测试依赖
pnpm run test:scripts
pnpm lint          # ESLint 检查（零警告要求）
```

## 安全与隐私

- **数据流向透明**：本机运行控制台并不等同于本地离线大模型。你的对话、AI 工具读取的文件内容与截图可能会发送到所选的模型服务；仅本地查看副屏预览不会上传图像。请仅授予当前任务所需的权限和数据。
- **本机服务与页面联网**：Harness 仅监听 `127.0.0.1`，回环地址不替代鉴权。应用内对话页的外部资源请求受「网络与浏览方式」设置约束；设备协同使用单独的配对通道。
- **临时访问凭据**：每次启动服务重新生成，保护 HTTP 与 WebSocket 连接。「用系统浏览器打开 Harness」使用临时授权链接，停止服务后失效。不要转发、截图或公开该链接。
- **凭据加密隔离**：管理端 API Key 由 Android Keystore 加密保存，运行时仅通过 `0600` 权限私有文件提供给 Harness，绝不回传 WebView。
- **可校验的运行时供应链**：清单与镜像均经 Schema 校验与 SHA-256 摘要固定；下载仅支持 HTTPS 并拦截指向内网的 DNS 解析，解压时严格防范路径穿越与非法设备节点，异常中断时直接中止而不使用残缺文件。
- **隐私安全的审计日志**：原生审计日志保存在禁止备份的应用私有目录，按 UTC 日期轮转并保留 90 天，仅记录固定事件类型与结果状态，绝不包含 URL、命令原文、令牌或终端内容。
- **零追踪、无广告**：不设应用自身账号系统，不含广告，也不采集任何遥测数据。

## 参与贡献

欢迎前往 <https://github.com/dphmoblie/deepseek-harness-android> 提交 Issue 与 Pull Request。

提交代码前请尽量保持改动范围聚焦、为新功能补充单元测试，并确认 `pnpm lint` 与 `pnpm test` 通过。涉及安全机制的修改需严格遵循 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 中的边界约束，不得削弱回环访问控制、哈希校验、入口白名单或 Shizuku UserService 契约。

### 贡献者

[![贡献者](https://contrib.rocks/image?repo=dphmoblie/deepseek-harness-android)](https://github.com/dphmoblie/deepseek-harness-android/graphs/contributors)

欢迎更多开发者加入，期待在这里看到你的名字。

<a id="qq-group"></a><a id="community-qq-group"></a>
### 交流社区

- **QQ 交流群：1108895375** —— 欢迎进群提问交流、反馈问题、获取新版本发布通知。
- **Discord 社区：[DSA & AI Discussion Group](https://discord.gg/4fWdNYntve)** —— 中英双语交流社区，涵盖安装配置、插件生态、模型接口、Shizuku 自动化与开发讨论。

## 项目数据

![星标与下载量累计折线图](docs/images/star-download-history.svg)

黄线表示 GitHub Star 累计增长趋势，蓝线表示各版本 Release 资产的累计下载次数（按各版本发布日累加绘制）。图表由 `stats-chart` 工作流每日自动更新，也可在本地运行 `pnpm run chart:stats` 重新生成。

## 许可证

本仓库的应用代码采用 [MIT 许可证](LICENSE) 开源。

本应用及其运行时按各自开源协议再分发第三方组件，包括 PRoot（GPL-2.0-or-later）、Operit2 运行时工具链（AGPL-3.0）、Ubuntu 24.04 软件包、Node.js，以及基于 MIT 协议的 DeepSeek Harness 运行时与前端。离线版将运行时放在 APK 内，下载版在安装运行环境时下载。完整组件清单、上游版本、校验哈希与协议原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，并随 APK 内置在 `assets/legal/` 目录中。

## 相关文档

- [首次配置与版本更新](docs/operations/首次配置.md)
- [日常使用：会话、外观、自动化与反馈](docs/operations/使用指南.md)
- [设备协同：配对、会话接力、文件与远端命令](docs/operations/设备协同.md)
- [悬浮球与内容分享](docs/design/悬浮球与内容分享.md) · [系统智能助理与任务完成提示](docs/design/系统智能助理与任务完成提示.md)
- [目标应用副屏与验证范围](docs/design/目标应用副屏.md)
- [应用读取与无障碍自动化](docs/design/应用自动化能力.md)
- [插件导入、数据保留与回滚](docs/design/插件管理.md)
- [投递区与存储权限](docs/design/存储权限与导入落点.md)
- [架构与安全边界](docs/ARCHITECTURE.md)
- [移动端插件兼容设计](docs/mobile-plugin-compat.md)
- [项目状态与历史记录](docs/项目状态.md)
- [发布检查清单](docs/RELEASE_CHECKLIST.md)
- [Android 平台构建说明](docs/android.md)
- [第三方开源声明](THIRD_PARTY_NOTICES.md)
