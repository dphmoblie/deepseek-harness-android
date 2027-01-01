# 鸿蒙模拟器：Alpine 是否让官方 DSH 更轻、更快？

2026-12-21 · 仓库基线 `514ec47d` · 补充[鸿蒙独立运行时选型与 ARM64 客体验证](鸿蒙独立运行时选型与ARM64客体验证.md)。本文是技术测量，不是更换 Android 运行时的决定。

## 1. 对选型的影响

**Alpine 的压缩系统盘更小。这组测试未证明 Alpine 启动更快。** 若优先保留官方 Shell（命令解释器）、终端与原生插件，当前保留 Debian slim 作为鸿蒙的兼容性对照，Alpine 作为体积候选。不要把这次对照解读成某发行版普遍更快，也不能由此推导 Android 应该换掉 PRoot。

- Alpine 不是“装不了 DSH”。这版的网页能登录，但默认加载的一个原生库会让官方 Shell 进程中止。解决模块选择、重编终端后，核心测试在鸿蒙应用内通过。本地语音仍有单独的兼容问题。
- 这次只比较完整虚拟机的三种**用户空间组合**。QEMU（全系统模拟器）、ARM64 内核、ext4 文件系统和 DSH 版本一致。Alpine 使用 musl，另两组使用 glibc（两种不同的 C 运行库）。Node 的编译产物、部分原生模块、系统工具和磁盘布局不完全一致，不能单独归因于 C 库。
- 不获取宿主管理员权限，不接设备命令代理，不向模型提供第二条 Shell。不修改 Android 业务代码、不切换用户运行时、不操作实机。

## 2. 先分清体积

| 实验盘 | 基础输入的普通文件 | Node 树 | DSH 依赖树 | 制盘后 ext4 已用 | 压缩 qcow2 系统盘 |
|---|---:|---:|---:|---:|---:|
| Alpine 3.24.4 | 8.25 | 194.71 | 954.17 | 1,456.23 | **359.16** |
| Debian 13 trixie-slim | 95.97 | 189.29 | 954.06 | 1,538.52 | **382.24** |
| Ubuntu 24.04.4 项目旧底盘 | 377.32 | 189.29 | 954.06 | 1,828.05 | **492.81** |

单位 MiB（1,048,576 字节）。前三列来自输入 tar 的普通文件长度，不含硬链接重复计费、打包头、后装工具和文件系统分配。基础输入不是安装完成后的系统体积。第四列用 `df -k` 读取制盘挂载点；Alpine 在 Koffi 调整目录前取值，调整不删除二进制。末列为三套重新制备且包含相同测量工具的压缩虚拟系统盘，不含公共内核、QEMU、HAP（鸿蒙应用包）、独立 64 MiB 数据盘，不是应用商店下载大小或内存用量。

- 相对 Debian，Alpine 少 **23.08 MiB（6.04%）**；相对本次 Ubuntu 底盘少 **133.64 MiB（27.12%）**。后者包含更多预装内容，不是同等开发工具下的发行版净差额。不能把这两个比例套用到 Android 的 `rootfs.bundle`。
- 每组 DSH 安装树都计到 **93,644 个普通文件**。例如办公文档组件 `@deepseek-ai/libreoffice-kit-wasm` 约 145.3 MiB，语音包 `sherpa-onnx-linux-arm64` 约 38.4 MiB。仅说明未压缩占用，不代表这些文件都在启动时读取，更不能据此直接删包。若目标是缩小首包，下一轮先测按需提供的可选功能、非目标平台二进制和映射文件；需保留离线使用方案、来源校验、许可和功能恢复验证。

## 3. 鸿蒙模拟器里的启动时间

**计时起点是 HAP 即将调用 QEMU 入口，不是点击桌面图标。终点是客体内带会话的 HTTP 200 HTML 全文读完，不是 ArkWeb 显示页面或输入框可用。**

单位秒，5 次中位数；括号给出最小至最大。三个分组 15 次均通过 401 → 303 → 200 HTML，并正常关机。

| 客体 | 引擎 → 初始化脚本 | 引擎 → 普通用户 | DSH 子进程启动 → 鉴权入口 | 鉴权入口 → HTML | 引擎 → 已认证 HTML |
|---|---:|---:|---:|---:|---:|
| Alpine | 1.62（0.94–1.86） | 1.84（1.16–2.32） | 81.58（72.37–97.70） | 3.26（3.20–4.51） | 89.05（79.30–107.34） |
| Debian slim | 1.66（0.96–2.42） | 1.93（1.23–2.74） | 69.24（65.35–88.76） | 2.53（2.40–3.38） | 74.37（70.23–96.56） |
| Ubuntu | 1.45（1.24–1.97） | 1.81（1.57–2.29） | 87.68（68.68–89.54） | 3.38（2.32–3.60） | 94.18（74.38–96.64） |

| 引擎 → 已认证 HTML（秒） | 第 1 轮 | 第 2 轮 | 第 3 轮 | 第 4 轮 | 第 5 轮 |
|---|---:|---:|---:|---:|---:|
| Alpine | 85.099 | 89.047 | 105.571 | 107.337 | 79.299 |
| Debian slim | 72.348 | 96.558 | 74.370 | 70.226 | 76.589 |
| Ubuntu | 96.269 | 96.635 | 75.052 | 94.176 | 74.377 |

每次按同一记录相减，再取各列中位数，不能把中位数直接相加。三组到普通用户的中位数相差最多 0.12 秒。按轮配对，Alpine 比 Debian 更早取到已认证 HTML 的有 1/5 轮，比 Ubuntu 更早的有 2/5 轮。15 次中创建 DSH 子进程到它打印入口这一段占总时长的 **90.2%–93.1%**。此段包含模拟执行、运行库、JavaScript 加载、应用初始化及串口传输等，未做逐函数归因。三组范围重叠，样本不足以分离调度和编译差异，更不是 ARM64 实机性能排名。

### 口径和误差

1. Windows 上的鸿蒙手机模拟器（x86_64、API 26）运行独立无附加权限的调试 HAP，进程加载上一轮同一份 QEMU 10.2.0 动态库。模拟 ARM64 Linux 6.12.60、2 核、768 MiB，禁用虚拟网卡和共享目录，只用客体内回环。统一从 ext4 系统盘直接启动同一 Bash 初始化脚本，不经过完整的 OpenRC 或 systemd 服务。[HiSH 发行包](https://github.com/harmoninux/HiSH/releases/tag/release-20260516)的 Alpine 3.22 引导盘只用于制盘，**不在计时路径中**。
2. 业务进程为客体 UID 1000，清空附加组并禁止获得新权限。三组使用 `@deepseek-ai/dsh@0.2.2-rc.5`、Node.js 24.23.0、Bubblewrap 0.12.0。DSH 版本与[项目配置](../../scripts/runtime-profile/package.json)相同，但为基于同一 npm 锁文件的独立安装，不等于 Android 内置 pnpm 布局，也没有移动预载或写入补丁。Alpine 用 `npm ci --os=linux --cpu=arm64 --libc=musl --ignore-scripts` 提取目标依赖，另行编译终端；Node 来自 Node.js 社区 **unofficial-builds（非正式构建）**。Debian、Ubuntu 复用同一官方 ARM64 glibc 归档。不能以相同版本号声称二进制相同。
3. 每轮只停止独立测试 HAP，恢复该组系统盘和同一空白合成数据盘副本，启动新进程。顺序：A/D/U、D/U/A、U/A/D、A/U/D、D/U/A；A 为 Alpine，D 为 Debian，U 为 Ubuntu。盘复制和 HAP 启动在计时之前；不清理宿主页缓存，不控制宿主调度和温度，属于**预置镜像、新客体、空白用户状态**，不等于首次解压、物理冷盘、日常已配置重启或热服务开页。
4. HAP 使用单调时钟，约每 10 毫秒观察固定串口标志，可能有调度和串口延迟。`CLOCK 0/1/2/3/4/5/6` 依次为进入初始化脚本、普通用户脚本、测量器即将创建 DSH 子进程、收到官方鉴权入口、匿名返回 401、登录返回 303、会话 200 且含 HTML。2 到 3 的差值计 DSH 启动；1 到 2 包括 Node 测量器自身启动。客体另以 `hrtime` 记录，表格不混用两个时钟。未记录令牌、Cookie 或用户请求。
5. 计时轮不执行版本探测、Shell 或附件测试。首条模型命令、PTY（伪终端）交互延迟、ArkWeb 首帧和输入、耗电、占用峰值与后台保活均未计时。上轮和本轮另跑的整套功能脚本含大量额外工作及正常关机，其总时长不计启动。这里也不是 Android 的 `HARNESS_START.elapsed_ms`。

## 4. 哪些原生功能要适配

| 项目 | 原始输入和反例 | 当前能证明的结果 |
|---|---|---|
| 官方 Shell 与 Koffi 3.1.1（本地函数调用库） | 桌面 ARM64 客体中，默认 `require('koffi')` 及直接加载 `linux_arm64` 各退出 134，直接加载 `musl_arm64` 成功。官方 Shell 测试同样退出 134。此时网页仍能完成 401 → 303 → 200 | 在实验镜像副本中仅把不适用的 Koffi `linux_arm64` 目录移出查找范围，保留自带 `musl_arm64`，不改 DSH 源码。相同 Shell 测试变为 0；鸿蒙 HAP 内 `ctx.shell` 也拿到指定输出、退出码 0 和 7，均未超时 |
| `node-pty` 1.2.0-beta.15 | 预编译 `pty.node` 要求 `ld-linux-aarch64.so.1`，在纯 musl 盘直接加载报 `ERR_DLOPEN_FAILED` | 用包内原始 `src/unix/pty.cc` 和同版 Node 头文件，在独立 Alpine ARM64 构建环境编译。只向实验树的 `build/Release` 提供匹配库，不携带编译器。HAP 中创建 Bash 伪终端，读回标记并退出 0。日志中的 `PTY_PREBUILT FAIL` 专测原件，和 `PTY_STATUS=0` 不矛盾 |
| 文件锁和图片 | `@deepseek-ai/node-addon-system-linux-arm64` 提供两种锁模块，Sharp（图片库）和 libvips 需要 musl 包 | HAP 中独占锁竞争返回 `EAGAIN`，释放后再次取得；Sharp 把 4×3 图转成 2×1 并复核尺寸；DSH 图片附件另测保存、读回 |
| 本地语音 | `dsh-experimental-speech-to-text-sensevoice` 的工作进程依赖 `sherpa-onnx-node`。1.13.8 的 ARM64 原生库在纯 musl 下也缺 `ld-linux-aarch64.so.1` | 鸿蒙 HAP 直接加载该绑定失败；桌面 Debian 对照可加载。**不等于所有语音入口都不可用，也没有验证整段转写** |
| 官方隔离与链接 | Landlock（内核文件访问控制）探测不可用。只测能不能执行 `bash` 无法说明沙箱工作 | 三组所用内核一致。Alpine HAP 的 `dsh-sandbox-local` 选用 bwrap，允许工作区内写、拒绝只读区和越界写。另验证硬链接策略；跨挂载点链接或改名仍为 `EXDEV` |
| DSH 文件和附件 | 不靠 Android 写入补丁 | 同一 ext4 数据盘的同目录、子目录硬链接和 inode 计数正确；16 路竞争恰好一个成功；官方文件新建、拒绝重复、按版本替换，普通附件共用对象、删除别名后读回，图片读回均通过。HAP 正常关机重开后再次读回通过 |

关键证据：Koffi 的 ARM64 平台包入口依次尝试 `linux_arm64` 和 `musl_arm64`；第一项若在进程内直接中止，就不能依赖 JavaScript 捕获异常再尝试第二项。仓库锁定的原生依赖版本见 [pnpm 锁文件](../../scripts/runtime-profile/pnpm-lock.yaml)。本次没有修改原 npm 下载物、Android 库或 DSH 官方包源码。若走 Alpine，平台构建应生成可单独校验的派生运行包，不得在用户已安装的独立 npm 树里临时挪文件或放宽摘要校验。

### 两条补充路线：不混入性能表

以下用 Windows QEMU 11.2.0、同内核、ARM64、2 核、768 MiB、离线快照、普通用户运行。它们回答“能否避开适配”，不是鸿蒙应用验收。

1. **改用 Alpine 仓库的 Node。** 用签名仓库中的 `nodejs 24.24.0-r0` 和完整 ICU 数据另测。保留 Koffi 选库和重编终端后，官方 Shell、PTY、bwrap、文件、附件、图片、独占锁和 HTTP 401 → 303 → 200 均通过；本地语音的绑定仍然加载失败。它与主对照的 Node 小版本和编译选项不一致，不能借用主表秒数。若继续 Alpine，应以发行版包或可复现的自建包复验发布方案。
2. **加 `gcompat 1.1.0-r4`（glibc 兼容层）。** 把重编的终端移出实验快照的模块查找目录，核对原始 `pty.node` 摘要。两轮均能直接加载原版终端库，但一执行 `spawn` 建立 Bash 伪终端就出现段错误。未调整 Koffi 的那轮，官方 Shell 仍以 134 退出；显式使用 musl 版后 Shell 才通过。保留重编终端并调整 Koffi 的另一轮能执行 PTY。加兼容层后能加载语音入口并读到 1.13.8；未装模型、未做转写。**只验模块可加载会误报成功，gcompat 不能直接替代这些针对性适配。**

### 和现有 Android 版本管理的关系

- [HarnessVersions.kt](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/HarnessVersions.kt) 的版本列表比较 `abi` 与 `arch`；[harness-packages.cjs](../../android/app/src/main/assets/support/harness-packages.cjs) 的 `compatiblePackage` 比对选定版本、`process.arch`、`process.versions.modules`。[制包程序](../../scripts/build-embedded-runtime.py) 另检 ARM64 ELF 和预编译路径。这些检查针对原来的平台组合，不是对任意 C 运行库的保证；本次同样是 Linux ARM64、同版 Node，已有反例。若引入新平台，不能孤立复用这一条兼容性判断，更不能从 Android 旧包直接复制整个 `node_modules`。
- **数据另验。** 用 Windows QEMU 的临时写层做四次互读：Ubuntu → Alpine、Debian → Alpine、Alpine → Debian、Alpine → Ubuntu。核对文本、权限、硬链接标识关系、普通附件对象和图片，四次均通过；原盘前后摘要不变。输入仅是同版官方 DSH、同样路径的合成数据。不是 Android 用户的旧目录、历史会话数据库、授权或插件迁移，不能据此承诺无损升级。

## 5. 保留旧版与下一步

- **架构分开。** Android 仍然是现有 PRoot + Ubuntu。鸿蒙的虚拟化后端、用户空间、DSH 版本、数据格式、Web 客户端能力分别识别。宿主只负责应用生命周期、受控文件导入导出和会话通信；面向模型只用官方 DSH Shell 在客体中执行命令，不提供可执行任意宿主命令的桥。硬链接改善来自独立客体内核和同一 ext4 挂载点，而非 Alpine 品牌。
- **运行包和数据不能混搬。** 运行包兼容信息至少包括系统架构、C 运行库、Node 原生接口、DSH 及插件版本。换库要重建原生模块，旧插件只能恢复启用清单及兼容配置。先关停、在数据副本验证、成功后切换选择记录；拒绝两套系统并发写同一盘。降级前先保全新写入，不能简单回滚覆盖。
- **旧 WebView 继续独立维护。** 原有 Android 更新顺序、旧镜像下载、鉴权预载、`.pnpm` 和浅层布局兼容、旧客户端脚本和样式仍走原路径。更换 Linux 不会升级渲染内核。鸿蒙 ArkWeb 需单验鉴权、同源限制、输入法、附件和返回键，不能用 HTML 200 代替。详见[原报告第 6、7 节](鸿蒙独立运行时选型与ARM64客体验证.md)及[旧 WebView 兼容方案](../design/旧WebView兼容与polyfill补丁.md)。
- **优先验证慢段。** 在可用的 ARM64 鸿蒙真机上，以合法分发后端、相同插件组合和已有数据，区分应用冷启、首次建档、DSH 重启和已运行时开页。先量模块解析、插件初始化、原生库加载，再谈删减或延迟加载。不能据此改 Android 默认行为或给出手机秒数承诺。

## 6. 一手材料与复核

- [Alpine 架构说明](https://alpinelinux.org/about/) · [3.24.4 ARM64 最小根归档校验值](https://dl-cdn.alpinelinux.org/alpine/v3.24/releases/aarch64/alpine-minirootfs-3.24.4-aarch64.tar.gz.sha256) · [3.24 主仓](https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/)。离线制盘时由客体包管理器验证签名索引和包，未启用不信任来源。
- [Node 官方容器的 Alpine 说明](https://github.com/nodejs/docker-node#nodealpine) · [非正式构建项目](https://github.com/nodejs/unofficial-builds) · [本次 Node 归档摘要](https://unofficial-builds.nodejs.org/download/release/v24.23.0/SHASUMS256.txt) · [Sharp 跨平台安装说明](https://sharp.pixelplumbing.com/install/)。非正式 ARM64 musl 构建是研究输入，不是直接发布建议。
- [DSH 上游](https://github.com/deepseek-ai/deepseek-harness) · [Koffi](https://github.com/Koromix/koffi) · [node-pty](https://github.com/microsoft/node-pty) · [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) · [Bubblewrap](https://github.com/containers/bubblewrap)。依赖分析以此次安装树的具体版本、文件头和实际调用为准，不以仓库主分支替代。
- 本机 `output/harmony-lab-20261221/alpine/Alpine实测证据.zip`：解压进入目录执行 `python audit.py` 可离线复算。`hap-*-1.txt` 至 `hap-*-5.txt` 是逐次串口和宿主计时，`benchmarks.csv` 是毫秒表；`hap-alpine-write/read` 是功能轮；`isolated.txt` 与 `onlymusl.txt` 是桌面 Koffi 对照；`diskcheck.txt` 为传输后核对的磁盘摘要；`native-inputs.json` 记录包版本、完整性与原生依赖。仅含脱敏记录、校验及实验源码，不含用户数据、运行镜像、安装包或签名材料。**离线可复核数字与检查项，不声称仅凭小包就能重建镜像或验证真机表现。**
