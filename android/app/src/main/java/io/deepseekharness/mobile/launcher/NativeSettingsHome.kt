@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import android.os.Build
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.BuildConfig
import io.deepseekharness.mobile.runtime.RuntimePhase
import io.deepseekharness.mobile.runtime.renderer.RenderTarget

private enum class SettingsGroup(val label: String) {
    GENERAL("基础设置"),
    RUNTIME("运行与数据"),
    DEVICE("设备与安全"),
    DIAGNOSTICS("诊断与关于"),
}

private data class SettingsDirectoryEntry(
    val id: String,
    val page: Page,
    val group: SettingsGroup,
    val title: String,
    val hint: String,
    val icon: ImageVector,
    val keywords: String,
    val subEntry: Boolean = false,
    val breadcrumb: String? = null,
)

/** 与远程仓库 src/settingsDirectory.tsx 逐项对齐的设置目录树。 */
private val SETTINGS_DIRECTORY = listOf(
    // —— 基础设置
    SettingsDirectoryEntry("models", Page.MODELS, SettingsGroup.GENERAL, "模型与密钥", "账号登录、供应商与 API Key", DshIcons.Key, "模型 密钥 key api apikey provider token deepseek openai anthropic"),
    SettingsDirectoryEntry("appearance", Page.APPEARANCE, SettingsGroup.GENERAL, "外观与显示", "语言、主题配色、背景与对话页同步", DshIcons.Palette, "语言 中文 英文 日语 韩语 主题 外观 字号 深色 浅色 背景 壁纸 透明 卡片 同步"),
    SettingsDirectoryEntry("appearance-display", Page.APPEARANCE_DISPLAY, SettingsGroup.GENERAL, "显示与配色", "字号、屏幕常亮、方向与主题配色", DshIcons.Sliders, "字号 屏幕常亮 方向 横屏 竖屏 深色 浅色 强调色", subEntry = true, breadcrumb = "外观与显示"),
    SettingsDirectoryEntry("appearance-background", Page.APPEARANCE_BACKGROUND, SettingsGroup.GENERAL, "背景与卡片", "背景图片或视频、卡片透明度与取色", DshIcons.ImageIcon, "背景 壁纸 视频 图片 模糊 卡片 透明度 边框", subEntry = true, breadcrumb = "外观与显示"),
    SettingsDirectoryEntry("appearance-dsh", Page.APPEARANCE_DSH, SettingsGroup.GENERAL, "对话页外观同步", "将主题、透明度与背景同步到 Harness", DshIcons.Refresh, "dsh 对话页 同步主题 同步背景 侧边栏", subEntry = true, breadcrumb = "外观与显示"),
    SettingsDirectoryEntry("language", Page.LANGUAGE, SettingsGroup.GENERAL, "界面语言", "切换应用与运行时显示语言", DshIcons.Language, "语言 中文 英文 日语 韩语 language english", subEntry = true, breadcrumb = "外观与显示"),

    // —— 运行与数据
    SettingsDirectoryEntry("runtime", Page.RUNTIME, SettingsGroup.RUNTIME, "运行与网络", "后台保活、预启动、悬浮球与网络", DshIcons.Power, "后台 保活 预启动 悬浮球 通知 助理 网络 浏览器 keepalive prewarm"),
    SettingsDirectoryEntry("runtime-keepalive", Page.RUNTIME_KEEPALIVE, SettingsGroup.RUNTIME, "后台保活与悬浮球", "后台保活、预启动、悬浮球与通知状态", DshIcons.Bell, "后台 保活 预启动 悬浮球 悬浮窗 通知", subEntry = true, breadcrumb = "运行与网络"),
    SettingsDirectoryEntry("runtime-assistant", Page.RUNTIME_ASSISTANT, SettingsGroup.RUNTIME, "系统智能助理", "设置默认助理，用系统手势唤醒对话", DshIcons.Bot, "默认应用 数字助理 系统助手 唤醒", subEntry = true, breadcrumb = "运行与网络"),
    SettingsDirectoryEntry("runtime-network", Page.RUNTIME_NETWORK, SettingsGroup.RUNTIME, "网络与浏览方式", "对话页联网范围与系统浏览器", DshIcons.Wifi, "网络 联网 http https 浏览器 chrome webview", subEntry = true, breadcrumb = "运行与网络"),
    SettingsDirectoryEntry("pairing", Page.PAIRING, SettingsGroup.RUNTIME, "设备协同", "连接手机和电脑，按步骤协同完成任务", DshIcons.LinkDevice, "协同 互联 手机 电脑 配对 扫码"),
    SettingsDirectoryEntry("versions", Page.VERSIONS, SettingsGroup.RUNTIME, "版本管理", "Ubuntu 运行时、版本切换、备份与应用更新", DshIcons.RotateCcw, "版本 ubuntu runtime harness 切换 备份 更新 残留 清理"),
    SettingsDirectoryEntry("environment", Page.ENVIRONMENT, SettingsGroup.RUNTIME, "Ubuntu 运行时", "安装、更新、修复与重置运行环境", DshIcons.HardDrive, "ubuntu 运行时 环境 安装 修复 重置", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("versions-runtime", Page.VERSIONS_RUNTIME, SettingsGroup.RUNTIME, "运行时版本", "切换上一版或恢复内置环境", DshIcons.HardDrive, "切换 回退 锁定 运行时版本", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("versions-harness", Page.VERSIONS_HARNESS, SettingsGroup.RUNTIME, "Harness 上游版本", "安装官方 dsh，管理默认版本", DshIcons.Blocks, "harness dsh 独立版本", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("backups", Page.BACKUPS, SettingsGroup.RUNTIME, "数据备份", "创建、恢复与管理本机备份", DshIcons.Archive, "备份 快照 恢复 snapshot backup", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("updates", Page.UPDATES, SettingsGroup.RUNTIME, "应用更新", "检查更新与设置更新频道", DshIcons.Smartphone, "应用更新 apk 升级 频道", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("preserve", Page.PRESERVE, SettingsGroup.RUNTIME, "数据保留", "查看并取回更新保留的数据", DshIcons.Shield, "数据保留 暂存 取回", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("cleanup", Page.CLEANUP, SettingsGroup.RUNTIME, "运行时占用与残留", "统计占用并清理可回收残留", DshIcons.Database, "清理 缓存 残留 插件数据 重置 reset", subEntry = true, breadcrumb = "版本管理"),
    SettingsDirectoryEntry("files", Page.FILES, SettingsGroup.RUNTIME, "文件管理", "工作区、投递区与共享目录", DshIcons.Folder, "文件 文件夹 目录 工作区 投递区 共享目录 上传"),
    SettingsDirectoryEntry("storage", Page.STORAGE, SettingsGroup.RUNTIME, "共享目录", "挂载手机目录供运行环境读写", DshIcons.Folder, "共享目录 挂载 存储", subEntry = true, breadcrumb = "文件管理"),

    // —— 设备与安全
    SettingsDirectoryEntry("device-control", Page.DEVICE_CONTROL, SettingsGroup.DEVICE, "设备控制", "Shizuku、设备 Shell 与 Root 通道", DshIcons.Smartphone, "shizuku 设备shell 终端 root 内核su 护栏 电源 重启 关机"),
    SettingsDirectoryEntry("device-shizuku", Page.DEVICE_SHIZUKU, SettingsGroup.DEVICE, "Shizuku 与设备 Shell", "Shizuku 授权连接与设备终端", DshIcons.Terminal, "shizuku 授权 终端 shell", subEntry = true, breadcrumb = "设备控制"),
    SettingsDirectoryEntry("device-root", Page.POLICY, SettingsGroup.DEVICE, "Root 通道与电源", "KernelSU 权限模式、安全护栏与重启/关机", DshIcons.Key, "root kernelsu su 护栏 重启 关机 电源", subEntry = true, breadcrumb = "设备控制"),
    SettingsDirectoryEntry("terminal", Page.TERMINAL, SettingsGroup.DEVICE, "终端", "打开 Ubuntu 终端或设备 Shell", DshIcons.Terminal, "终端 terminal shell 命令行", subEntry = true, breadcrumb = "设备控制"),
    SettingsDirectoryEntry("security", Page.SECURITY, SettingsGroup.DEVICE, "安全与权限", "系统权限引导与 AI 高危操作控制", DshIcons.Shield, "安全 权限 授权 通知 存储 悬浮窗 高危 拦截"),
    SettingsDirectoryEntry("permissions", Page.PERMISSIONS, SettingsGroup.DEVICE, "权限说明与授权", "查看系统权限用途并集中申请", DshIcons.Shield, "权限 授权 通知 存储 悬浮窗 无障碍", subEntry = true, breadcrumb = "安全与权限"),
    SettingsDirectoryEntry("policy", Page.POLICY, SettingsGroup.DEVICE, "AI 高危操作控制", "Shizuku 命令与设备能力的权限", DshIcons.ShieldAlert, "高危 拦截 权限 root", subEntry = true, breadcrumb = "安全与权限"),
    SettingsDirectoryEntry("automation", Page.AUTOMATION, SettingsGroup.DEVICE, "自动化", "无障碍服务、副屏与自动化规则", DshIcons.Bot, "无障碍 自动化 白名单 副屏 虚拟屏幕 规则 maa"),
    SettingsDirectoryEntry("targets", Page.TARGETS, SettingsGroup.DEVICE, "无障碍与白名单", "服务状态、允许的应用名单与验证密码", DshIcons.Shield, "无障碍 白名单 密码", subEntry = true, breadcrumb = "自动化"),
    SettingsDirectoryEntry("virtual", Page.VIRTUAL, SettingsGroup.DEVICE, "目标应用副屏", "启停控制、分辨率、帧率与悬浮窗", DshIcons.Monitor, "副屏 虚拟屏幕 分辨率 悬浮窗", subEntry = true, breadcrumb = "自动化"),
    SettingsDirectoryEntry("workflows", Page.WORKFLOWS, SettingsGroup.DEVICE, "运行控制与规则", "总开关、当前任务、运行记录与规则配置", DshIcons.Sliders, "自动化 规则 工作流 maa", subEntry = true, breadcrumb = "自动化"),

    // —— 诊断与关于
    SettingsDirectoryEntry("diagnostics-hub", Page.DIAGNOSTICS_HUB, SettingsGroup.DIAGNOSTICS, "诊断与自检", "日志记录、环境自检与设备能力", DshIcons.Document, "诊断 日志 导出 分享 排查 自检 反馈"),
    SettingsDirectoryEntry("diagnostics", Page.DIAGNOSTICS, SettingsGroup.DIAGNOSTICS, "日志记录与导出", "诊断记录开关、保留天数、查看与分享", DshIcons.Document, "诊断 日志 导出 清空 保留天数", subEntry = true, breadcrumb = "诊断与自检"),
    SettingsDirectoryEntry("diagnostics-capability", Page.DIAGNOSTICS_CAPABILITY, SettingsGroup.DIAGNOSTICS, "环境自检与设备能力", "运行时自检、修复与设备能力检测", DshIcons.Bug, "自检 体检 设备能力", subEntry = true, breadcrumb = "诊断与自检"),
    SettingsDirectoryEntry("about", Page.ABOUT, SettingsGroup.DIAGNOSTICS, "关于与反馈", "问题反馈、交流群与免责说明", DshIcons.Chat, "关于 反馈 版本 开源 mit 免责 条款"),
    SettingsDirectoryEntry("terms", Page.TERMS, SettingsGroup.DIAGNOSTICS, "免责条款", "查看软件使用声明、风险提示与开源许可", DshIcons.Document, "免责 条款 协议", subEntry = true, breadcrumb = "关于与反馈"),
)

private fun phaseLabel(phase: RuntimePhase?): String = when (phase) {
    RuntimePhase.RUNNING -> "运行中"
    RuntimePhase.READY -> "已就绪"
    RuntimePhase.DOWNLOADING -> "下载中"
    RuntimePhase.VERIFYING -> "校验中"
    RuntimePhase.EXTRACTING -> "解压中"
    RuntimePhase.PREPARING -> "准备中"
    RuntimePhase.STOPPING -> "停止中"
    RuntimePhase.ERROR -> "异常"
    else -> "未安装"
}

/** 设置首页（1:1 还原远程仓库 SettingsHomeScreen.tsx）。 */
@Composable
internal fun NativeSettingsHome(
    state: LauncherState,
    vm: LauncherViewModel,
    noviceBannerHidden: Boolean,
    onDismissNoviceBanner: () -> Unit,
    onOpenNoviceHelp: (NoviceHelpTab) -> Unit,
    tr: (String) -> String,
    navigate: (Page) -> Unit,
    progressBanner: @Composable () -> Unit = {},
) {
    val palette = LocalDshPalette.current
    var query by remember { mutableStateOf("") }
    var appliedQuery by remember { mutableStateOf("") }
    var selectedGroup by remember { mutableStateOf<SettingsGroup?>(null) }
    var filterOpen by remember { mutableStateOf(false) }

    val availableEntries = remember {
        SETTINGS_DIRECTORY.filter { it.page != Page.VIRTUAL || Build.VERSION.SDK_INT >= 29 }
    }
    val searching = appliedQuery.trim().isNotEmpty()
    val tokens = remember(appliedQuery) { appliedQuery.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() } }

    val grouped = remember(availableEntries, selectedGroup, searching, tokens) {
        SettingsGroup.entries
            .filter { selectedGroup == null || it == selectedGroup }
            .map { group ->
                group to availableEntries.filter { entry ->
                    if (entry.group != group) return@filter false
                    if (!searching && entry.subEntry) return@filter false
                    if (tokens.isEmpty()) return@filter true
                    val hay = buildString {
                        append(entry.title).append(' ').append(tr(entry.title)).append(' ')
                        append(entry.hint).append(' ').append(tr(entry.hint)).append(' ')
                        entry.breadcrumb?.let { append(it).append(' ').append(tr(it)).append(' ') }
                        append(group.label).append(' ').append(tr(group.label)).append(' ')
                        append(entry.keywords)
                    }.lowercase()
                    tokens.all { hay.contains(it) }
                }
            }
            .filter { it.second.isNotEmpty() }
    }
    val matchedCount = grouped.sumOf { it.second.size }
    val showBanner = !noviceBannerHidden && !state.running

    // 页头：左「应用设置 / 设置」，右胶囊主钮「打开 Harness」
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            DshEyebrow(tr("应用设置"))
            Text(
                tr("设置"),
                modifier = Modifier.semantics { heading() },
                color = palette.ink,
                fontSize = 27.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.6).sp,
            )
        }
        DshPrimaryButton(
            text = tr("打开 Harness"),
            icon = DshIcons.Bot,
            enabled = state.installed && !state.busy,
            onClick = { vm.launch(RenderTarget.EMBEDDED) },
            compact = true,
            fullWidth = false,
            glow = false,
        )
    }

    progressBanner()

    // 统一药丸搜索框 + 圆形筛选钮 + 实色主色圆形搜索钮
    DshSearchBar(
        value = query,
        onValueChange = { query = it.take(120) },
        placeholder = tr("搜索设置项或功能"),
        filterActive = selectedGroup != null,
        onFilterClick = { filterOpen = !filterOpen },
        onSubmitClick = {
            appliedQuery = query.trim()
            selectedGroup = null
            filterOpen = false
        },
        onClear = {
            query = ""
            appliedQuery = ""
        },
    )

    if (filterOpen) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            CategoryPill(tr("全部分类"), selectedGroup == null) {
                selectedGroup = null
                filterOpen = false
            }
            SettingsGroup.entries.forEach { group ->
                CategoryPill(tr(group.label), selectedGroup == group) {
                    selectedGroup = group
                    query = ""
                    appliedQuery = ""
                    filterOpen = false
                }
            }
        }
    }

    if (searching) {
        Text(
            if (matchedCount == 0) tr("未找到匹配项，试试「密钥」「保活」「高危」「Root」等关键词")
            else tr("找到 {0} 项匹配结果").replace("{0}", matchedCount.toString()),
            color = palette.muted,
            fontSize = 12.sp,
        )
    }

    // 浏览态：新手轻引导卡 + 2×2 常用设置快捷卡
    if (!searching && selectedGroup == null) {
        if (showBanner) {
            NativeSettingsNoviceBanner(
                onDismiss = onDismissNoviceBanner,
                onOpenGuide = { onOpenNoviceHelp(NoviceHelpTab.STEPS) },
                onOpenDiagnostics = { navigate(Page.DIAGNOSTICS) },
                tr = tr,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                tr("常用设置"),
                modifier = Modifier.padding(horizontal = 4.dp).semantics { heading() },
                color = palette.muted,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            val quickItems = listOf(
                Triple(Page.MODELS, "模型与密钥", DshIcons.Key),
                Triple(Page.APPEARANCE, "外观与显示", DshIcons.Palette),
                Triple(Page.RUNTIME, "运行与网络", DshIcons.Power),
                Triple(Page.SECURITY, "安全与权限", DshIcons.Shield),
            )
            quickItems.chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    pair.forEach { (page, label, icon) ->
                        val shape = RoundedCornerShape(12.dp)
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                                .dshLiquidGlass(
                                    shape = shape,
                                    surfaceColor = palette.cardBg,
                                    refractionScale = 0.6f,
                                    highlightAlpha = 0.7f,
                                )
                                .border(1.dp, palette.line, shape)
                                .semantics(mergeDescendants = true) {}
                                .dshPressable(pressedScale = 0.975f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { navigate(page) }),
                        ) {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(icon, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                                Text(
                                    tr(label),
                                    modifier = Modifier.weight(1f),
                                    color = palette.cardInk,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = palette.muted, modifier = Modifier.size(15.dp))
                            }
                        }
                    }
                }
            }
        }
    }

    // 四大分组入口卡片（分组名放在卡片内部顶部）
    grouped.forEach { (group, entries) ->
        DshManagementGroupCard(groupTitle = tr(group.label)) {
            entries.forEachIndexed { idx, entry ->
                val baseHint = if ((entry.id == "environment" || entry.id == "versions") && state.status?.updateAvailable == true) {
                    tr("发现内置运行环境更新")
                } else tr(entry.hint)
                val fullHint = entry.breadcrumb?.let { "${tr(it)} › $baseHint" } ?: baseHint
                val badge = when (entry.id) {
                    "runtime" -> tr(if (state.settings?.keepRuntimeInBackground == true) "已开启" else "未开启")
                    "versions" -> tr(phaseLabel(state.status?.phase))
                    "diagnostics-hub" -> state.diagnosticState?.let { tr(if (it.enabled) "记录中" else "已关闭") }
                    else -> null
                }
                DshRowItem(
                    title = tr(entry.title),
                    subtitle = fullHint,
                    icon = entry.icon,
                    badge = badge,
                    onClick = { navigate(entry.page) },
                )
                if (idx < entries.lastIndex) {
                    HorizontalDivider(color = palette.line)
                }
            }
        }
    }

    if (BuildConfig.LEGACY_MANAGEMENT) {
        DshCard {
            Text(tr("高级设置和自动化编辑器仍可在兼容管理页使用。"), color = palette.cardMuted, fontSize = 12.sp)
            DshSecondaryButton(tr("兼容管理页"), enabled = !state.busy, fullWidth = true, onClick = { vm.openManagement() })
        }
    }
}

@Composable
private fun CategoryPill(label: String, selected: Boolean, onClick: () -> Unit) {
    val palette = LocalDshPalette.current
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(999.dp),
        color = if (selected) palette.accentSoft else palette.cardBg,
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.line),
    ) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            color = if (selected) palette.accent else palette.cardInk,
            fontSize = 12.5.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
        )
    }
}
