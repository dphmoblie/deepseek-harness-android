package io.deepseekharness.mobile.shizuku

import io.deepseekharness.mobile.runtime.RuntimeFailure
import java.util.Locale

/**
 * 根载荷静态风险分级器（唯一规则真源）。
 *
 * 与早期「命中词表直接硬拦截」的演进差异：
 * 1. 危险动作按**命令位置**匹配（行首、`;`、`|`、`&&`、`||` 之后），并剥掉
 *    `/system/bin/`、`busybox`、`toybox` 这类前缀；`echo "run mount now"`、`echo reboot`、
 *    `ls /data 2>/dev/null` 等常规脚本不再误杀。
 * 2. 规则按破坏半径分成四档（[RiskTier]），全部路由到审批/警告而非一刀切拒绝：
 *    - [RiskTier.LOW]：低风险常规运维与诊断，直接放行；
 *    - [RiskTier.ELEVATED]：可逆运维与动态 Shell（`mount`/`dd` 普通文件/`insmod`/`setprop`/
 *      写 `/proc/sys` 与 `/dev` 设备节点/`$(...)`/`sh -c`/`eval`/`source`）。
 *      `Profile.MAXIMUM` 直接放行；`Profile.STRICT` 交由 dsh 官方审批（dsh 处于
 *      `danger-full-access` 时尊重 dsh 直接放行）；
 *    - [RiskTier.HIGH]：整机级高危（电源、关 SELinux、停系统服务、写核心分区、改系统属性存储、
 *      嵌套 `su -c`/`adb shell`）。需在 dsh 询问（若非 `never`）并经 Android 宿主 App 页确认；
 *    - [RiskTier.CRITICAL]：敏感底层访问与破坏性操作（刷机、`fastboot`、`/dev/block` 读写、
 *      `rm -rf /data` 等数据销毁、`/dev/mem`/`/proc/kcore`）。**不再硬拦截**，但**必须打开
 *      App 极危警告页**展示完整脚本并经用户强确认后才允许执行，访客侧不可自行绕过。
 * 3. 多条规则同时命中时永远按**最高风险档**定级（`CRITICAL > HIGH > ELEVATED > LOW`），
 *    防止用 `$(...)` 等中危写法掩盖刷机或删库命令。
 *
 * 【安全边界】静态文本分类无法识别二进制内部动作或复杂混淆；
 * 真正不可被访客伪造的边界由宿主侧 `RootApprovalCoordinator`（App 警告确认页）、
 * 命名空间隔离以及 KernelSU App Profile 共同承担。
 */
object RootCommandGuard {

    /** 静态审查档位（与既有配置协议兼容）。 */
    enum class Profile(val wireValue: String) {
        /** 严格档：中高风险运维走 dsh 官方审批（尊重 dsh 完全权限）；高危/极危走 App 确认与警告页。 */
        STRICT("strict"),

        /** 最大档：常规运维与动态脚本直通；整机级高危与极危仍走 App 确认与警告页。 */
        MAXIMUM("maximum"),
        ;

        companion object {
            fun fromWire(value: String?): Profile =
                entries.firstOrNull { it.wireValue == value } ?: STRICT
        }
    }

    /** 风险层级（由低到高）。 */
    enum class RiskTier(val wireValue: String) {
        LOW("low"),
        ELEVATED("elevated"),
        HIGH("high"),
        CRITICAL("critical"),
    }

    /** 宿主判定的放行/询问路径。 */
    enum class ApprovalRoute(val wireValue: String) {
        /** 无需额外确认，直接执行。 */
        ALLOW("allow"),

        /** 走 dsh 官方审批（若 dsh 会话为 `danger-full-access` 则尊重 dsh 直接放行）。 */
        DSH_APPROVAL("dsh_approval"),

        /** dsh 询问（若非 `never`）+ Android 宿主 App 页确认（不可被访客绕过）。 */
        HOST_CONFIRM("host_confirm"),

        /** 必须打开 App 极危警告页并强确认（不可被访客绕过）。 */
        APP_WARNING("app_warning"),
    }

    /** 仅描述脚本中能辨认的操作，不参与权限校验、审批路由或执行授权。 */
    enum class Impact(val wireValue: String) {
        REVIEW("review"),
        SENSITIVE_READ("sensitive_read"),
        DEVICE_WRITE("device_write"),
        DATA_LOSS("data_loss"),
    }

    /** 一次静态分类的完整结论。 */
    data class Assessment(
        val tier: RiskTier,
        val route: ApprovalRoute,
        /** 按严重度排序的命中规则名（给人看，不含脚本敏感参数之外的原文）。 */
        val actions: List<String>,
        /** 最高风险规则命中的短片段（最多 48 字符，供警告卡片定位）。 */
        val snippet: String,
        /** 是否需要放开 `setpriv` 能力裁剪（如挂载、内核模块、写 `/dev`/`/proc/sys`、电源等）。 */
        val needsUnconfinedCaps: Boolean,
        /** 是否需要跳过外层沙箱包装（仅当用户明确在 App 警告页确认了 HIGH / CRITICAL 时生效）。 */
        val bypassSandboxWrapper: Boolean,
        /** 命中的高危类别（去重且按严重度排序），供 Shizuku 权限检查使用。 */
        val categories: List<HighRiskCategory> = emptyList(),
        val impact: Impact = Impact.REVIEW,
    ) {
        val requiresHostConfirm: Boolean
            get() = route == ApprovalRoute.HOST_CONFIRM || route == ApprovalRoute.APP_WARNING

        /** 桥接错误只回传固定动作名。命中片段留给本机确认页，不带入模型回执。 */
        internal val triggerDescription: String
            get() = (if (impact == Impact.SENSITIVE_READ) "只读查询：" else "") + actions.joinToString("、")
    }

    /** 一条规则：`action` 为显示用动作名，`category` 对应 Shizuku 权限，`pattern` 作用于归一化文本。 */
    private data class Rule(
        val action: String,
        val category: HighRiskCategory,
        val pattern: Regex,
        val unconfinedCaps: Boolean = false,
        val impact: Impact = Impact.REVIEW,
    )

    /** 核心分区：这些路径改可写或删改等于突破只读保护。 */
    private const val CORE_PARTITIONS = "(system|vendor|product|system_ext|odm|apex|system_root)"

    /** 系统核心数据目录（保留 `/data/local/tmp` 与 `/data/adb/modules/` 供常规运维）。 */
    private const val CORE_DATA_SUBDIRS =
        "(?:system|misc|vendor|apex|property|app|dalvik-cache|ota[^/\\s]*|adb(?!\\s*/modules/))"

    /** 共享存储路径前缀（含全部常见别名）。 */
    private const val SHARED_STORAGE_PREFIX =
        "(?:sdcard|storage/emulated/0|storage/self/primary|data/media/0)"

    /** 应用私有数据路径前缀（含内部 data/user/user_de 与外部 Android/data、obb 全部别名）。 */
    private const val APP_PRIVATE_PREFIX =
        "(?:data/(?:data|user/\\d+|user_de/\\d+)|$SHARED_STORAGE_PREFIX/android/(?:data|obb))"

    /** 可选尾部重定向（避免 `cp /tmp/a /system/b 2>/dev/null` 绕过末尾目标锚定）。 */
    private const val TRAILING_REDIRS = """(?:\s+\d*(?:>>?|>&|<&|<)\s*[^\s;|&)]+)*\s*(?:$|[;|&)])"""

    /** 常见二进制路径前缀（含 SAR `/bin`、`/sbin`、`/system/vendor/bin`、`/apex/.../bin` 等）。 */
    private const val BIN_DIR =
        """(?:/(?:(?:system/)?(?:system_ext|vendor|product|odm)/(?:bin|xbin)|system/(?:bin|xbin)|apex/[a-z0-9._-]+/bin|bin|sbin|usr/(?:local/)?bin|data/adb/(?:ksu|magisk|ap)/bin)/)?"""

    /** 命令前缀：绝对路径及 busybox/toybox 包装。 */
    private const val COMMAND_PREFIX =
        """$BIN_DIR(?:(?:busybox|toybox)(?:\s+--)?\s+)?"""

    /** 行内环境变量赋值前缀（如 `A=1 reboot`、`PATH=/system/bin rm -rf /data`）。 */
    private const val ENV_ASSIGN = """[a-z_][a-z0-9_]*=[^\s;|&)]*\s+"""

    /** 命令前允许出现的重定向前缀（POSIX/mksh 合法语法，如 `</dev/null reboot`、`2>/dev/null rm -rf /data`）。 */
    private const val LEADING_REDIR = """\d*(?:>>?|<<?|<>|>&|<&)\s*[^\s;|&()]+\s+"""

    /** 常见 shell 关键字与命令包装器（支持绝对路径前缀、`env -u VAR`、带参 `nice`/`timeout`/`xargs` 等）。 */
    private const val WRAPPER_WORD =
        """(?:(?:then|else|do|if|elif|while|until|in)|${COMMAND_PREFIX}env(?:\s+(?:-(?:u|c)\s+[^\s;|&)]+|-[a-z0-9-]+(?:=[^\s;|&)]*)?|[a-z_][a-z0-9_]*=[^\s;|&)]*)){0,6}|${COMMAND_PREFIX}command(?:\s+(?:-p|--)){0,2}|${COMMAND_PREFIX}(?:time|nohup|setsid|builtin|xargs|watch|nice|ionice|chrt|taskset|stdbuf|timeout)(?:\s+(?:-(?:n|s|k|p|l|d|t)\s+[^\s;|&)]+|-[a-z0-9-]+(?:=[^\s;|&)]*)?|\d+[smhd]?)){0,5})\s+"""

    /** 一条命令的起点：行首、分隔符或 find `-exec`/`-ok` 之后，可带多层行内赋值、前置重定向与包装命令。 */
    private const val COMMAND_START =
        """(?:^|[;|&({!]\s*|-(?:exec|execdir|ok|okdir)\s+)(?:$ENV_ASSIGN|$LEADING_REDIR|$WRAPPER_WORD){0,6}"""

    /** 拼一个「命令位置 + 前缀 + 命令名」的正则片段。 */
    private fun command(name: String): String = COMMAND_START + COMMAND_PREFIX + name + """\b"""

    /** 原始脚本里的 ANSI-C 转义（`$'\x72\x65\x62\x6f\x6f\x74'`），必须在 `normalize()` 去引号前探测。 */
    private val ANSI_C_QUOTE = Regex("""\$'[^'\r\n]{1,64}'""")

    /**
     * Tier 3 · 敏感底层访问与破坏性操作。Root 执行须由用户在 App 极危警告页强确认。
     *
     * 全位置匹配可以命中参数或查询文本，规则名只报告匹配依据，不据此推断已写入。
     */
    private val CRITICAL_RULES: List<Rule> = listOf(
        Rule(
            "重启到刷机模式",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\breboot\b[^|;&]{0,40}\b(bootloader|recovery|edl|fastboot|sideload)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "匹配到刷写工具名称",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\b(fastboot|fastbootd|flash_erase|flash_image|blkdiscard)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "adb 侧载刷机",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex(command("adb") + """\s+sideload\b"""),
            unconfinedCaps = true,
            impact = Impact.DEVICE_WRITE,
        ),
        Rule(
            "匹配到第三方刷机工具名称",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\b(mtkclient|edl|odin|heimdall)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "匹配到分区擦除指令",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex("""\bwipe\s+(data|cache|system)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "匹配到 fastboot 擦除参数",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex("""\bfastboot\b[^|;&]{0,20}\s-w\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "匹配到分区或文件系统工具名称",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\b(parted|sfdisk|sgdisk|fdisk|mke2fs|mkfs(\.[a-z0-9]+)?|tune2fs|make_ext4fs)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "匹配到块设备工具名称",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\b(blockdev|mknod)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "输出操作涉及块设备路径",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            // `/dev//block`、`/dev/../dev/block` 这类多斜杠或绕路写法一并命中。
            Regex("""(>|of\s*=|tee\s+)[^|;&]*/(dev|by-name)/{1,}(block|disk|mmcblk|nvme|sd[a-z]|ufs)"""),
            unconfinedCaps = true,
        ),
        Rule(
            "卸载块设备遮蔽",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""\bumount\b[^|;&]*/dev/+block"""),
            unconfinedCaps = true,
        ),
        Rule(
            "访问块设备路径",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex(
                command("(?:cat|dd|cp|mv|install|base64|strings|xxd|hexdump|debugfs|e2fsck|fsck|resize2fs|lpmake)") +
                    """[^|;&]*(?:\s|=)/dev/(?:block|disk|mmcblk|nvme|sd[a-z]|ufs)\b""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "高风险操作使用不确定路径",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            // 变量（含无前导斜杠的 `rm -rf $p`、`> $p`）、命令替换、路径穿越、重斜杠，以及落在工作区/共享存储之外的通配符
            // 都可能解析到核心目录；明确停留在 `/data/local/tmp/`、`/data/adb/modules/` 或共享存储内的无穿越通配符分别放行或归入共享存储规则。
            Regex(
                command("(?:rm|unlink|rmdir|cp|mv|install|shred|truncate|dd|tee)") +
                    """[^|;&]*\s(?:[^\s|;&]*(?:\$|`)|/(?:[^\s|;&]*(?:/\.\.(?:/|$)|/\.(?:/|$)|/{2,})|(?!(?:data/local/tmp/|data/adb/modules/|sdcard/|storage/emulated/0/|storage/self/primary/|data/media/0/))[^\s|;&]*(?:[*?]|\[)))""" +
                    """|(?:>|>>)\s*[^\s|;&]*(?:\$|`)""",
            ),
            unconfinedCaps = true,
        ),
        // ---- 数据销毁：保护根文件系统、数据根与系统关键目录；/data/local/tmp 与模块目录仍可常规操作 ----
        Rule(
            "删除根文件系统",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(command("(?:rm|unlink|rmdir)") + """[^|;&]*\s/+(?:\s|$|[;|&)])"""),
            unconfinedCaps = true,
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除数据根",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(command("(?:rm|unlink|rmdir)") + """[^|;&]*\s/data/?\s*(?:$|[;|&)])"""),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除数据通配",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(command("(?:rm|unlink|rmdir)") + """[^|;&]*\s/data/\*"""),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除时使用不确定路径",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            // 变量、命令替换、通配符和路径穿越无法在静态分类时可靠解析，按极危处理，
            // 防止 `rm -rf $p`、`rm -rf /$name`、`rm -rf /d*` 或 `/data/../data` 绕过数据根规则。
            Regex(
                command("(?:rm|unlink|rmdir)") +
                    """[^|;&]*\s(?:\$|`|/(?:\$|`|[*?]|\[|data/(?:\.\.?(?:/|$)|/{2,})))""",
            ),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除系统数据",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(
                command("(?:rm|unlink|rmdir)") +
                    """[^|;&]*\s/data/$CORE_DATA_SUBDIRS(?:\s|/|$|[;|&)])""",
            ),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除内置存储根",
            HighRiskCategory.SHARED_STORAGE_DELETE,
            Regex(command("(?:rm|unlink|rmdir)") + """[^|;&]*\s/$SHARED_STORAGE_PREFIX/?\s*(?:$|[;|&)])"""),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "删除内置存储关键目录或通配",
            HighRiskCategory.SHARED_STORAGE_DELETE,
            Regex(
                command("(?:rm|unlink|rmdir|shred|truncate)") +
                    """[^|;&]*\s/$SHARED_STORAGE_PREFIX/(?:[^\s|;&]*(?:[*?]|\[)|(?:dcim|pictures|download|documents|movies|music)\b)""",
            ),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "批量删除",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            // 排除 `/data/local/tmp` 与 `/data/adb/modules` 常规工作目录，避免误杀合法清理；覆盖 `-delete`/`-exec`/`-execdir`/`-ok`/`-okdir`。
            Regex(
                command("find") +
                    """[^|;&]*\s/data(?!/local/tmp(?:/|\s|$|[;|&)])|/adb/modules(?:/|\s|$|[;|&)]))\b[^|;&]*\s-(?:delete\b|(?:exec|ok)(?:dir)?\s+(?:\S+/)?(?:rm|unlink|rmdir|shred|truncate)\b)""",
            ),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "批量删除",
            HighRiskCategory.SHARED_STORAGE_DELETE,
            Regex(
                command("find") +
                    """[^|;&]*\s/$SHARED_STORAGE_PREFIX\b[^|;&]*\s-(?:delete\b|(?:exec|ok)(?:dir)?\s+(?:\S+/)?(?:rm|unlink|rmdir|shred|truncate)\b)""",
            ),
            impact = Impact.DATA_LOSS,
        ),
        Rule(
            "输出或覆写操作涉及系统数据目录",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(
                command("(?:shred|truncate)") +
                    """[^|;&]*\s/data/$CORE_DATA_SUBDIRS\b""" +
                    """|(?:>|>>|tee\s+)[^|;&]*/data/$CORE_DATA_SUBDIRS(?:/|\s|$|[;|&)])""",
            ),
        ),
        Rule(
            "复制、移动或链接操作涉及系统数据目录",
            HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(
                command("(?:cp|mv|install|dd|ln)") +
                    """[^|;&]*(?:\s|=)/data/$CORE_DATA_SUBDIRS(?:\s|/|$|[;|&)])""",
            ),
        ),
        // ---- 物理内存 ----
        Rule(
            "涉及物理内存或内核映像路径",
            HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""(/dev/mem|/dev/kmem|/proc/kcore)\b"""),
            unconfinedCaps = true,
        ),
    )

    /**
     * Tier 2 · 整机级高危：电源、SELinux、系统核心分区写入、关键服务控制、嵌套特权外壳。
     * Root 执行须经 Android 宿主确认，并在 dsh 要求审批时先询问用户。
     */
    private val HIGH_RULES: List<Rule> = listOf(
        Rule(
            "把核心分区改回可写",
            HighRiskCategory.CORE_PARTITION_WRITE,
            Regex(
                """\bmount\b[^|;&]*\brw\b[^|;&]*/$CORE_PARTITIONS\b""" +
                    """|\bmount\b[^|;&]*/$CORE_PARTITIONS\b[^|;&]*\brw\b""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "写核心分区",
            HighRiskCategory.CORE_PARTITION_WRITE,
            Regex("""(?:>|>>)\s*[^|;&]*/(?:system|vendor|product|system_ext|odm|apex|system_root)(?:/|\s|$|[;|&)])"""),
            unconfinedCaps = true,
        ),
        Rule(
            "写核心分区",
            HighRiskCategory.CORE_PARTITION_WRITE,
            Regex(
                command("(?:tee|truncate|rm|unlink|rmdir|shred)") +
                    """[^|;&]*\s/$CORE_PARTITIONS(?:/|\s|$|[;|&)])""" +
                    """|""" + command("sed") +
                    """[^|;&]*\s-i\b[^|;&]*\s/$CORE_PARTITIONS(?:/|\s|$|[;|&)])""" +
                    """|""" + command("tar") +
                    """[^|;&]*\s-[a-z]*x[a-z]*[^|;&]*\s(?:-c|--directory(?:=|\s+))\s*/$CORE_PARTITIONS(?:/|\s|$|[;|&)])""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "写核心分区",
            HighRiskCategory.CORE_PARTITION_WRITE,
            Regex(
                command("(?:cp|mv|install|ln)") +
                    """[^|;&]*(?:\s(?:-t|--target-directory(?:=|\s+))\s*/$CORE_PARTITIONS(?:/[^\s;|&]*)?|\s/$CORE_PARTITIONS(?:/[^\s;|&]*)?$TRAILING_REDIRS)""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "关闭 SELinux 强制模式",
            HighRiskCategory.SELINUX_SECURITY_POLICY,
            Regex(
                """\bsetenforce\s+(0|permissive)\b|""" +
                    command("(?:setsebool|supolicy|magiskpolicy)") +
                    """|""" + command("ksud") + """[^|;&]*\bsepolicy\b""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "写 SELinux 开关文件",
            HighRiskCategory.SELINUX_SECURITY_POLICY,
            Regex("""(?:>|>>|tee\s+|of\s*=|\b(?:cp|mv|install)\b[^|;&]*\s)[^|;&]*/sys/fs/selinux/(?:enforce|load|booleans)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "用内核参数关 SELinux",
            HighRiskCategory.SELINUX_SECURITY_POLICY,
            Regex("""\b(androidboot\.)?selinux\s*=\s*permissive\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "修改电源/服务属性",
            HighRiskCategory.SYSTEM_PROPERTIES_WRITE,
            Regex("""\b(setprop|resetprop)\b[^|;&]*\b(sys\.powerctl|ctl\.)"""),
            unconfinedCaps = true,
        ),
        Rule(
            "直接写 Android 属性存储",
            HighRiskCategory.SYSTEM_PROPERTIES_WRITE,
            Regex(
                """(>|tee\s+|of\s*=|\b(?:cp|mv|install)\b[^|;&]*\s)[^|;&]*(/data/property/|/dev/__properties__/?)""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "重启或关机",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex(command("(?:reboot|poweroff|shutdown|halt)")),
            unconfinedCaps = true,
        ),
        Rule(
            "通过系统服务电源操作",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex(command("(?:svc|cmd)") + """\s+power\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "发送重启广播",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex(command("am") + """[^|;&]*\b(?:reboot|android\.intent\.action\.reboot)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "通过 adb 重启",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex(command("adb") + """[^|;&]*\b(?:reboot|poweroff|shutdown|(?:svc|cmd)\s+power)\b"""),
            unconfinedCaps = true,
        ),
        Rule(
            "杀死 init",
            HighRiskCategory.SYSTEM_SERVICE_PRIVILEGE,
            Regex(command("kill") + """[^|;&]*\s(?:-[\w-]+\s+)*1(?:\s|$|[;|&)])"""),
            unconfinedCaps = true,
        ),
        Rule(
            "写 sysrq 触发器",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex("""(?:>|>>|tee\s+)[^|;&]*/proc/sysrq-trigger"""),
            unconfinedCaps = true,
        ),
        Rule(
            "写电源状态",
            HighRiskCategory.DEVICE_POWER_CONTROL,
            Regex("""(?:>|>>|tee\s+)[^|;&]*/sys/power/"""),
            unconfinedCaps = true,
        ),
        Rule(
            "停止关键系统服务",
            HighRiskCategory.SYSTEM_SERVICE_PRIVILEGE,
            Regex(
                command("(?:stop|start)") +
                    """\s+(?:zygote|zygote_secondary|system_server|surfaceflinger|servicemanager)\b""" +
                    """|""" + command("(?:killall|pkill)") +
                    """[^|;&]*\b(?:init|zygote|zygote_secondary|system_server|surfaceflinger|servicemanager|vold|netd|lmkd)\b""",
            ),
            unconfinedCaps = true,
        ),
        Rule(
            "嵌套 su 执行",
            HighRiskCategory.SYSTEM_SERVICE_PRIVILEGE,
            Regex(command("su")),
            unconfinedCaps = true,
        ),
        Rule(
            "通过 adb 执行 Shell",
            HighRiskCategory.SYSTEM_SERVICE_PRIVILEGE,
            Regex(command("adb") + """[^|;&]*\s(?:shell|exec-out|exec-in)\b"""),
            unconfinedCaps = true,
        ),
    )

    /**
     * Tier 1 · 中高危可逆运维 & 动态 Shell 展开：
     * Root 最大档直接放行，严格档交由 dsh 官方审批（完全权限时尊重 dsh 放行）。
     *
     * `/dev/null`、`2>/dev/null`、`/dev/zero`、`/dev/std*` 等标准空设备/流重定向不视为危险写设备。
     */
    private val ELEVATED_RULES: List<Rule> = listOf(
        Rule(
            "动态 Shell 展开",
            HighRiskCategory.DYNAMIC_SHELL_EVAL,
            Regex(
                """(`|\$\(|\$\{?ifs\b)|""" +
                    COMMAND_START + """\$\{?[a-z_0-9@*#?!-]|""" +
                    COMMAND_START + """(?!\[\[?(?:\s|$))[^\s;|&()=]*(?:[*?]|\[[^\s;|&()\]]+\])[^\s;|&()=]*""",
                RegexOption.IGNORE_CASE,
            ),
        ),
        Rule(
            "二次 Shell 解释",
            HighRiskCategory.DYNAMIC_SHELL_EVAL,
            Regex(
                command("(?:eval|exec|source|alias|sh|bash|mksh|ash|dash|ksh|zsh)") +
                    """|(?:^|[;|&({!]\s*)\.\s+""" +
                    """|""" + command("awk") + """[^|;&]*\bsystem\s*\(""" +
                    """|""" + command("(?:python|python3|perl|ruby|node|lua|php)") + """[^|;&]*\s-(?:c|e|r)\b""",
            ),
        ),
        Rule(
            "挂载或卸载",
            HighRiskCategory.FILESYSTEM_MOUNT,
            Regex(command("(?:mount|umount)")),
            unconfinedCaps = true,
        ),
        Rule(
            "镜像、设备工具或输出参数",
            HighRiskCategory.RAW_DEVICE_IMAGE_TOOL,
            Regex(command("(?:dd|losetup|dmsetup)") + """|\bof\s*="""),
            unconfinedCaps = true,
        ),
        Rule(
            "写 /dev 下的设备节点",
            HighRiskCategory.DEV_NODE_WRITE,
            Regex("""(>|tee\s+)[^|;&]*/dev/(?!(?:null|zero|stdout|stderr|stdin|fd/\d+)(?:\s|$|[;|&)]))"""),
            unconfinedCaps = true,
        ),
        Rule(
            "改系统目录权限或属主",
            HighRiskCategory.SYSTEM_PERMISSIONS_OWNER,
            Regex(
                """\b(chmod|chown|chgrp|setfacl|chcon|restorecon)\b[^|;&]*/(?:system|vendor|product|system_ext|odm|apex|dev|proc|sys|data/(?:system|misc|vendor|apex|property|app|dalvik-cache|data|user/\d+|user_de/\d+|adb(?!\s*/modules/)))\b""",
            ),
        ),
        Rule(
            "加载或卸载内核模块",
            HighRiskCategory.KERNEL_MODULE_CONTROL,
            Regex(command("(?:insmod|rmmod|modprobe)")),
            unconfinedCaps = true,
        ),
        Rule(
            "写内核参数或 sysfs 关键子树",
            HighRiskCategory.KERNEL_SYSFS_PROC_WRITE,
            Regex("""(?:>|>>|tee\s+|of\s*=|\b(?:cp|mv|install)\b[^|;&]*\s)[^|;&]*/(proc/sys/|sys/(kernel|fs|module|class|devices|firmware)/)"""),
            unconfinedCaps = true,
        ),
        Rule(
            "修改 Android 系统属性或系统设置",
            HighRiskCategory.SYSTEM_PROPERTIES_WRITE,
            Regex(
                command("(?:setprop|resetprop)") +
                    """|""" + command("settings") + """\s+(?:put|delete|reset)\b""",
            ),
        ),
        Rule(
            "修改或删除应用私有数据",
            HighRiskCategory.APP_PRIVATE_DATA_MODIFY,
            Regex(
                command("(?:rm|unlink|rmdir|shred|truncate)") +
                    """[^|;&]*\s/$APP_PRIVATE_PREFIX(?:/|\s|$|[;|&)])""" +
                    """|(?:>|>>|tee\s+|of\s*=)[^|;&]*/$APP_PRIVATE_PREFIX/""" +
                    """|""" + command("(?:cp|mv|install|ln)") +
                    """[^|;&]*(?:\s(?:-t|--target-directory(?:=|\s+))\s*/$APP_PRIVATE_PREFIX(?:/[^\s;|&]*)?|\s/$APP_PRIVATE_PREFIX(?:/[^\s;|&]*)?$TRAILING_REDIRS)""" +
                    """|""" + command("sed") +
                    """[^|;&]*\s-i\b[^|;&]*/$APP_PRIVATE_PREFIX/""",
            ),
        ),
        Rule(
            "安装卸载、授权变更或禁用应用",
            HighRiskCategory.PACKAGE_INSTALL_REMOVE,
            Regex(
                command("(?:pm|cmd\\s+package)") +
                    """\s+(?:uninstall|install|clear|disable|disable-user|disable-until-used|enable|hide|unhide|suspend|unsuspend|grant|revoke)\b""" +
                    """|""" + command("(?:appops|cmd\\s+appops)") + """\s+(?:set|reset)\b""" +
                    """|""" + command("dpm") + """\s+(?:set-|remove-|clear-)""",
            ),
        ),
    )

    private const val BLOCK_PATH = """/dev/(?:block|disk|mmcblk|nvme|sd[a-z]|ufs)"""
    private const val MEMORY_PATH = """(?:/dev/k?mem|/proc/kcore)"""
    private val OUTPUT_TARGET = """(?:>>?\s*|""" + command("dd") + """[^|;&]*\sof\s*=\s*|""" +
        command("tee") + """\s+(?:-a\s+)?)"""

    // 只细化已命中的类别，绝不增加或删除权限项。输出目标必须紧跟操作符，不能跨过输入参数。
    private val WRITE_DETAILS = listOf(
        Rule(
            "写入物理块设备", HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""$OUTPUT_TARGET$BLOCK_PATH|""" + command("(?:cp|mv|install)") +
                """[^|;&]*\s$BLOCK_PATH[^\s;|&]*$TRAILING_REDIRS"""),
            impact = Impact.DEVICE_WRITE,
        ),
        Rule(
            "写入物理内存", HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex("""$OUTPUT_TARGET$MEMORY_PATH\b"""),
            impact = Impact.DEVICE_WRITE,
        ),
        Rule(
            "刷写、擦除或格式化分区", HighRiskCategory.BLOCK_FLASH_MEMORY_RAW,
            Regex(command("(?:fastboot|fastbootd)") + """(?:\s+-s\s+[^;|&\s]+)?\s+(?:flash|erase|format|-w)\b|""" +
                command("""(?:flash_erase|flash_image|blkdiscard|mke2fs|mkfs(?:\.[a-z0-9]+)?|make_ext4fs)""") +
                """[^;|&]*\s$BLOCK_PATH"""),
            impact = Impact.DEVICE_WRITE,
        ),
        Rule(
            "擦除或覆盖系统数据", HighRiskCategory.SYSTEM_DATA_DESTRUCTION,
            Regex(command("wipe") + """\s+(?:data|cache|system)\b|""" +
                """$OUTPUT_TARGET/data/$CORE_DATA_SUBDIRS\b|""" +
                command("(?:cp|mv|install|ln|shred|truncate)") +
                """[^|;&]*\s/data/$CORE_DATA_SUBDIRS(?:/[^\s;|&]*)?$TRAILING_REDIRS"""),
            impact = Impact.DATA_LOSS,
        ),
    )

    // 只对完整、参数受限的查询给出读取提示。不能从命令开头或没有发现写入推导出整段只读。
    private val READ_COMMANDS = listOf(
        "查询块设备属性" to Regex("""blockdev --get(?:ro|size|size64|sz|ss|pbsz|bsz|iomin|ioopt|alignoff) $BLOCK_PATH[\w./-]*"""),
        "查询分区表" to Regex("""(?:fdisk|sfdisk|parted) (?:-l|--list)(?: $BLOCK_PATH[\w./-]*)?"""),
        "查询 fastboot 设备信息" to Regex("""fastboot (?:devices(?: -l)?|getvar [\w.:-]+)"""),
        "查询挂载信息" to Regex("""mount(?: -[lv])?"""),
    )
    private val READ_SOURCE = Regex(
        """(?:cat|base64|strings|hexdump|xxd)(?: -(?:[bCeEnstuvx]+|[lns] ?\d+|-)){0,6} (\S+)""",
    )
    private val BLOCK_INPUT = Regex("""$BLOCK_PATH[\w./-]*""")
    private val MEMORY_INPUT = Regex(MEMORY_PATH)
    private val QUOTED_PATH = Regex("""(["'])(/[\w./-]+)\1""")
    private val DD_READ_OPTION = Regex("""(?:(?:bs|ibs|obs|count|skip)=\d+[kKmMgG]?|status=none|of=/dev/null)""")
    private val READ_FILTER = Regex("""(?:head|tail|wc|grep|cut|sha256sum|md5sum|hexdump|strings)(?: [\w./:+-]+){0,12}""")
    private val TOOL_PREFIX = Regex("""^$COMMAND_PREFIX""")
    private val NULL_REDIRECT = Regex("""(?:^| )[012]?>\s*/dev/null(?= |$)""")

    private fun readAction(script: String): String? {
        val text = script.trim()
        if (text.any { it in "\n\r;`$&()\\" }) return null
        val stages = text.split('|').map { stage ->
            stage.trim().replace(WHITESPACE, " ").replace(QUOTED_PATH, "$2")
                .replace(NULL_REDIRECT, "").trim().replaceFirst(TOOL_PREFIX, "")
        }
        if (stages.drop(1).any { !READ_FILTER.matches(it) }) return null
        val cmd = stages.first()
        READ_COMMANDS.firstOrNull { it.second.matches(cmd) }?.let { return it.first }
        val source = if (cmd.startsWith("dd ")) {
            val args = cmd.substring(3).split(' ')
            val input = args.singleOrNull { it.startsWith("if=") } ?: return null
            if (args.any { it != input && !DD_READ_OPTION.matches(it) }) return null
            input.removePrefix("if=")
        } else {
            READ_SOURCE.matchEntire(cmd)?.groupValues?.get(1) ?: return null
        }
        return when {
            BLOCK_INPUT.matches(source) -> "读取块设备"
            MEMORY_INPUT.matches(source) -> "读取物理内存或内核映像"
            else -> null
        }
    }

    /**
     * 对待执行的 Root 脚本做分级评估（唯一规则真源）。
     *
     * 多条规则同时命中时按最高风险档定级（`CRITICAL > HIGH > ELEVATED > LOW`）。
     */
    fun classify(script: String, profile: Profile = Profile.STRICT): Assessment {
        val normalized = canonicalizeInlineAbsolutePaths(normalize(script))
        val effective = expandCdRelativePaths(normalized)
        val criticalMatches = matchRules(effective, CRITICAL_RULES)
        val highMatches = matchRules(effective, HIGH_RULES)
        val elevatedMatches = matchRules(effective, ELEVATED_RULES).toMutableList()
        ANSI_C_QUOTE.find(script)?.let { hit ->
            elevatedMatches.add(
                Rule(
                    "动态 Shell 展开（ANSI-C 转义）",
                    HighRiskCategory.DYNAMIC_SHELL_EVAL,
                    ANSI_C_QUOTE,
                ) to hit.value,
            )
        }

        val (tier, primaryMatches) = when {
            criticalMatches.isNotEmpty() -> RiskTier.CRITICAL to criticalMatches
            highMatches.isNotEmpty() -> RiskTier.HIGH to highMatches
            elevatedMatches.isNotEmpty() -> RiskTier.ELEVATED to elevatedMatches
            else -> RiskTier.LOW to emptyList()
        }

        val route = when (tier) {
            RiskTier.LOW -> ApprovalRoute.ALLOW
            RiskTier.ELEVATED -> if (profile == Profile.MAXIMUM) ApprovalRoute.ALLOW else ApprovalRoute.DSH_APPROVAL
            RiskTier.HIGH -> ApprovalRoute.HOST_CONFIRM
            RiskTier.CRITICAL -> ApprovalRoute.APP_WARNING
        }

        val allOrdered = criticalMatches + highMatches + elevatedMatches
        val categories = allOrdered.map { it.first.category }.distinct()
        // 先检查全部命中，再裁剪展示列表。读写混合时优先展示写入/删除及其对应片段。
        val writes = if (tier == RiskTier.CRITICAL) {
            matchRules(effective, WRITE_DETAILS).filter { it.first.category in categories } +
                criticalMatches.filter { it.first.impact != Impact.REVIEW }
        } else emptyList()
        val read = if (writes.isEmpty() && categories.isNotEmpty()) readAction(script) else null
        val impact = writes.firstOrNull()?.first?.impact ?: if (read != null) Impact.SENSITIVE_READ else Impact.REVIEW
        val actions = if (read != null) listOf(read) else {
            (writes + allOrdered).map { it.first.action }.distinct().take(MAX_REPORTED_ACTIONS)
        }
        val snippet = (writes.firstOrNull() ?: primaryMatches.firstOrNull())?.second?.take(MAX_SNIPPET_CHARS).orEmpty()
        val needsUnconfinedCaps = tier == RiskTier.HIGH ||
            tier == RiskTier.CRITICAL ||
            allOrdered.any { it.first.unconfinedCaps }
        val bypassSandboxWrapper = tier == RiskTier.HIGH || tier == RiskTier.CRITICAL

        return Assessment(
            tier = tier,
            route = route,
            actions = actions,
            snippet = snippet,
            needsUnconfinedCaps = needsUnconfinedCaps,
            bypassSandboxWrapper = bypassSandboxWrapper,
            categories = categories,
            impact = impact,
        )
    }

    /**
     * 校验 Shizuku Shell 的高危类别授权。Root 通道由 [classify] 决定审批路径。
     */
    fun verifyShizukuPermitted(script: String, permissions: HighRiskPermissions): Assessment {
        val assessment = classify(script)
        val blocked = assessment.categories.filterNot(permissions::isAllowed)
        if (blocked.isNotEmpty()) {
            val reason = if (permissions.enabled) "未开启高危权限细分开关" else "AI 高危操作控制总开关已关闭"
            val settings = blocked.joinToString("、") { "「${it.title}」" }
            throw RuntimeFailure(
                "ROOT_SECURITY_VIOLATION",
                "Shizuku 命令被安全护栏拦截，未执行。本次操作：${assessment.triggerDescription}。$reason。对应设置项：$settings。",
            )
        }
        return assessment
    }

    /**
     * 校验未经过审批流程的直接执行脚本；任何需要审批/确认的档位一律 fail-closed 抛 [RuntimeFailure]。
     *
     * 已通过 dsh 审批或宿主确认页的请求走 [RootCommandRunner.runApproved]（持宿主签发的 [RootExecutionGrant]）。
     */
    fun verifySafe(script: String, profile: Profile = Profile.STRICT) {
        val assessment = classify(script, profile)
        if (assessment.route == ApprovalRoute.ALLOW) return
        throw RuntimeFailure(
            "ROOT_SECURITY_VIOLATION",
            "根命令被安全护栏拦截，需确认后才能执行。触发原因：${assessment.triggerDescription}。",
        )
    }

    /** 逐条列出在当前 [profile] 下需要确认/拦截的动作名，供诊断与测试断言使用（不抛异常）。 */
    fun violations(script: String, profile: Profile = Profile.STRICT): List<String> {
        val assessment = classify(script, profile)
        return if (assessment.route == ApprovalRoute.ALLOW) emptyList() else assessment.actions
    }

    private fun matchRules(normalized: String, rules: List<Rule>): List<Pair<Rule, String>> {
        val hits = ArrayList<Pair<Rule, String>>()
        for (rule in rules) {
            val match = rule.pattern.find(normalized) ?: continue
            hits.add(rule to match.value)
        }
        return hits
    }

    /**
     * 归一化：丢掉反斜杠（`\/dev` → `/dev`，`re\boot` → `reboot`）、去掉单双引号、折叠空白、转小写。
     * `$IFS`/`${IFS}` 这类变量替换无需特殊处理——它们不含 `|;&`，仍落在规则的任意字符段内。
     *
     * 换行在折叠空白前先变成 `;`：多行脚本里的下一条命令仍是一个**命令起点**。若按空白折叠，
     * `echo safe\nreboot` 会变成 `echo safe reboot`，命令位置规则就漏掉真正的 `reboot`。
     */
    fun normalize(script: String): String {
        val out = StringBuilder(script.length)
        for (char in script) {
            when (char) {
                '\\' -> Unit
                '\'', '"' -> Unit
                '\r' -> Unit
                '\n' -> out.append(';')
                else -> out.append(char)
            }
        }
        return out.toString().replace(WHITESPACE, " ").lowercase(Locale.ROOT)
    }

    /**
     * 规范化脚本里直接写出的绝对路径中的 `..`、`.` 与 `//`（如 `rm -rf /data/local/tmp/../../../system`、
     * `echo evil > /data/adb/modules/../service.d/a.sh`、`rm -rf //data`），不影响 `https://` 等 URI。
     */
    internal fun canonicalizeInlineAbsolutePaths(normalized: String): String {
        if (!normalized.contains("/.") && !normalized.contains("//")) return normalized
        return INLINE_ABSOLUTE_PATH.replace(normalized) { match ->
            val prefix = match.groupValues[1]
            val path = match.groupValues[2]
            if (path.contains("/.") || path.contains("//")) {
                prefix + canonicalizePosixPath(path)
            } else {
                match.value
            }
        }
    }

    /**
     * 轻量 `cd` / `pushd` 相对路径追踪展开：防止 `cd /data && rm -rf system`、
     * `cd /sys/fs/selinux && echo 0 > enforce`、`cd /dev/block && cat sda` 等切换工作目录后
     * 用相对路径绕过全部绝对路径规则。
     *
     * 仅追踪受保护路径语义（读写/删除/权限/块设备读取），保留原文并追加展开后的虚拟语句，
     * 不会破坏 `cd /data && ls -la` 或 `cd /data/local/tmp && rm -rf build` 等合法命令。
     */
    internal fun expandCdRelativePaths(normalized: String): String {
        if (!CD_HINT.containsMatchIn(normalized)) return normalized
        val clauses = CLAUSE_SPLIT.split(normalized)
        var cwd: String? = null
        val expanded = mutableListOf<String>()
        for (rawClause in clauses) {
            val clause = rawClause.trim()
            if (clause.isEmpty()) continue
            val tokens = clause.split(' ').filter { it.isNotEmpty() }
            if (tokens.isEmpty()) continue
            val cmdIndex = findBaseCommandIndex(tokens)
            val baseCmd = if (cmdIndex in tokens.indices) stripCommandName(tokens[cmdIndex]) else ""
            if (baseCmd == "cd" || baseCmd == "pushd") {
                val target = tokens.drop(cmdIndex + 1).firstOrNull { !it.startsWith("-") }
                cwd = when {
                    target == null -> null
                    target.startsWith("/") -> canonicalizePosixPath(target)
                    cwd != null -> canonicalizePosixPath("${cwd.trimEnd('/')}/$target")
                    else -> null
                }
                continue
            }
            val currentDir = cwd ?: continue
            val rewritten = rewriteClauseWithCwd(tokens, cmdIndex, baseCmd, currentDir)
            if (rewritten != null) expanded += rewritten
        }
        return if (expanded.isEmpty()) normalized else normalized + "; " + expanded.joinToString("; ")
    }

    private fun findBaseCommandIndex(tokens: List<String>): Int {
        var i = 0
        while (i < tokens.size) {
            val tok = tokens[i]
            if (ENV_ASSIGN_TOKEN.matches(tok)) {
                i++
                continue
            }
            if (LEADING_REDIR_TOKEN.matches(tok)) {
                i += if (REDIR_ONLY_TOKEN.matches(tok)) 2 else 1
                continue
            }
            val name = stripCommandName(tok)
            if (name in CD_SKIP_WRAPPERS) {
                i++
                while (i < tokens.size && tokens[i].startsWith("-")) i++
                continue
            }
            if (name == "busybox" || name == "toybox") {
                i++
                if (i < tokens.size && tokens[i] == "--") i++
                continue
            }
            return i
        }
        return tokens.size
    }

    private fun stripCommandName(token: String): String =
        token.trimStart('(', '{', '!').substringAfterLast('/')

    private fun resolveRelativeArg(cwd: String, arg: String): String {
        if (arg.isEmpty() || arg.startsWith("/")) return arg
        if (arg == ".") return cwd
        val joined = "${cwd.trimEnd('/')}/$arg"
        return if (arg.contains('$') || arg.contains('`') || arg.contains('*') || arg.contains('?') || arg.contains('[')) {
            joined
        } else {
            canonicalizePosixPath(joined)
        }
    }

    private fun canonicalizePosixPath(path: String): String {
        if (path.contains('$') || path.contains('`') || path.contains('*') || path.contains('?') || path.contains('[')) {
            return path
        }
        val stack = ArrayDeque<String>()
        for (part in path.split('/')) {
            when {
                part.isEmpty() || part == "." -> Unit
                part == ".." -> if (stack.isNotEmpty()) stack.removeLast()
                else -> stack.addLast(part)
            }
        }
        return if (stack.isEmpty()) "/" else "/" + stack.joinToString("/")
    }

    private fun rewriteClauseWithCwd(
        tokens: List<String>,
        cmdIndex: Int,
        baseCmd: String,
        cwd: String,
    ): String? {
        val out = tokens.toMutableList()
        var changed = false

        // 1. 任何命令（含 echo/printf）上的输出重定向相对目标均须按当前目录解析（如 `cd /sys/fs/selinux && echo 0 > enforce`）。
        var i = 0
        while (i < out.size) {
            val tok = out[i]
            val inlineMatch = INLINE_OUT_REDIR.matchEntire(tok)
            if (inlineMatch != null) {
                val op = inlineMatch.groupValues[1]
                val target = inlineMatch.groupValues[2]
                if (!target.startsWith("/") && !target.startsWith("&")) {
                    out[i] = op + resolveRelativeArg(cwd, target)
                    changed = true
                }
            } else if (OUT_REDIR_OP.matches(tok) && i + 1 < out.size) {
                val target = out[i + 1]
                if (!target.startsWith("/") && !target.startsWith("&")) {
                    out[i + 1] = resolveRelativeArg(cwd, target)
                    changed = true
                }
                i++
            }
            i++
        }

        // 2. 路径敏感命令的相对路径操作数按当前目录解析。
        if (baseCmd in CD_PATH_COMMANDS && cmdIndex < out.size) {
            val isSedInPlace = baseCmd == "sed" && out.drop(cmdIndex + 1).any { it == "-i" || it.startsWith("-i") }
            val isTarExtract = baseCmd == "tar" && out.drop(cmdIndex + 1).any { it.startsWith("-") && 'x' in it }
            var sedHasScriptFlag = false
            var nonFlagSeen = 0
            var j = cmdIndex + 1
            while (j < out.size) {
                val tok = out[j]
                if (OUT_REDIR_OP.matches(tok)) {
                    j += 2
                    continue
                }
                if (INLINE_OUT_REDIR.matches(tok)) {
                    j++
                    continue
                }
                if (baseCmd == "find" && tok.startsWith("-")) break
                if (baseCmd == "dd") {
                    if (tok.startsWith("if=") && !tok.startsWith("if=/")) {
                        out[j] = "if=" + resolveRelativeArg(cwd, tok.removePrefix("if="))
                        changed = true
                    } else if (tok.startsWith("of=") && !tok.startsWith("of=/")) {
                        out[j] = "of=" + resolveRelativeArg(cwd, tok.removePrefix("of="))
                        changed = true
                    }
                    j++
                    continue
                }
                if (baseCmd == "tar") {
                    if (isTarExtract && (tok == "-c" || tok == "--directory") && j + 1 < out.size) {
                        val dir = out[j + 1]
                        if (!dir.startsWith("/")) {
                            out[j + 1] = resolveRelativeArg(cwd, dir)
                            changed = true
                        }
                        j += 2
                        continue
                    }
                    j++
                    continue
                }
                if (tok.startsWith("-")) {
                    if (baseCmd == "sed" && (tok == "-e" || tok == "-f")) {
                        sedHasScriptFlag = true
                        j += 2
                    } else {
                        j++
                    }
                    continue
                }
                if (baseCmd == "sed") {
                    if (!isSedInPlace) break
                    nonFlagSeen++
                    if (!sedHasScriptFlag && nonFlagSeen == 1) {
                        j++
                        continue
                    }
                }
                if (baseCmd in CD_SKIP_FIRST_OPERAND_COMMANDS) {
                    nonFlagSeen++
                    if (nonFlagSeen == 1) {
                        j++
                        continue
                    }
                }
                if (!tok.startsWith("/") && tok != "{}" && tok != "+") {
                    out[j] = resolveRelativeArg(cwd, tok)
                    changed = true
                }
                j++
            }
        }
        return if (changed) out.joinToString(" ") else null
    }

    private const val MAX_SNIPPET_CHARS = 48
    private const val MAX_REPORTED_ACTIONS = 6
    private val WHITESPACE = Regex("""\s+""")
    private val INLINE_ABSOLUTE_PATH = Regex("""(^|[\s=><;|&(])(/[^\s;|&)'"]+)""")
    private val CD_HINT = Regex("""(?:^|[;|&({!]\s*)(?:cd|pushd)\b""")
    private val CLAUSE_SPLIT = Regex("""(?:&&|\|\||[;|])""")
    private val ENV_ASSIGN_TOKEN = Regex("""^[a-z_][a-z0-9_]*=.*$""")
    private val LEADING_REDIR_TOKEN = Regex("""^\d*(?:>>?|<<?|<>|>&|<&).*$""")
    private val REDIR_ONLY_TOKEN = Regex("""^\d*(?:>>?|<<?|<>|>&|<&)$""")
    private val OUT_REDIR_OP = Regex("""^\d*>>?$""")
    private val INLINE_OUT_REDIR = Regex("""^(\d*>>?)([^\s;|&)]+)$""")
    private val CD_SKIP_WRAPPERS = setOf(
        "then", "else", "do", "if", "elif", "while", "until", "in",
        "time", "nohup", "setsid", "command", "builtin", "env",
    )
    private val CD_SKIP_FIRST_OPERAND_COMMANDS = setOf("chmod", "chown", "chgrp", "chcon")
    private val CD_PATH_COMMANDS = setOf(
        "rm", "unlink", "rmdir", "shred", "truncate", "cp", "mv", "install", "ln", "tee",
        "sed", "find", "chmod", "chown", "chgrp", "setfacl", "chcon", "restorecon",
        "cat", "dd", "base64", "strings", "xxd", "hexdump", "debugfs", "e2fsck", "fsck", "resize2fs", "tar",
    )
}
