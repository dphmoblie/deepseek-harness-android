# Android 与鸿蒙能否共用一套 ARM64 运行时？

2026-12-22 · 仓库基线 `514ec47d` · 双端本地模拟器，未连接在用的手机或平板。本文是可行性评估，不是发布方案已实施的声明。

**建议先共用一份 Linux ARM64 用户空间，不替换 Android 的 PRoot。** 本次没有给鸿蒙重新安装 Node.js 或 DSH，而是把实际 Android 运行时 `0.4.7-mobile-741` 用作两端的共同输入。Android 普通应用用项目解包器还原它；鸿蒙普通调试应用从以它制成的独立 Linux 盘启动了原包的 Node、DSH 和终端。两边均按同一原始归档核对了 39,698 条核心记录。可复用的已经不只是版本号。

**不能推出两端可直接使用相同的最终安装包、引擎或可写目录。** 这份旧包带有 Android 定制。鸿蒙实验另加了内核引导、普通用户、磁盘和隔离工具，制盘是在电脑完成的。原包默认工具搜索路径下，官方受限命令在该内核上 5 次都找不到沙箱；增加独立的 Bubblewrap（命令隔离工具，简称 bwrap）后，四项读写边界测试才通过。没有取得宿主 Root（管理员权限），没有新增宿主命令通道。

## 1. 两端用的是哪一份内容

| 核对项 | 结果 |
|---|---|
| 归档 | `ubuntu-24.04-arm64-deepseek-harness` / `0.4.7-mobile-741`，Ubuntu 24.04.4，gzip 压缩 425,664,784 字节（405.95 MiB） |
| 清单与文件 | 本地清单预期 SHA-256 与原包实算一致：`27f7878ecb8052a8f9398578141bb5ddb3f3b6dcd488bc055ffc82d0277e1dda`。这是内容一致性检查，不是独立签名认证 |
| 执行栈 | Linux ARM64、glibc（GNU C 运行库）、Node.js `24.19.0`、原生模块 ABI（二进制接口）`137`、DSH `0.2.2-rc.5`、pnpm 隔离式 `.pnpm` 依赖目录 |
| 归档全量 | 45,144 个普通文件、9,471 个目录、5,496 个符号链接、2 个硬链接条目。核心核对集是其中一部分，不含整个 Ubuntu 和 Python 工具链 |
| 鸿蒙实验盘 | ext4（Linux 文件系统）虚拟容量 2,560 MiB，制盘后已用约 1,456 MiB；qcow2（写时复制磁盘）Zstd 64 KiB 压缩后 443.02 MiB，另有内核、引擎、64 MiB 合成数据盘。不是应用商店下载量 |

注意区分三个时间点：[仓库自带清单](../../android/app/src/main/assets/runtime/runtime-manifest.json) 是 `0.3.4-mobile-572`，**不是**本次 741；[当前打包脚本](../../scripts/build-embedded-runtime.py#L1028) 默认 Node 输入为 `24.23.0`，且[持续集成流程](../../.github/workflows/android-build.yml#L445)使用浅层依赖。741 是有实物的历史包，不能代表当前在用手机、未来浅层包或所有独立 npm 版。

### 同一输入，两条独立核对路径

| 核对范围 | 普通文件 | 符号链接 | 核对结果 |
|---|---:|---:|---|
| `/opt/dsh` | 31,026 | 3,373 | 原包的 DSH、依赖、补丁和内置页面，无重新安装 |
| `/opt/node` | 4,708 | 3 | 没有替换 Node 或重编依赖 |
| `/root/.dsh/profiles/node_modules` | 0 | 585 | 链接目标一致；Android 还确认 585 项均能解析 |
| `/usr/local/bin/dsh` 和两份初始网页配置 | 3 | 0 | 内容一致；制盘时两份配置从 0644 收紧到 0600，官方两包组启动前另改启用清单 |
| **合计** | **35,737** | **3,961** | **699,949,978 字节普通文件内容**。不含目录、属主、扩展属性和运行后新写入 |

- **Android 实测。** API 35、x86_64、SELinux 强制模式、不可调试、无额外权限的临时 APK（安卓安装包），应用自己的非特权身份。直接编译本仓库 [SafeRootfsExtractor](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/SafeRootfsExtractor.kt#L27)、[ArchivePathPolicy](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/ArchivePathPolicy.kt#L20)、`RuntimeFiles`、`RuntimeFailure`、[RootfsIntegrity](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RootfsIntegrity.kt#L19)，从 `RuntimeModels.kt` 原样取压缩枚举和限制常量。按清单值做整包字节数、SHA-256、解压长度及 11 个关键链接校验，再按原始归档生成的清单独立核对每个目标路径、文件摘要、长度、执行位和链接文本。**不是完整启动器安装事务。** 没有调用正式清单的宿主 ABI 门禁，也没在 x86_64 上运行 ARM64 PRoot；正式 [RuntimeModels.kt](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeModels.kt#L235) 的架构校验未改动。
- **鸿蒙制盘核对。** 对原包解压流复算摘要，改用 GNU tar 编码长路径，解到新建的独立 ext4 盘。制盘结束后卸载、只读重挂、导出上述目录，与原始归档逐条比对，除两份配置权限外，选中项的文件摘要、长度、权限低九位和符号链接目标一致。`qemu-img compare` 验证格式转换前后逻辑块相同；再核验传入 HAP（鸿蒙应用包）和各次启动前的初始盘摘要。此处不是在每次启动时逐文件扫描，也不建议把这种离线核对加回产品冷启动。
- **鸿蒙运行。** API 26、x86_64 调试 HAP，应用进程内用 HiSH 发行包的 QEMU 10.2.0（全系统模拟器，软件翻译）运行 ARM64 Linux 6.12.60、2 个虚拟核、768 MiB。新增引导工具、脚本、普通账户、目录属主及测试文件；去除 `/usr` 下特权执行位。客体初始化只负责挂载和降权，业务使用 UID 1000、有效能力为零、禁止获得新特权。`/root` 是兼容旧路径的家目录，不代表业务有管理员权限。不开外部网卡，不挂宿主目录，不传用户凭据，不接 Android 设备桥，不加载 APK 移动鉴权预载。

## 2. 哪些功能相同，哪些有实测反例

| 项目 | 结果 | 不能外推的部分 |
|---|---|---|
| 网页服务 | 原配置 3 次、只声明官方基础和网页包 5 次，均用原 `/usr/local/bin/dsh web`，客体回环匿名 401 → 临时登录 303 → 带会话 200 且返回 HTML；请求停止后 DSH 均退出 0、无终止信号，虚拟机均正常关机 | 不是宿主浏览器到客体的通路，更不是 ArkWeb（鸿蒙网页组件）输入框可用；原配置能启动不代表设备插件可用 |
| 官方 Shell（命令解释器） | 官方两包组 5/5。在同一客体另起进程，从原依赖加载 Cordis（插件框架）、官方子进程和 Bash 提供方；`ctx.shell` 输出及退出码 0、7 正确，未超时 | 不是让模型发起完整工具调用，未验对话审批、取消、断线重连 |
| 终端和原生库 | 5/5。原 `node-pty` 启动 Bash，标准输入输出均为真实伪终端并回传标记；原 Koffi（原生函数调用库）实际调用 `getuid` 返回 1000 | 未覆盖所有原生插件、语音和工具链 |
| 沙箱 | 5/5 在原搜索路径上报告 `SANDBOX_UNAVAILABLE`，Landlock（内核文件访问控制）不可用。只给探测进程的搜索路径增加独立 bwrap 后，5/5 通过只读命令、拒绝只读写入、工作区内允许写、拒绝向上级写，核对实际文件 | 原始记录里的 `PROBE_FAILED` 是真实负例。bwrap 未接入完整网页会话，未证明所有隔离维度。受限模式不可用必须明确失败，不可改成无约束执行 |
| 文件与附件 | 官方两包组 5/5：新建、重复新建拒绝、按版本更新、通用附件共用对象、删除一个别名后另一份仍可读、合成图片写入及读回。第一次关机后用相同的两块盘再启动一次，校验文件、权限、同文件标识、附件与图片成功 | 这不是实际用户数据库迁移、断电恢复、共享目录或云文档验证 |

这里的“官方两包”仅指网页配置显式声明 `@deepseek-ai/dsh-base` 与 `@deepseek-ai/dsh-web-app`。原配置还声明移动设备插件与 `dshmarket`。实验保留了整棵 741 安装树，包括原包补丁和 Android 文件，**不等同于清除了 Android 代码或已证明所有插件的加载清单**。正式鸿蒙包应从构建时排除设备插件、`dsh-device`、Android 权限提示及桥接入口，而不是只隐藏按钮。面对模型只保留官方 DSH Shell。

### 硬链接必须分成三件事

1. **安装时的硬链接。** 741 的两个归档硬链接分别对应 Perl 和解压工具。Android 应用直接 `link` 返回 `EACCES`，项目[解包器](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/SafeRootfsExtractor.kt#L236)成功降级为复制：两对内容摘要及执行位相同、文件标识不同。客体制盘时两对均仍是同一文件。可接受的只读工具副本不代表可写文件可随意复制。
2. **依赖的符号链接。** [上一轮同一原生探针](鸿蒙独立运行时选型与ARM64客体验证.md#2-非-root-宿主实际应用目录里的文件语义)在 Android 私有目录可建符号链接，专属外置目录不行；鸿蒙应用私有目录实测符号、硬链接都拒绝。不能把 Android 目录解包器原样搬给鸿蒙，也不能把全部依赖复制成实体，避免同版本 Cordis 模块出现多个实例。虚拟盘内的链接由客体处理。
3. **运行时的新建与发布。** 这次客体同盘硬链接及符号链接成功，16 个候选竞争同一目标恰好 1 成功、15 个 `EEXIST`。跨盘硬链接和改名都返回 `EXDEV`，普通改名可覆盖先前赢家。正式数据区须让临时文件和最终目标处于同一文件系统；宿主导入导出走授权和校验。Android 继续保留[限定发布路径的预载](../../scripts/mobile-auth-preload.cjs#L114)、[禁止覆盖的发布辅助程序](../../scripts/mobile-session-publish.py#L94)与原发行补丁，不把一次 `link` 失败重新作为产品自检失败。不能由这次结果保证所有厂商、外置目录和 PRoot 内调用都相同。

## 3. 性能：主要时间花在哪里

下表是**本轮鸿蒙模拟器**，中位数（最小–最大），单位秒。每次使用核验过的全新系统盘和数据盘副本，首次测试后的单独重启读回不计入 8 次。HAP 用单调时钟在引擎调用前计时、轮询客体串口标记；不含应用启动、复制镜像、渲染和输入法。各列中位数独立计算。

| 同一份 741 初始盘 | 到普通用户 | 发起 DSH 到打印鉴权入口 | 引擎到已登录 HTML | 就绪时 DSH 子进程常驻内存中位数 |
|---|---:|---:|---:|---:|
| 原网页配置，3 次 | 2.43（2.22–3.88） | 44.88（31.84–45.92） | **50.71（37.28–53.79）** | 214.3 MiB |
| 官方两包配置，5 次 | 2.45（1.80–2.62） | 34.47（29.67–48.60） | **39.73（34.08–54.69）** | 209.0 MiB |

- 逐场计算，创建 DSH 到打印鉴权入口占全程 **85.4%–88.9%**。这个区间含 Node 初始化、依赖解析、插件和服务启动，尚不能把差值分给某个模块。下一轮应先量这一段，再考虑减包。子进程常驻内存不包含宿主和虚拟机总开销。
- 官方两包组首条固定命令的中位数为 307 毫秒，第二条 `exit 7` 为 37 毫秒；两条命令不同，不作为一般吞吐率。测试顺序是官方 1、重启读回、原配置 3 次、官方 4 次，期间重装了专用测试 HAP。**没有随机交错、样本少、分布重叠，不能宣称关插件节省 11 秒。** 与[前一轮 Alpine](鸿蒙Alpine同内容运行盘性能对照.md)相比，Node、依赖布局、补丁和工具组成也变了，不能据此宣布 Ubuntu 更快。
- **历史 Android 参照，不是本轮真机。** 复算 2026-12-17 至 18 日测试包记录 `ui-final-049.json`：预启动与后台保活开启，首次模块缓存学习单列（到输入 7.138 秒），其余 5 次命中已确认缓存，应用进程冷启到可输入中位数 **6.121 秒**（6.073–6.182），点击到可输入 5.120 秒，原生服务就绪 4.600 秒。三个起止点不同。历史记录显示使用 741，未重查当前手机。不能拿 39.73 秒除以 6.121 秒做速度比，也不能将单个老包成绩推广给独立 npm 版。

## 4. 为什么先不换 Android 引擎

PRoot 是使用宿主内核的路径与进程适配器；Ubuntu、Debian、Alpine 是 Linux 用户空间，QEMU 全系统模拟另带客体内核。**换发行版不等于换引擎。** Android 普通应用在没有 PRoot 时已重现硬链接拒绝；Debian 同样放在 PRoot 里没有理由自动改变这一点。PRoot 对频繁访问文件的开销值得量化，但整机模拟还要付出指令翻译、内存和设备管理成本，不能凭原理给出速度排名。

| 方案 | 可共用什么 | 当前判断 |
|---|---|---|
| Android 保持 PRoot，鸿蒙用独立 Linux，先共用 Ubuntu ARM64/glibc | 共享锁文件、Node、DSH、原生模块、工具、基础网页资产和核心内容摘要；安装形态分开 | **优先**。历史包已实测可复用核心。下一步不是推广旧版，而是用当前浅层依赖重做同样的对照 |
| 双端改 Debian slim，Android 仍用 PRoot | glibc 路线，可能共享大量二进制，但需重验系统库版本、工具路径、链接及插件 | 仅作同引擎对照。没有 Android 同机优胜证据，暂不触发老用户迁移 |
| 双端改 Alpine | 可共享源码和测试，不应直接重用 glibc 原生包 | [已有反例](鸿蒙Alpine与Debian及Ubuntu启动实测.md)：Koffi 选错模块导致 Shell 中止、终端需要重编、语音绑定未完整通过。先解决功能，不为压缩体积换库 |
| 双端都用完整虚拟机 | 可进一步统一客体内核、文件系统及引导 | 需要 Android 同机性能、后台、内存、耗电和升级验证。不作为默认方案。鸿蒙 ARM64 用户态 Linux 后端也仍待真机验证 |

**不是替换一行启动命令。** 对 `android/app/src/main/java/io/deepseekharness/mobile/runtime` 下 110 个 Kotlin 文件做文本筛查，跳过整行注释，31 个文件至少命中一组关键词：`currentRoot` 19 个、`runtimeParent` 12 个、固定访客路径 20 个、启动与隔离类名 11 个，分组有重叠。正则和行号在证据包 `coupling.json`。这是复查范围，不是预计修改文件数。关键依赖如下：

| 现有代码 | 替换成虚拟盘会影响什么 |
|---|---|
| [RuntimeCommand](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeCommand.kt#L208)、[RuntimeLaunchResolver](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeLaunchResolver.kt#L303)、[RuntimeSandboxRunner](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeSandboxRunner.kt#L15) | 当前用 PRoot 根目录、工作目录、绑定、宿主加载器、脚本、访客凭据文件及可选目录。虚拟盘需独立准备身份、隔离、网络和授权目录 |
| [RuntimeStore](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeStore.kt#L31)、[RuntimeModuleCache](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeModuleCache.kt#L20)、[MobileRuntimeController](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/MobileRuntimeController.kt#L233) | 宿主直接读目录、凭据、依赖指纹和会话。虚拟盘不能把客体路径直接当宿主文件；需受限的导入、快照与数据接口，不能新增任意宿主命令代理 |
| [RuntimeSupervisor](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeSupervisor.kt#L225) | 当前进程、PID（进程号）、回环鉴权、停止和残留清理由宿主观察。虚拟机存活不等于 DSH 存活，客体内回环也不是宿主回环 |
| [RuntimeInstaller](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeInstaller.kt#L690)、[RuntimePreservePolicy](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimePreservePolicy.kt#L10) | 现行暂存、目录改名、回填、旧版本保留与恢复日志依赖同一文件系统；跨盘不能沿用一次改名替换 |

**Android 系统自带虚拟化不能当作普通应用都有的加速选项。** 在 AOSP（安卓开源项目）固定提交 `175a51b3` 中，[权限定义](https://android.googlesource.com/platform/packages/modules/Virtualization/+/175a51b30123fa6b02b541f1969665708f7ec2c3/android/android.system.virtualmachine.res/AndroidManifest.xml#26)把管理虚拟机列为签名、预装或开发权限，自定义虚拟机列为签名或开发权限；[虚拟机管理服务](https://android.googlesource.com/platform/packages/modules/Virtualization/+/175a51b30123fa6b02b541f1969665708f7ec2c3/android/virtmgr/src/aidl.rs#1038)将原始客体、非默认系统等归入自定义并在[创建时检查](https://android.googlesource.com/platform/packages/modules/Virtualization/+/175a51b30123fa6b02b541f1969665708f7ec2c3/android/virtmgr/src/aidl.rs#674)。[系统终端](https://android.googlesource.com/platform/packages/modules/Virtualization/+/175a51b30123fa6b02b541f1969665708f7ec2c3/android/TerminalApp/AndroidManifest.xml)声明相应权限。模拟器上能枚举权限名并不说明普通 APK 获得授权。本轮没有请求特权、测试硬件加速或判定所有厂商设备都不可用。

## 5. 建议的共用边界与升级路径

### 先在构建时共用，不先改应用启动链

```text
一份固定的 Linux ARM64/glibc 核心内容清单和依赖锁
  ├─ Ubuntu 基础工具、Node、DSH、原生扩展、共同网页与官方 Shell
  ├─ Android 组装：既有目录归档 + Android 配置、旧网页兼容、预载和设备插件 → PRoot
  └─ 鸿蒙组装：独立系统盘 + 引导、普通用户、隔离工具、受控鉴权 → 独立 Linux
两端各自保存数据；迁移的是经过校验的逻辑内容，不共享可写盘。
```

1. 先让同一份核心只构建一次，生成路径、类型、摘要、执行位和链接目标清单；平台组装只能改明确列出的文件，构建结束比对其余项。构建侧可共用一份归档，交付侧允许两个产物，**不让用户下载两份**。鸿蒙优先由构建服务器制盘，避免把数万条链接解到宿主目录，端侧制盘的时间和空间尚未测量。
2. 不能只改 `profile` 文件。[打包脚本](../../scripts/build-embedded-runtime.py#L1175)还向 DSH 包清单写入组合包、生成设备命令、[预建依赖链接](../../scripts/build-embedded-runtime.py#L921)并放入移动预载；[依赖定义](../../scripts/runtime-profile/package.json#L9)也直接含设备插件。应先拆构建输入和平台配置，固定共享依赖的单一实体，保留旧布局兼容别名和[去重检查](../../scripts/check-runtime-dedupe.mjs)。旧包不原地改写。
3. 新索引分别标明核心摘要、发行版及系统库、CPU、Node ABI、DSH 与插件锁、平台适配版本、最低宿主与网页要求、数据读写版本。Android 旧清单继续按原含义读取。**不要只给鸿蒙盘换 `runtimeId` 就放进旧发布目录**：[手动可选列表](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeReleaseCatalog.kt#L38)和[自动推荐](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/RuntimeReleaseCatalog.kt#L144)筛选条件不同。实验产物使用独立索引和资源名，不能伪装成旧 `runtime-manifest.json` 配 `rootfs.bundle`。
4. 只有确实需要切换引擎时，再把运行控制、受授权的工作区读写和网页入口分开实现。一侧保留现有 PRoot 实现，另一侧管理客体、受限文件交换和专用服务连接。接口不接受任意宿主路径或命令；会话授权短时、仅绑定本应用，凭据不进命令行和日志。没有权限或隔离条件时明确拒绝。不要主动把客体服务暴露到局域网。

### 旧版和新数据都要能找回

- **不强迁。** 更新启动器不改已安装运行时、不重置默认 Harness，用户主动选择才迁移。保留原标签、清单、镜像与摘要，最新版之外至少三份可重新下载的旧版 Ubuntu；这是发布约束，本次未做线上可用性盘点。旧 `preserve-*` 暂存、`promotion.pending` 中断恢复和本地回退不能删。
- **同引擎升级**沿用现有停止、备份、提升、恢复和冲突报告。现行 `/root` 整体保留同时过滤过期运行产物，用户自建目录不能只按固定白名单挑几项。服务能启动不等于会话、文件和插件全部恢复成功，恢复必须单独验收。
- **跨引擎迁移是新增能力，不是现成能力。** 停止服务和终端，阻止双写；核对空间，在独立位置保存加密快照与变更基线。先在副本迁移会话、索引、附件引用、工作区相对路径、技能、插件启用清单和配置；绝对路径建立映射，单独处理授权目录、冲突、硬链接别名及越界链接。凭据按平台密钥体系重新授权或安全导入，禁止搬旧会话令牌、权限凭证、进程文件、缓存及失效链接。
- **验证后提交选择。** 在隔离副本核对文件摘要、索引到附件的引用、首个会话读写、鉴权、命令隔离和页面输入。安装或启动失败时继续旧环境。已有新写入后回退，先保存增量并检查旧版能否读取；不能无损反向转换就保留独立副本和导出入口，不允许用旧快照覆盖新会话。新旧引擎不得同时写同一数据集。
- **独立 npm 版仍独立管理。** [当前运行包脚本](../../android/app/src/main/assets/support/harness-packages.cjs#L444)用版本、架构与 Node ABI 比对，不足以证明 glibc 和 musl 可以混搭。新索引还应验证 libc、平台原生组件和插件依赖；不兼容就按清单重新获取，不直接搬 `node_modules`。保留下载摘要校验、旧版选择、[切换中断回退](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/MobileRuntimeController.kt#L117)和失败后有限复核，不给普通冷启动加全量扫描。

### WebView 兼容不属于 Linux 发行版

- **本轮实测**：从盘中回导的 741 网页提取 70 份 JS、样式和 HTML 文件。Android 测试 APK 在系统 WebView `124.0.6367.219` 中执行已核对摘要的原入口选择脚本，用模拟的文档对象截取加载目标。实际现代能力选择模块，屏蔽相关能力后选择经典脚本与样式。不是 Chromium 58、74 的实际内核，不是整页登录和输入验证。
- 以 Chromium 74 为基线，[扫描器](../../scripts/webview-compat-scan.mjs)对 65 个 JS 文件的严格检查退出 0，仅表示契约中要求补的 API 未发现漏项。用语法树复核未发现可选链、空值合并、逻辑赋值或经典入口动态导入；**两条分支中仍各有 `new WeakRef` 与 `new AggregateError` 调用**。这两种 API 不在可安全模拟清单内，不能据此断言旧机一定白屏或已经兼容。需在实际旧内核验证对应日志、异常路径和会话操作。
- 继续保留[经典分支和模块分支](../../scripts/downlevel-harness-frontend.mjs#L40)、[嵌套网页客户端转换](../../scripts/downlevel-runtime-web-clients.mjs#L16)、独立版 [WebView 94 门槛](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/HarnessVersions.kt#L274)、APK 每次启动事务的[预载与旧版兼容刷新](../../android/app/src/main/java/io/deepseekharness/mobile/runtime/MobileAuthPreload.kt#L65)。不能为共用核心让旧 Android 直接加载未经转换的新版网页。鸿蒙可复用同版网页业务，另验 ArkWeb 鉴权、同源、会话恢复、键盘、文件、主题和返回行为。

## 6. 下一步的决定条件

1. **先完成鸿蒙端的可用对话**：仍用这份已验证核心，把 bwrap 接入实际受限工具链，验证只读、工作区、拒绝越界和取消；打通宿主到客体的受控认证连接，测到输入、发起工具、后台恢复。再对照当前浅层包，逐段量依赖解析、插件初始化与服务就绪。ARM64 鸿蒙真机上优先试同架构用户态 Linux；[HiSH 对应源码](https://github.com/harmoninux/HiSH/blob/8aeaff84080787f6775e96befcf4a2b728896d25/feature/hish_main/src/main/cpp/napi_uml.cpp#L919)在非 ARM64 分支直接返回不可用，这次 x86_64 的结果不能替它定性。
2. **手机空闲、确认恢复测试后再做 Android 同机试验**：先保持 PRoot，比较当前完整发布包与相同版本的共享核心组装包；之后单独比较 Debian 与 Ubuntu，最后才比较同一用户空间下不同引擎。固定设备、启动器、Node/DSH、插件、数据副本、网络、预启动和电源状态；区分升级首次、进程冷启、服务重启、已运行打开。交错顺序，先每组至少 10 次，波动大再补样，记录原始值、中位数、范围和失败率；评估高分位须扩大样本。
3. **能否替换由业务结果决定**：先过数据往返、官方 Shell、插件、终端、附件、链接与权限边界，再看可输入时间、首命令、文件密集操作、宿主和客体总内存、耗电、前后台恢复及长时稳定性。收益不稳定或有功能退化，保留 Android 原方案。下载量和长期盘占用只在前两项相当时决胜。测试包或开源引擎能运行也不等于获得商店分发资格，发布前另核授权、签名、许可和平台限制。

## 7. 证据与复核

- 本地 `output/harmony-lab-20261221/shared/双端共用运行时实测证据.zip`，SHA-256 `a55ed9caa275264c1f8c4381f22db7381e40881135e9bc87b5885bf49a21401b`。共 74 项；解压后运行 `python verify.py`（Python 3.11 以上）离线核对 73 项摘要、两端记录、沙箱负例、重启前后磁盘身份和逐场统计。`results.csv` 中 `stock` 为原网页配置，`official` 为只声明官方两个组合包。包含测试程序及清单，不含安装包、用户数据、密钥、第三方镜像或完整开发环境。其余实验脚本依赖专用设备与空白盘，不可作为宿主安装脚本运行。
- 当次定向回归：网页兼容、移动契约、鉴权预载、独立 Harness、去重、自检、沙箱和应用更新共 156 项，154 通过、2 项 POSIX 环境相关跳过、0 失败。临时 APK 与 HAP 已卸载，本次自行启动的两台模拟器已关闭。未构建正式版、未做真机复测、未修改生产启动逻辑。
- 上游依据：[PRoot-Distro 的限制说明](https://github.com/termux/proot-distro#limitations)、[QEMU 系统模拟](https://www.qemu.org/docs/master/system/introduction.html)、[Android 虚拟化框架](https://source.android.com/docs/core/virtualization)、[HiSH 源码](https://github.com/harmoninux/HiSH/tree/8aeaff84080787f6775e96befcf4a2b728896d25)、[Bubblewrap](https://github.com/containers/bubblewrap)。上游资料解释机制，不能替代具体设备实测。
