# 鸿蒙独立运行时选型与 ARM64 客体验证

2026-12-21 · 仓库基线 `514ec47d`。范围：不获取宿主 Root（管理员权限），不把 ADB、HDC 或 Shizuku 当成鸿蒙产品依赖。目标是保留官方 DSH 的命令执行、终端、网页、插件与审批机制。本文区分**本轮实测、历史记录、代码事实、设计建议**，不改变 Android 产品行为。

## 1. 结论及尚不能下的结论

- **Android 不换引擎，不强迁用户。** 现有方案是 Android 应用 + PRoot（用户态路径与系统调用转译）+ Ubuntu 用户空间。Debian 与 Ubuntu 是同一层的选择，不是 PRoot 的替代品。没有同机、同版、同工作负载的性能证据能支持换掉 PRoot。
- **鸿蒙已在本地手机模拟器的应用进程里跑通两套客体。** 无额外权限的调试 HAP（鸿蒙应用包）加载 QEMU，全系统模拟 ARM64 Linux；Ubuntu 24.04.4 和 Debian 13 都通过同一批 DSH 测试。不是只有电脑上的 QEMU，也不是在 HDC 调试身份下启动 DSH。没有真机、发行签名、商店分发或可用鸿蒙成品的结论。
- **硬链接取决于操作发生在哪里。** 两边宿主应用私有目录都出现了权限拒绝；鸿蒙应用中的两套 Linux 客体在各自的 ext4 数据盘上都能创建硬链接。跨挂载点仍然失败。改善来自这组“独立内核 + 虚拟块设备 + 客体文件系统”的组合，尚未分别量化每个因素，不能归功于 Debian。
- **鸿蒙只规划一种面向模型的 Shell（命令解释器）：官方 DSH Shell。** 不新增能执行任意宿主命令的“鸿蒙设备 Shell”。宿主能力、调试工具和访客内的命令执行是三种不同的权限来源，见第 5 节。

| 运行方式 | Ubuntu | Debian | 证据能回答什么 |
|---|---|---|---|
| Android 非 Root + PRoot | 项目现状；有历史 ARM64 真机记录 | 未做同机对照 | 历史能运行，并遇过链接拒绝。不能据此断言换发行版能解决 |
| 鸿蒙 x86_64 模拟器 + 调试 HAP + QEMU | 本轮通过 | 本轮通过 | 同引擎、同内核、同版 DSH 下的功能对照，不是 Android 上的性能对照 |
| Windows + QEMU | 本轮通过 | 本轮通过 | 独立复测，另做写入故障注入；不计作移动端验收 |
| Android ARM64 + 完整虚拟机 / 鸿蒙 ARM64 真机 | 未测 | 未测 | 不能给出性能排名、最低配置、后台存活率、续航、真机即时编译或上架结论 |

## 2. 非 Root 宿主：实际应用目录里的文件语义

### 2.1 同一份原生测试，两个应用身份

本轮另建临时 Android 15 / API 35、x86_64、`userdebug` 系统镜像，SELinux（强制访问控制）为 `Enforcing`。测试 APK 目标 API 35、不可调试、无额外权限，由应用进程自行调用文件 API，不用 `adb shell` 的结果冒充应用。鸿蒙为 API 26、x86_64、DevEco SDK 26.0.1、无额外权限的调试 HAP，通过 ArkTS 的应用上下文取得目录再调用原生代码。两端均用新建的私有子目录、固定数据和普通应用 UID。未连接或操作忙碌中的实机。

| 位置 | 同目录 / 子目录硬链接 | 相对符号链接 | 普通改名 | `renameat2(RENAME_NOREPLACE)` 目标空闲 / 已存在 |
|---|---|---|---|---|
| Android 应用 `files` 和 `cache` | 均为 `EACCES` | 成功 | 成功 | 成功 / `EEXIST`，旧文件标识未变 |
| Android 应用专属外置目录 | 均为 `EACCES` | `EACCES` | 成功 | 成功 / `EEXIST`，旧文件标识未变 |
| 鸿蒙应用 `files` 和 `cache` | 均为 `EACCES` | `EACCES` | 成功 | 成功 / `EEXIST`，旧文件标识未变 |
| 鸿蒙 HDC 测试目录，调试用户 | 均提示权限不足 | 未测 | 成功 | 未测；此行不参与应用结论 |

复查方法：`linkat` 后检查原文件的 `st_nlink`，失败时仍为 1；另取两个不同的文件，先向空闲目标执行不替换改名，再向相同目标执行第二次，核对目标的设备号和 inode（文件标识）仍等于第一份。`13 = EACCES`，`17 = EEXIST`。Android 还使用 `android.system.Os.link` 独立复测，三类目录均拒绝；复制和同挂载点改名成功。

Android 审计摘要（仅保留测试应用相关字段）：`avc: denied { link }`，来源 `untrusted_app`，目标分别为 `app_data_file`、`fuse`，`permissive=0`。**不启动 PRoot 也能重现**，因此本次 Android 拒绝并不以 PRoot 为必要条件。鸿蒙只取得返回码，不推断其具体安全策略。两次原生探针源码共用本地 `cases.h`。这不是 Android 正式 APK 在 ARM64 PRoot 内的重测，尤其不能把宿主 `renameat2` 成功当作其经过 PRoot、旧内核或外部文件提供方也必然成功。

历史真机对照：[真机缺陷与改进清单](真机缺陷与改进清单.md) 记录了 2026-09-14 荣耀 Android 16、ARM64、Ubuntu 24.04、DSH 0.1.5-rc.2 的 PRoot 访客，在 `/root/1`、`/tmp`、`/sdcard` 均遇到硬链接拒绝、改名正常。当时应用版本未独立确认；它不是今天这版运行时的验收单。

### 2.2 为什么不能直接移植解包目录

Android 私有目录里符号链接能创建，而同一操作在这次鸿蒙应用私有目录里失败。不能直接照搬 `/opt/dsh`、pnpm 链接、`/bin` 别名和插件依赖树；把所有符号链接复制成实体还可能产生重复的 Cordis（插件框架）模块实例。建议把系统树、工作区、附件及临时发布目录放在客体盘内，宿主只保存磁盘文件。宿主文件选择器、共享目录、9P 挂载或云盘应单独测试，默认用有授权的导入/导出，不能预设它们提供同样的链接、锁、权限或持久化语义。

## 3. 鸿蒙应用内的 Linux 对照实验

### 3.1 为什么调试命令失败而应用能跑

同一个 x86_64 模拟器、同一份 HiSH 发行包的 QEMU 10.2.0 动态库。HDC 用户 UID 2000 调试目录中的启动器可加载库，但调用虚拟 CPU 时出现 `mprotect failed: Permission denied`。另编译的调试 HAP 加载相同库，先在无盘暂停状态取得 QMP（QEMU 管理协议）响应并正常退出，再做真实开机。**只确认两种执行上下文结果不同**，没有证明是某一项签名、权限或系统规则导致。未调整系统保护、未申请特殊权限。

- HAP 的原生工作线程启动 QEMU，固定参数，2 个虚拟 CPU、768 MiB 客体内存、`virt` 机型、TCG 动态翻译、ARM64 Linux 6.12.60。无虚拟网卡、无共享目录、无宿主转发；没有模型密钥和付费调用。768 MiB 是本次配置，不是峰值内存或最低要求。
- 系统盘在电脑上离线制成 qcow2（写时复制磁盘格式），通过 HDC 调试包文件通道放入**测试应用自己的目录**，核对摘要后由 HAP 启动。系统盘直接挂为 `/`，另一块 64 MiB 合成数据盘以 ext4 挂在 `/lab`。这不是应用自己下载、解压、升级的产品流程。实验用缓存目录不能作为生产数据位置。
- 客体初始化只负责挂载和降权，业务以 UID 1000、清空附加组、禁止提权运行。未获得宿主 Root。两组直接使用同一份官方 Linux ARM64 Node.js 24.23.0、从 npm 独立安装的 `@deepseek-ai/dsh@0.2.2-rc.5`、Bubblewrap（命令隔离工具，简称 bwrap）0.12.0。Ubuntu 基于项目旧用户空间，移除原 `/opt`、用户目录等后换入相同 Node 和官方 DSH；Debian 使用 trixie-slim。没有在这两组里加载移动端预载、PRoot、设备插件或移动端写入补丁。
- 这两套测试镜像不是发布候选。用户空间工具有所不同，例如 Bash 分别为 5.2.21 和 5.2.37。最早桌面 Ubuntu 的 Node 24.19.0 + DSH 0.2.1-rc.1 仅是旧镜像冒烟，未拿来比较。

### 3.2 两套客体均通过的项目

| 项目 | 实际执行与核对 |
|---|---|
| 官方命令和终端 | 在 Cordis 中加载官方 `dsh-subprocess-local`、`dsh-bash-local`，`ctx.shell` 返回预期输出和退出码 0、7，均未超时。`node-pty` 创建 Bash 伪终端并读回标记，退出 0 |
| 官方沙箱 | 单独调用 `dsh-sandbox-local`，自动选中 bwrap。只读命令成功、写失败；工作区内写成功、目录外失败，查盘仅允许的文件存在。硬链接另测：只读失败、工作区内成功、向外失败。不能只凭向外链接失败判断原因，绑定挂载本身也可能导致跨挂载点错误 |
| 原生硬链接 | 同目录和同盘子目录共用同一 inode，链接计数从 1 到 3，删除一个别名后原件仍可读；目标已存在返回 `EEXIST`。16 个候选异步竞争同一目标，1 次成功、15 次 `EEXIST`，核对赢家内容 |
| 反例 | `/lab` 至 `/tmp` 的 `link` 和 `rename` **都返回 `EXDEV`**。两个创建方都先观察到目标不存在，再依次普通改名，第二份覆盖第一份。这是构造的交错次序，不是当前应用实际丢文件的报告 |
| 官方文件与附件 | `ctx.fs.writeText` 新建、拒绝重复新建、按版本更新；`ctx.attachments.saveFile` 两个名称共用一个对象，删除一条引用后另一个仍可读；`saveImage` / `readImage` 对合成 PNG 完成保存、摘要与尺寸复核 |
| 官方 Web 服务 | 客体内回环匿名 401 → 临时入口 303 → 持会话访问 200 且为 HTML。未打印令牌。**不是鸿蒙 ArkWeb 打开对话页**，也不等于 Android 双层鉴权已经移植 |
| 正常重启 | 各自卸载数据盘、关机，重新启动同一系统和原数据盘；文本、文件权限、同 inode 关系、通用附件和图片读回通过。各轮更新测试 HAP 只切换测试编号、磁盘和输出文件，不是系统断电测试 |
| 跨发行版验证 | Ubuntu 正常关机后复制整块合成数据盘，核对副本和原盘 SHA-256 相等。Debian 挂载**副本**，同一批读回检查通过。再核原盘摘要没变；副本经读写挂载后整盘摘要已变化。说明即使只做读取测试也应隔离原盘，不承诺磁盘字节完全不变 |

这项跨发行版测试只覆盖同内核、同版 DSH、同 `/lab` 路径的合成文件和附件。**没有转换 Android 的目录树、旧会话数据库、绝对路径、插件、系统密钥或真实用户配置。** 也没验证模型发起工具调用、完整审批、MCP（模型上下文协议）、取消、终端重连、后台保活或商店签名。

### 3.3 引擎和沙箱不能混为一层

本内核的 Landlock（Linux 内核文件访问控制）探测为 `unusable`。先前电脑 QEMU 对照中，只用 `chroot` 改根目录时 bwrap 不可用；将独立挂载切成真实客体根后成功。鸿蒙 HAP 使用真实客体系统盘启动，也成功。`full` 是官方提供方对所选策略的报告，不能证明网络、所有插件或宿主数据已经隔离。Android 现有路径是另一条：`RuntimeSandboxRunner` 把官方 `runnerCommand` 接到 `sandbox-runner.sh`，再给 `landlock-run` 配置 PRoot 加载器所需路径。不能拿一侧的结果替另一侧背书，也不应在受限模式失败时静默换成不受限命令。

## 4. Android 现有写入保障不能删

先区分四条路径，避免把旧文档里一种回退当成全部实现。

| 生效位置 | 仓库里的实际实现 | 跨版本风险 |
|---|---|---|
| 宿主解压归档 | [SafeRootfsExtractor.kt](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/SafeRootfsExtractor.kt) 的 `createHardlinks` 验证边界、目标为常规文件且目的不存在；特定拒绝时复制并补权限 | 复制不会保留共用 inode。符号链接有另一套处理；不能据此保证包去重和原生模块加载 |
| DSH 主进程启动预载 | [RuntimeCommand.kt](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeCommand.kt) 通过 `NODE_OPTIONS` 加载 [mobile-auth-preload.cjs](../../scripts/mobile-auth-preload.cjs)，后者只拦已识别的会话、附件、文件发布布局和指定错误。无关 `link`、`EEXIST` 与普通 I/O 错误不转成成功 | 启动器按启动事务刷新预载；不是给终端、pnpm、全部插件或任意脚本提供全局硬链接支持 |
| 移动端辅助程序 | [mobile-session-publish.py](../../scripts/mobile-session-publish.py) 对会话执行不替换改名；对新文件、附件对象及别名，在目标侧私有目录复制、保留受限权限、同步，再用 `renameat2(RENAME_NOREPLACE)` 发布，保留源对象。该路径不能用先判断再改名替换 | 脚本和 Python 由运行时提供，见 [构建程序](../../scripts/build-embedded-runtime.py)。仅升级 APK 不等于旧盘内的 Python 及脚本都已更新。新旧组合须核对路径、权限、摘要、错误码和发布能力 |
| 内置 DSH 包级补丁 | [pnpm 补丁登记](../../scripts/runtime-profile/pnpm-workspace.yaml) 锁定 0.2.2-rc.5；`dsh-fs-local` 和 `dsh-attachment-local` 对部分错误另有改名或复制回退。附件别名不能把原对象搬走 | 这是另一层，并非每次都经过。部分分支的“复核后普通改名”有并发窗口；别名复制可能重复占空间。独立 npm 版本不能假定带有这些补丁，不能直接覆盖官方安装树 |

**额外实验：撤掉移动端适配会怎样？** 在电脑 QEMU 的 ARM64 Ubuntu 客体中，以 UID 1000 在独立 ext4 数据盘运行同一份未经 pnpm 补丁的官方包。只把 Node 的异步 `link` 替换为固定抛出 `EACCES`，其余创建、复制、同步、原子改名、原版文件和附件接口均真实执行。对照组不加载预载，实验组加载本仓库预载及镜像内真实 Python 3.13.5 与辅助程序；镜像内脚本 SHA-256 与仓库一致。用的是合成内容，未接触用户数据。

| 操作 | 不加载移动预载 | 加载移动预载 |
|---|---|---|
| 官方 `writeText` 新建 | `FS_IO_ERROR` | 成功并读回 |
| 官方通用附件、图片 | 两者均为 `ATTACHMENT_WRITE_FAILED` | 两者均成功并读回；通用附件实际经历对象与别名两次拒绝 |
| 符合会话路径格式的合成发布 | `EACCES` | 成功；不是完整会话引擎迁移 |
| 无关路径上的硬链接 | `EACCES` | 仍为 `EACCES` |

[辅助程序的 16 项测试](../../scripts/mobile-file-publication.selfcheck.py) 在该 Linux 客体内全部通过。这个实验把**系统拒绝**和**应用能否正确回退**分开，不能声称所有 Android 真机都已通过。不能因为硬链接失败而把现有 17 项产品自检改回单独告警；发布验收应直接测新建、重复创建、覆盖、会话和附件读回。旧文档[运行时补丁与 dsh 写入回退](../design/运行时补丁与dsh写入回退.md)描述的是一部分历史路径，不是完整现状。

## 5. Shell 和宿主能力的实际边界

### Android：已有两个不同入口，保留原状

1. 用户点击打开，启动器经 `MobileRuntimePlugin`、`MobileRuntimeController` 进入生命周期控制，由 `RuntimeLaunchResolver` 准备脚本和绑定，`RuntimeSupervisor` 启动服务。`RuntimeCommand.prootArgv` 使用 `-r`、`-w /root`、受控 `-b` 绑定及清理后的环境。访客写着 `/root` 或 `USER=root` 不是获得宿主管理员身份。当前调用参数并没有启用通用的硬链接仿真。
2. 官方 DSH 内的命令由官方 Shell、子进程和沙箱提供方处理；终端走伪终端。例：项目 `git status` 的目标是当前工作区。已经授权的宿主绑定仍可产生宿主侧文件变化，PRoot 不是独立安全内核。
3. `mobile_device_shell` 是设备插件的另一条路。插件通过带鉴权的本机设备桥送请求，`DeviceBridgeServer` 检查凭据、开关、授权和执行通道；它与访客共享宿主回环。**令牌不能把同一 UID 下的任意访客进程变成彼此隔离的主体。** 不因为鸿蒙调研而删除 Android 现有通道，也不把它直接移到鸿蒙。

### 鸿蒙：建议一个 Shell，宿主不提供通用命令代理

```text
用户点击 → 鸿蒙启动器管理系统盘、数据盘、进程状态与停止
页面 → 仅限当前会话的私有通道 → 客体 DSH Web 服务
                               ├─ 官方文件、会话、附件服务 → 客体数据盘
                               ├─ 官方命令、审批与沙箱 → 客体 Bash 和项目工具
                               └─ 官方终端 → 客体伪终端
用户显式选文件 → 宿主官方文件接口 → 校验、限额、复制 → 客体导入区
开发机 HDC → 仅调试部署、取回测试结果；不接入模型、网页或发布包
```

上图的宿主通道是**拟议设计**，本轮只实测客体内部。不要按命令字符串猜测该去哪个系统；按注册工具、进程归属、可访问资源与授权对象决定。客体 `ls` 只看客体可见树；要求控制宿主应用的命令不能自动改道 HDC。打开文件或分享结果走用户触发的官方 API，不给网页执行宿主脚本的接口。无法满足授权时明确不可用，不能回落为更高权限。

- **网络**：完整虚拟机的两个回环互不等同。客体 DSH 只监听自身回环，需另验私有代理或受限通道、双向会话绑定、WebSocket、来源限制、令牌轮换和撤销。不要照搬 HiSH 在 `startVm.ets` 中默认面向全部网卡的端口转发，也不能把能连接回环等同于已鉴权。
- **共享**：不默认映射宿主主目录、应用密钥、用户文件树、设备节点或调试套接字。导入导出按选中的资源处理，拒绝越界链接、异常路径和超限内容；临时副本在目标文件系统内发布。网络、代理和文件通道会改变隔离边界，所以截图中“命令只能影响虚拟机自身”的绝对说法不成立。
- **复用范围**：先共享用户可见行为、状态、版本清单含义、错误类型、就绪判定及测试样例；Android 保留 Kotlin/PRoot/设备桥和 WebView，鸿蒙独立实现 ArkTS、引擎生命周期、磁盘与 ArkWeb。没必要先把 Android 控制器拆成跨端框架。两端可复用同一套官方 Linux 包，但分别验证原生模块、沙箱策略与入口。

## 6. 旧版本、数据迁移与真正可回退的条件

### 现有版本不动

- [应用更新](../operations/首次配置.md)只更新启动器，不偷偷更换 Ubuntu。安装镜像、独立 Harness、插件及系统 WebView 分别管理；保留手动启动、手动切换、在线旧版和离线入口。按项目约束，最新之外至少保留 3 个可重新下载的不同旧版 Ubuntu 运行时及原标签、清单、镜像和摘要。这是保留要求，本轮未逐个联网下载安装历史版本。
- [同引擎更新](../design/运行时更新与数据保留.md)继续使用 `RuntimeInstaller`、`RuntimePreservePolicy`：同文件系统内用 `Os.rename` 暂存整棵 `/root`，兼容旧版按项暂存；排除缓存、旧令牌、自动生成脚本和版本绑定链接。模型配置按现有专门逻辑回填，冲突保留供取回；`/usr`、`/opt` 自装软件不在原有保留范围。保留现有提升、撤回、中断恢复和上一版处理。
- 独立 npm Harness 位于 rootfs（根文件系统）之外。`HarnessVersions` 和 `MobileRuntimeController` 使用 `pending` / `previous` 登记切换，检查原生模块 ABI（应用二进制接口）、重新接链、恢复和检查插件；仅在启动代次仍有效、服务进入 `RUNNING` 且进程存活后提交选择。不要把启动时的轻检查退回每次全树验算，也不能把切换版本等同于切换数据格式。

### 若未来确实需要跨引擎：先做可取消的副本迁移，不做原地替换

| 阶段 | 必要条件与失败处理 |
|---|---|
| 识别和停写 | 记录启动器、引擎、发行版、数据格式、DSH 来源/版本、插件与 Web 客户端能力。用户明确选择；停止服务、终端、后台写入和插件任务，确认锁、空间、备份可读。没有兼容读写器就不切换 |
| 复制与转换 | 独立清单、系统盘、数据盘、迁移记录；保留旧盘不动。Android 目录与虚拟磁盘不能直接 `rename`。从可信导出建立加密副本，校验路径、大小和摘要；在客体内重建允许的链接、权限和属主，拒绝越界和特殊设备文件 |
| 恢复业务数据 | 会话及索引、附件对象和引用、工作区（含未提交内容和隐藏目录）、技能、配置分别核对。旧 `/root/1` 等绝对路径要显式映射或标出不兼容，不能认为换成普通用户的家目录就能自动打开。密钥重新授权或安全导入，凭据文件仅所有者读写；不复制旧登录令牌、过期设备授权或平台密钥句柄 |
| 重建程序部分 | 原生依赖、`node-pty`、插件二进制按目标平台和 ABI 重装，校验来源与摘要。仅恢复原启用组合，校验官方按需插件、Cordis 实例唯一性。旧用户自装工具先列清单，不承诺复制即可运行 |
| 验证与提交 | 在新副本中打开历史会话、搜索、继续写入、恢复附件、开终端、执行受限命令、检查页面授权与中文输入；正常重启和中断恢复都通过后，原子切换**选择记录**。每一步可取消；失败保留旧选择。禁止两引擎同时写同一会话目录 |
| 回退 | 首次写入新格式前，回到旧引擎和旧快照即可。此后回退要先冻结并保留新版增量，支持的内容通过显式反向导出恢复，不支持的内容保留新版只读副本并告知差异。**回退程序不等于新数据能被旧版无损读取。** 不自动清旧盘 |

## 7. Android 旧 WebView 兼容是独立的发布条件

换 Node 或 Linux 不会升级手机系统 WebView。未来维护时，至少分别记录 `启动器版本 × 运行时及依赖布局 × 内置/独立 DSH × 页面产物 × 实际 WebView 版本`，不能按 Android 系统版本猜浏览器能力。

| 位置 | 已有约束，后续必须保留 |
|---|---|
| 启动器与内置前端 | [Vite 配置](../../vite.config.ts) 的常规模块目标为 Chromium 74；[前端降级脚本](../../scripts/downlevel-harness-frontend.mjs) 保留模块和 Chromium 58 经典脚本入口；[运行时客户端降级](../../scripts/downlevel-runtime-web-clients.mjs) 还处理嵌套客户端和上传线程。语法解析失败不是后注入垫片能救的。构建目标不等于所有同版本设备均已通过验收 |
| 已装旧运行时 | `MobileAuthPreload.install` 随启动事务刷新鉴权预载；旧 `.pnpm` 布局通过匹配版本、原字节和摘要的别名修补 `dsh-app-boot`，浅层布局在打包时应用补丁。0.4.9 内置“继续”保存修补仅命中指定原件，不覆盖未知客户端或用户修改 |
| Android 页面容器 | `HarnessActivity` 限定来源、会话 Cookie 和页面导航；`HarnessPolyfill`、`HarnessThemeBridge` 负责文档起始注入、加载后兜底、旧布局和主题。保留相应 JS/CSS、事件与外置浏览器鉴权，不把 Android 专用凭据交给鸿蒙网页 |
| 独立 npm 版 | [HarnessVersions.kt](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/HarnessVersions.kt) 以当前 WebView 主版本 **≥94** 作为独立前端门槛。过旧或不可识别时，选择独立版被拒；已有独立选择在启动时走内置回退，仍能手动切回内置。94 只是当前门槛，不保证未来任意 npm 前端都兼容 |
| 鸿蒙 | ArkWeb 单独验收脚本能力、页面和私有通道。可复用有清晰版本标识的 Web 产物和测试用例，不复制 Android 注入类、设备桥或系统 WebView 的版本判断 |

至少回归：新启动器 + 旧 `.pnpm` 盘、旧启动器 + 兼容浅层盘、新启动器 + 新盘、独立版切回内置和降级；覆盖旧经典入口、74、93/94 边界、版本不可识别与较新内核。核对首次工作区、预览版“继续”失败重试、中文输入、附件上传、主题、窄屏弹层、会话恢复、外置鉴权和停止后不再打开页面。本轮没有在旧 WebView 实机上验收。

## 8. 选型的取舍、开源依据和下一步

**为什么 Android 现状值得保留：** 在同架构 ARM64 上，PRoot 不必模拟 CPU 和整套机器，也不需为另一套内核分配客体内存。现有工作区、回环、文件管理、手动启停、版本恢复和设备能力能沿用。代价是路径和系统调用转译、宿主内核限制以及设备差异。项目 [AGENTS.md 第 18 条](../../AGENTS.md) 的小米 14 Pro 隔离包历史实验，仅调整依赖布局，五次同进程服务重启的 `HARNESS_START.elapsed_ms` 中位数便从 12455 到 9155 ms。它说明依赖布局足以显著影响结果；不是正式版冷启，也不是 PRoot 与虚拟机的对照。

**为什么鸿蒙值得继续试独立 Linux：** 应用只读写几份普通磁盘文件，内部目录项和链接交给客体内核，能保留更多原版命令、原生模块和文件语义。代价是虚拟 CPU 翻译、内存、系统盘分发、宿主与客体通道、耗电、后台回收与异常关机恢复。若依赖即时编译，开发版成功不能代替正式包授权。两套客体在已测功能上打平；先用 Ubuntu 作为与 Android 兼容的对照，Debian 精简版作为独立打包对照。**没有同等软件清单、同等工具链的体积对比，也没有性能胜者。**

| 一手资料 | 对应判断 |
|---|---|
| [PRoot 项目原理](https://proot-me.github.io/) · [Termux PRoot-Distro](https://github.com/termux/proot-distro#limitations) · [本仓库构建脚本](../../scripts/ci-build-proot-runners.sh) | `ptrace` 转译后仍由宿主内核处理。Termux 有 `--link2symlink` 硬链接仿真和专门迁移处理，非原生硬链接；本项目构建固定 Termux PRoot v5.1.107.78，启动参数不等于 Termux 默认配置。鸿蒙本轮符号链接也被拒，不能照搬这个开关 |
| [Android 应用沙箱](https://source.android.com/docs/security/app-sandbox) · [系统 WebView 提供包](https://developer.android.com/reference/android/webkit/WebView#getCurrentWebViewPackage()) | 应用原生代码同样受沙箱约束；WebView 应按实际提供包判断。具体 `link` 拒绝依据本次审计，不是官方文档对所有机型的保证 |
| [Linux link(2)](https://man7.org/linux/man-pages/man2/link.2.html) · [rename(2)](https://man7.org/linux/man-pages/man2/rename.2.html) · [unshare(2)](https://man7.org/linux/man-pages/man2/unshare.2.html) | 跨挂载点失败、不覆盖发布与普通改名的区别、受限改根环境中的命名空间约束 |
| [QEMU 全系统模拟](https://www.qemu.org/docs/master/system/introduction.html) · [HiSH 固定源码](https://github.com/harmoninux/HiSH/tree/8aeaff84080787f6775e96befcf4a2b728896d25) · [HiSH 发行包](https://github.com/harmoninux/HiSH/releases/tag/release-20260516) | 本次使用发行包中的模拟器动态库和内核，不是直接运行 HiSH 客户端。源码中的多后端与端口转发仅用于分析。实验包未分发；分发前逐项核对应用、内核、引擎、依赖及源码许可义务 |
| [Kernarium](https://github.com/imxieyi/Kernarium) · [uml-ohos](https://atomgit.com/realhackeris/uml-ohos) · [qemu-ohos](https://github.com/harmoninux/qemu) · [内核配置](https://github.com/harmoninux/linux-config) | ARM64 上另测用户态 Linux 引擎及无需 JIT（即时编译）的解释执行后端。上游提供相应方向，**本次未运行这些后端**。不要把用户态内核能启动等同于 Node/V8 和插件可用 |
| [官方 DSH](https://github.com/deepseek-ai/deepseek-harness) · [Bubblewrap](https://github.com/containers/bubblewrap) · [Debian 基础镜像](https://github.com/debuerreotype/docker-debian-artifacts) | 优先复用 DSH 官方提供方，不重写 Shell；实际隔离能力要按客体配置和具体命令验证 |

**下一阶段验收顺序：**

1. 在鸿蒙 ARM64 实机，以目标分发方式允许的引擎和权限跑同样的离线测试。先有普通应用可重复启动、退出、重开，再做 ArkWeb 与客体私有连接；不使用 HDC 运行期代理。验证导入导出、并发写入、空间耗尽、强制终止、重开与快照恢复，再验模型审批、终端重连、插件安装和 MCP。
2. Android 实机空闲且用户允许后，只用隔离测试包和合成数据。先测宿主应用、当前 PRoot、当前主服务预载和终端四条路径；再以相同 Node、DSH、插件和依赖布局做 PRoot + Debian、虚拟机 + Ubuntu / Debian 的对照。无法运行的格子记为不可用，不换成桌面结果。不得覆盖正式安装、降级或重置用户环境。
3. 每个可用组合分别测首次展开、应用冷启、同进程服务重启、已运行时开页、首条命令、文件密集任务、内存峰值、耗电、后台恢复及失败率。每种重复至少 5 次，报告范围、中位数、失败样本和是否发生修复或自检。保留 `HARNESS_START.elapsed_ms`、页面首次提交与输入可用三个独立时间点；不把 QEMU 整套脚本耗时当启动时间。没有明确功能收益、成本可接受和可逆迁移三项证据前，不改 Android 默认引擎。

## 9. 本地证据与可复核范围

实验在 Git 忽略的 `output/harmony-lab-20261221/`。小型证据包 `运行时验证证据.zip` 包含脱敏结果、测试源文件、摘要和说明，不包含镜像、APK、HAP、签名材料或真实用户数据。它用于复核方法和输出，单独检出本笔记或证据包不能重建全部镜像。临时鸿蒙 HAP 和调试目录已清理；没有更改 Android 产品包、正式配置或系统保护。

| 文件 | 内容 |
|---|---|
| `androidprobe/app-result.txt`、`androidprobe/selinux.txt`、`atomicprobe/repeat.txt`、`haplab/app2-reboot.txt` | Android Java 调用和审计；同一 `cases.h` 在两端的原生对照 |
| `hapengine/serial-hap1.txt` 至 `serial-hap5.txt` | 顺序：Debian 写入、Debian 重开、Ubuntu 写入、Ubuntu 重开、Debian 读取 Ubuntu 数据盘副本。`copy-verify.txt`、`copy-post-check.txt` 为挂载副本前后摘要 |
| `ab2-{debian,ubuntu}-{write,read}.txt`、`pubcheck.txt` | Windows QEMU 11.2.0、2 个虚拟 CPU、3072 MiB、无网、无共享目录的复测，以及对 `EACCES` 的故障注入。`linkcheck.mjs` 为两端共用的业务检查 |
| `debian-combined-serial.txt`、`debian-chroot-serial.txt`、`replay.py` | 更早的电脑离线引导对照。`replay.py` 只重跑早期基准，不包含本轮 HAP、磁盘或文件回退试验 |
| `regression.txt`、`preload-regression.txt`、`jvm-check.txt` | 本轮定向 Node 测试 171 项：169 通过、2 项 POSIX 用例跳过。Android JVM 12 类 129 项：125 通过、4 项链接相关用例跳过。不能说所有跨端测试均通过 |

| 固定输入 | SHA-256 |
|---|---|
| HiSH 发行压缩包 | `8fd276a42e76a9673297491c1dd2ce8f3a18dcdba1221b855cc33afca37ee240` |
| 模拟器 x86_64 QEMU 动态库，打包前 | `31440230c1f071fe4995c36f236d1a637d8c4c573b2adb5f052bda4eee812bb4` |
| ARM64 Linux 内核 | `592eb21f5938b8f90b0ff7adfed424c212c1c8d0d0793b97d7d1813ff234f9e3` |
| Debian trixie-slim ARM64 基础归档 | `48fb00926fe468d83ca04ee6775f36350d17e0f328dfcb03aadb5de0c52ae3f6` |
| Node.js 24.23.0 Linux ARM64 归档 | `2887a787e600588c0bac69748f8544b5627aff1e6957634225e6f59940297d7b` |
| 独立 npm 依赖锁 | `5d5532ba1e3921d76f131ac278e3a9168712fae3ca87c1fa5b2db6adc6d69ee0` |
| Debian 系统盘，首次启动前 | `7a3ea734229f57bc46109d9a2a6fc38b00e48400a235fa89f3975a6d041d1c2f` |
| Ubuntu 系统盘，首次启动前 | `ad3585d2487fbd2ac6f93ee76e82ee0ec52e9d3a21e893d2ad9ff9093b375c41` |
| 初始空数据盘 | `f4a3d2eee1ca0f6d0c0d9b8c1014eb367d54c515827eaa242ac96b64833843f9` |
| Ubuntu 正常关机后的合成数据盘，复制前后原件 | `cbc91e445bbf7941dac7bbf80b9c1ec30d455f80138b67775aa802d777e86cb7` |
