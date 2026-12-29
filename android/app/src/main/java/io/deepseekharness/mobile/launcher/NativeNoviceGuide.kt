@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

internal enum class NoviceHelpTab { STEPS, GLOSSARY, TROUBLESHOOT }

/** 新手引导持久化状态（对齐 src/firstUseGuideState.ts）。 */
internal object FirstUseGuidePrefs {
    private const val PREFS = "native_launcher"
    private const val KEY_DISMISSED = "novice_guide_dismissed"
    private const val KEY_COMPLETED = "first_use_completed"

    fun isDismissed(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_DISMISSED, false)

    fun setDismissed(context: Context, dismissed: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_DISMISSED, dismissed).apply()
    }

    fun isCompleted(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_COMPLETED, false)

    fun markCompleted(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_COMPLETED, true).apply()
    }
}

/** 首页新手引导卡（1:1 还原 src/components/NoviceGuide.tsx + NoviceGuide.css）。 */
@Composable
internal fun NativeNoviceLaunchGuide(
    installed: Boolean,
    modelReady: Boolean,
    isError: Boolean,
    firstUseCompleted: Boolean,
    dismissed: Boolean,
    manuallyReopened: Boolean,
    onDismiss: () -> Unit,
    onReopen: () -> Unit,
    onOpenModels: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    onOpenHelp: (NoviceHelpTab) -> Unit,
    tr: (String) -> String,
) {
    val palette = LocalDshPalette.current
    val effectivelyDismissed = dismissed || (!manuallyReopened && firstUseCompleted)

    if (effectivelyDismissed) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            NoviceReopenChip(tr("展开初次使用引导"), DshIcons.Compass, onReopen)
            NoviceReopenChip(tr("名词速查"), DshIcons.BookOpen) { onOpenHelp(NoviceHelpTab.GLOSSARY) }
            NoviceReopenChip(tr("报错反馈"), DshIcons.Bug, onOpenDiagnostics)
        }
        return
    }

    val prompts = listOf(
        "帮我把这段想法润色成更礼貌的回复",
        "给我制定一份一周入门学习计划",
        "把这篇长文章总结成 3 条要点",
    )

    DshCard(
        cornerRadius = 18.dp,
        contentPadding = PaddingValues(14.dp),
        verticalSpacing = 10.dp,
    ) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                WhaleStickerCard(size = 46.dp, errorTone = isError, modifier = Modifier.padding(top = 1.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(palette.accentSoft)
                            .border(1.dp, palette.accentLine, RoundedCornerShape(999.dp)),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            if (palette.appearance.richEffects) FourPointStar(size = 9.dp, tint = palette.accent)
                            Text(tr("初次使用引导"), color = palette.accent, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    Text(
                        tr("第一次用 AI？跟着这三步就行"),
                        color = palette.cardInk,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 20.sp,
                    )
                    Text(
                        tr("不需要懂专业术语，设置里的进阶开关全部保持默认也能顺畅使用。"),
                        color = palette.cardMuted,
                        fontSize = 12.sp,
                        lineHeight = 16.5.sp,
                    )
                }
                DshIconButton(
                    icon = DshIcons.XClose,
                    contentDescription = tr("收起初次使用引导"),
                    onClick = onDismiss,
                    size = 30.dp,
                    tint = palette.muted,
                )
            }

            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                NoviceStepCard(
                    index = 1,
                    done = installed,
                    isNext = !installed,
                    title = tr("装好手机里的 AI 工作间"),
                    tag = tr(if (installed) "已完成" else "第一步"),
                    body = tr(
                        if (installed) "离线运行环境已经准备好了，以后每次打开都能直接使用。"
                        else "点上方主按钮装好离线运行环境（类似给 AI 搭一个小房间），只装一次即可。",
                    ),
                )
                NoviceStepCard(
                    index = 2,
                    done = modelReady,
                    isNext = installed && !modelReady,
                    title = tr("给 AI 接上“大脑”"),
                    tag = tr(if (modelReady) "已配置" else "免填也可用"),
                    body = tr(
                        if (modelReady) "已经检测到可用模型接入，进入对话页就能马上开始提问。"
                        else "初次使用推荐直接进对话页登录 DeepSeek 账号即可使用；如果你有 API Key，也可以去填密钥。",
                    ),
                    trailing = if (!modelReady) {
                        {
                            Box(
                                Modifier
                                    .clip(RoundedCornerShape(9.dp))
                                    .background(palette.surface.copy(alpha = palette.effectiveControlAlpha))
                                    .border(1.dp, palette.accentLine, RoundedCornerShape(9.dp))
                                    .dshPressable(pressedScale = 0.94f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onOpenModels)
                                    .padding(horizontal = 9.dp, vertical = 5.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(DshIcons.Key, null, tint = palette.accent, modifier = Modifier.size(13.dp))
                                    Text(tr("填密钥"), color = palette.accent, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                }
                            }
                        }
                    } else null,
                )
                NoviceStepCard(
                    index = 3,
                    done = false,
                    isNext = installed,
                    title = tr("打开对话，像聊天一样提问"),
                    tag = tr("试试这些"),
                    extra = {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(top = 2.dp),
                        ) {
                            prompts.forEach { sample ->
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = palette.surface,
                                    border = BorderStroke(1.dp, palette.line),
                                ) {
                                    Row(
                                        Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    ) {
                                        Icon(DshIcons.MessageSquareText, null, tint = palette.muted, modifier = Modifier.size(12.dp))
                                        Text(tr(sample), color = palette.ink, fontSize = 12.sp, lineHeight = 16.sp)
                                    }
                                }
                            }
                        }
                    },
                )
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NoviceFooterButton(tr("30 秒常用词速查"), DshIcons.BookOpen, Modifier.weight(1f)) {
                    onOpenHelp(NoviceHelpTab.GLOSSARY)
                }
                NoviceFooterButton(tr("遇到报错或点不动？"), DshIcons.Bug, Modifier.weight(1f), onOpenDiagnostics)
            }
    }
}

@Composable
private fun NoviceStepCard(
    index: Int,
    done: Boolean,
    isNext: Boolean,
    title: String,
    tag: String,
    body: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    extra: (@Composable () -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    val bg = when {
        isNext -> palette.accentSoft.copy(alpha = if (palette.isDark) 0.55f else 0.72f)
        else -> palette.surfaceSunken.copy(alpha = if (palette.isDark) 0.84f else 0.90f)
    }
    val border = if (isNext) palette.accentLine else palette.line
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(
                Modifier
                    .padding(top = 1.dp)
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(if (done) palette.greenSoft else palette.accentSoft),
                contentAlignment = Alignment.Center,
            ) {
                if (done) {
                    Icon(DshIcons.CheckCircle, null, tint = palette.green, modifier = Modifier.size(16.dp))
                } else {
                    Text(index.toString(), color = palette.accent, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(title, modifier = Modifier.align(Alignment.CenterVertically), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Box(
                        Modifier
                            .align(Alignment.CenterVertically)
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (done) palette.greenSoft else palette.accentSoft)
                            .padding(horizontal = 7.dp, vertical = 2.dp),
                    ) {
                        Text(tag, color = if (done) palette.green else palette.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    }
                }
                if (!body.isNullOrBlank()) {
                    Text(body, color = palette.cardMuted, fontSize = 12.sp, lineHeight = 16.5.sp)
                }
                extra?.invoke()
            }
            trailing?.invoke()
        }
    }
}

@Composable
private fun NoviceFooterButton(label: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val palette = LocalDshPalette.current
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(palette.surfaceSunken.copy(alpha = palette.effectiveControlAlpha))
            .border(1.dp, palette.line, RoundedCornerShape(10.dp))
            .dshPressable(pressedScale = 0.96f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onClick)
            .padding(horizontal = 9.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
        ) {
            Icon(icon, null, tint = palette.ink, modifier = Modifier.size(13.dp))
            Text(label, color = palette.ink, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = palette.muted, modifier = Modifier.size(13.dp))
        }
    }
}

@Composable
private fun NoviceReopenChip(label: String, icon: ImageVector, onClick: () -> Unit) {
    val palette = LocalDshPalette.current
    val shape = RoundedCornerShape(999.dp)
    Box(
        modifier = Modifier
            .clip(shape)
            .background(palette.cardBg.copy(alpha = palette.effectiveControlAlpha))
            .border(1.dp, if (palette.appearance.glassStyle == GlassStyle.LIQUID) palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.24f else 0.72f) else palette.line, shape)
            .dshPressable(pressedScale = 0.94f, haptic = DshHapticKind.TICK, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(icon, null, tint = palette.muted, modifier = Modifier.size(13.dp))
            Text(label, color = palette.muted, fontSize = 11.5.sp, fontWeight = FontWeight.Medium, maxLines = 1)
        }
    }
}

/** 设置首页轻提示条（1:1 还原 .settings-novice-banner）。 */
@Composable
internal fun NativeSettingsNoviceBanner(
    onDismiss: () -> Unit,
    onOpenGuide: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    tr: (String) -> String,
) {
    val palette = LocalDshPalette.current
    DshCard(cornerRadius = 18.dp, contentPadding = PaddingValues(0.dp), verticalSpacing = 0.dp) {
        Box(Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 40.dp, top = 11.dp, bottom = 11.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    WhaleStickerCard(size = 40.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(tr("第一次使用？不需要全部看懂"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                        Text(
                            tr("日常聊天只需装好运行环境并接入模型；其余专业选项保持默认即可。"),
                            color = palette.cardMuted,
                            fontSize = 12.sp,
                            lineHeight = 16.5.sp,
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(9.dp))
                            .background(palette.surface.copy(alpha = palette.effectiveControlAlpha))
                            .border(1.dp, palette.accentLine, RoundedCornerShape(9.dp))
                            .dshPressable(pressedScale = 0.94f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onOpenGuide)
                            .padding(horizontal = 9.dp, vertical = 5.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(DshIcons.BookOpen, null, tint = palette.accent, modifier = Modifier.size(13.dp))
                            Text(tr("使用指南"), color = palette.accent, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(9.dp))
                            .background(palette.surface.copy(alpha = palette.effectiveControlAlpha))
                            .border(1.dp, palette.accentLine, RoundedCornerShape(9.dp))
                            .dshPressable(pressedScale = 0.94f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onOpenDiagnostics)
                            .padding(horizontal = 9.dp, vertical = 5.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(DshIcons.Bug, null, tint = palette.accent, modifier = Modifier.size(13.dp))
                            Text(tr("报错反馈"), color = palette.accent, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }
                }
            }
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .size(32.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .border(1.dp, palette.line, RoundedCornerShape(8.dp))
                    .dshPressable(pressedScale = 0.90f, haptic = DshHapticKind.TICK, role = Role.Button, onClickLabel = tr("收起初次使用提示"), onClick = onDismiss),
                contentAlignment = Alignment.Center,
            ) {
                Icon(DshIcons.XClose, tr("收起初次使用提示"), tint = palette.muted, modifier = Modifier.size(14.dp))
            }
        }
    }
}

/** 三栏新手帮助弹窗（1:1 还原 NoviceHelpDialog）。 */
@Composable
internal fun NativeNoviceHelpDialog(
    initialTab: NoviceHelpTab,
    onClose: () -> Unit,
    onOpenModels: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    tr: (String) -> String,
) {
    val palette = LocalDshPalette.current
    var tab by remember(initialTab) { mutableStateOf(initialTab) }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).widthIn(max = 490.dp),
            shape = RoundedCornerShape(20.dp),
            color = palette.surface,
            border = BorderStroke(1.dp, palette.line),
            shadowElevation = 16.dp,
        ) {
            Box(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        Modifier.fillMaxWidth().padding(end = 36.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        WhaleStickerCard(size = 50.dp, errorTone = tab == NoviceHelpTab.TROUBLESHOOT)
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = palette.accentSoft,
                                border = BorderStroke(1.dp, palette.accentLine),
                            ) {
                                Row(Modifier.padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Icon(DshIcons.Sparkle, null, tint = palette.accent, modifier = Modifier.size(11.dp))
                                    Text(tr("初次使用说明"), color = palette.accent, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            Text(tr("初次使用与排障指南"), color = palette.ink, fontSize = 16.5.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    // 三栏选项卡
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.surfaceSunken)
                            .border(1.dp, palette.line, RoundedCornerShape(12.dp))
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        listOf(
                            Triple(NoviceHelpTab.STEPS, "三步上手", DshIcons.Compass),
                            Triple(NoviceHelpTab.GLOSSARY, "常用词速查", DshIcons.BookOpen),
                            Triple(NoviceHelpTab.TROUBLESHOOT, "遇到报错", DshIcons.HelpCircle),
                        ).forEach { (item, label, icon) ->
                            val active = tab == item
                            Surface(
                                onClick = { tab = item },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp),
                                color = if (active) palette.surface else Color.Transparent,
                                shadowElevation = if (active) 1.dp else 0.dp,
                            ) {
                                Column(
                                    Modifier.padding(vertical = 8.dp, horizontal = 4.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(icon, null, tint = if (active) palette.accent else palette.muted, modifier = Modifier.size(15.dp))
                                    Text(tr(label), color = if (active) palette.accent else palette.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                }
                            }
                        }
                    }

                    Column(
                        Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        when (tab) {
                            NoviceHelpTab.STEPS -> {
                                HelpTipCard(tr("第 1 步 · 安装运行环境"), tr("在首页点击安装按钮等待完成。如果安装包内置了镜像，全程无需流量即可装完。"))
                                HelpTipCard(tr("第 2 步 · 账号登录或填写密钥"), tr("最省心的方法：直接点「打开对话」，在对话页面内登录 DeepSeek 账号即可使用。如果你已有其它平台的 API Key，也可在「模型与密钥」粘贴保存。"))
                                HelpTipCard(tr("第 3 步 · 像发微信一样和 AI 交流"), tr("直接用大白话告诉 AI 你想做什么即可。例如「帮我把下面几句话改成正式一点的邮件」或「用小学生也能听懂的话解释什么是通货膨胀」。"))
                                Text(
                                    tr("提示：设置页里有很多专业选项，都是为高级自动化场景准备的。初次使用只需关心「模型与密钥」和「日志记录与导出」。"),
                                    color = palette.muted,
                                    fontSize = 12.sp,
                                    lineHeight = 18.sp,
                                )
                            }
                            NoviceHelpTab.GLOSSARY -> {
                                GlossaryCard(tr("Harness（对话窗口）"), tr("日常主力"), tr("就是你和 AI 聊天的界面。点首页的「打开对话」就会进入这里，可以发文字、传文件，也能让 AI 帮你完成任务。"))
                                GlossaryCard(tr("运行环境（Ubuntu）"), tr("只装一次"), tr("装在手机里的迷你隔离工作间，只供 AI 自己运行脚本和整理文件，不会动你手机里的照片或其它软件。"))
                                GlossaryCard(tr("API Key（模型密钥）"), tr("初次使用可跳过"), tr("类似模型平台的按量计费门卡（一般以 sk- 开头）。初次使用直接进对话登录 DeepSeek 账号就能聊，不需要一开始就研究密钥。"))
                                GlossaryCard(tr("插件 / Shizuku / Root / 终端"), tr("进阶可选"), tr("给高级玩家做手机自动化或开发调试用的功能。如果你只是想日常对话、写作或整理文件，这些全部保持默认关闭即可。"))
                            }
                            NoviceHelpTab.TROUBLESHOOT -> {
                                HelpTipCard(tr("1. 点不动、白屏或对话报错时别急着卸载"), tr("应用已自动记录对话接口报错、页面脚本异常和按钮无响应事件，并自动隐藏密钥与敏感路径，不含你的聊天内容。"))
                                HelpTipCard(tr("2. 一键复制「问题反馈包」"), tr("进入「日志记录与导出」，点击「复制问题反馈包」。系统会先尝试用中文直接告诉你常见原因和解决办法。"))
                                HelpTipCard(tr("3. 发到交流群或 GitHub"), tr("如果仍未解决，把刚复制的反馈包贴到 QQ 交流群（1108895375）或 GitHub Issues，再补一句你刚才点了什么按钮即可。"))
                            }
                        }
                    }

                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                        if (tab == NoviceHelpTab.TROUBLESHOOT) {
                            DshPrimaryButton(
                                text = tr("前往日志与一键反馈"),
                                enabled = true,
                                icon = DshIcons.Bug,
                                onClick = { onClose(); onOpenDiagnostics() },
                                modifier = Modifier.weight(1f),
                                glow = false,
                            )
                            DshSecondaryButton(tr("知道了"), onClick = onClose)
                        } else {
                            DshSecondaryButton(
                                text = tr("去配置模型"),
                                icon = DshIcons.Key,
                                onClick = { onClose(); onOpenModels() },
                                modifier = Modifier.weight(1f),
                            )
                            DshPrimaryButton(
                                text = tr("知道了"),
                                enabled = true,
                                onClick = onClose,
                                modifier = Modifier.weight(1f),
                                glow = false,
                            )
                        }
                    }
                }
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(10.dp)
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(onClick = onClose),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.XClose, tr("关闭使用指南"), tint = palette.muted, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun HelpTipCard(title: String, body: String) {
    val palette = LocalDshPalette.current
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = palette.surfaceSunken,
        border = BorderStroke(1.dp, palette.line),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, color = palette.ink, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
            Text(body, color = palette.muted, fontSize = 12.5.sp, lineHeight = 19.sp)
        }
    }
}

@Composable
private fun GlossaryCard(term: String, badge: String, desc: String) {
    val palette = LocalDshPalette.current
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = palette.surfaceSunken,
        border = BorderStroke(1.dp, palette.line),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(term, Modifier.weight(1f), color = palette.ink, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(8.dp))
                DshStatusChip(badge, DshChipTone.ACCENT)
            }
            Text(desc, color = palette.muted, fontSize = 12.5.sp, lineHeight = 19.sp)
        }
    }
}
