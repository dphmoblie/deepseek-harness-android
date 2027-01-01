@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.DirectorySnapshot
import io.deepseekharness.mobile.runtime.MailboxDirectoryEntry

private const val FILES_PAGE_SIZE = 30

private data class PendingMutation(val action: String, val path: String, val target: String?, val dir: Boolean)

private fun childPath(base: String, name: String) = if (base.isEmpty()) name else "$base/$name"
private fun parentPath(path: String) = path.substringBeforeLast('/', "")

private fun nameError(raw: String, tr: (String) -> String): String? {
    val name = raw.trim()
    return when {
        raw.length > 255 -> tr("名称过长")
        raw.isBlank() -> tr("名称不能为空")
        raw.any { it == '/' || it == '\\' } -> tr("名称不能包含分隔符")
        raw.any { it.code < 0x20 || it.code in 0x7f..0x9f } -> tr("名称不能包含控制字符")
        name == "." || name == ".." -> tr("名称不能为 . 或 ..")
        else -> null
    }
}

private fun formatFileBytes(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format("%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format("%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

/** 文件管理页（1:1 还原 orig_files.png + FilesScreen.tsx/.css，移除旧版覆盖主题的 MaterialTheme）。 */
@Composable
internal fun NativeFilesPanel(
    place: String,
    directory: DirectorySnapshot?,
    busy: Boolean,
    tr: (String) -> String,
    onBack: () -> Unit,
    onList: (place: String, path: String, cursor: String?) -> Unit,
    onOpen: (path: String, share: Boolean) -> Unit,
    onEdit: (path: String) -> Unit,
    onUpload: (path: String?) -> Unit,
    onMutate: (action: String, path: String, target: String?) -> Unit,
    progressBanner: @Composable () -> Unit = {},
) {
    val palette = LocalDshPalette.current
    val path = directory?.path.orEmpty()
    var visible by remember { mutableIntStateOf(FILES_PAGE_SIZE) }
    var locationMenuOpen by remember { mutableStateOf(false) }
    var createSheetOpen by remember { mutableStateOf(false) }
    var createKind by remember { mutableStateOf<String?>(null) }
    var newName by remember { mutableStateOf("") }
    var actionEntry by remember { mutableStateOf<MailboxDirectoryEntry?>(null) }
    var renameEntry by remember { mutableStateOf<MailboxDirectoryEntry?>(null) }
    var renameText by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var pending by remember { mutableStateOf<PendingMutation?>(null) }

    LaunchedEffect(place, path) {
        visible = FILES_PAGE_SIZE
        error = null
    }

    val topTab = when (place) {
        "inbox", "outbox" -> "mailbox"
        "shared" -> "shared"
        else -> "workspace"
    }
    val rootPath = when (place) {
        "dsh" -> "/opt/dsh"
        "usr" -> "/usr"
        "etc" -> "/etc"
        "inbox" -> "/mnt/inbox"
        "outbox" -> "/mnt/outbox"
        "shared" -> "/mnt/user"
        "sdcard" -> "/sdcard"
        else -> "/root"
    }
    val displayPath = if (path.isEmpty()) rootPath else "$rootPath/$path"

    val go: (String, String) -> Unit = { p, dir ->
        visible = FILES_PAGE_SIZE
        error = null
        onList(p, dir, null)
    }

    // 顶部栏：左蓝色返回箭头 + 粗体「文件管理」+ 右蓝色「刷新」
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            Icon(DshIcons.ArrowLeft, tr("返回"), tint = palette.accent, modifier = Modifier.size(21.dp))
        }
        Text(
            tr("文件管理"),
            modifier = Modifier.weight(1f),
            color = palette.ink,
            fontSize = 21.sp,
            fontWeight = FontWeight.Bold,
        )
        Text(
            tr("刷新"),
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .clickable(enabled = !busy) { go(place, path) }
                .padding(horizontal = 10.dp, vertical = 8.dp),
            color = if (busy) palette.muted else palette.accent,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }

    progressBanner()

    // 3 栏位置切换（工作区 | 投递区 | 共享目录）
    DshSegmentedControl(
        options = listOf("workspace" to tr("工作区"), "mailbox" to tr("投递区"), "shared" to tr("共享目录")),
        selected = topTab,
        enabled = !busy,
        onSelect = { next ->
            val target = when (next) {
                "mailbox" -> "inbox"
                "shared" -> "shared"
                else -> "workspace"
            }
            if (target != place) go(target, "")
        },
    )

    // 路径面包屑栏 + 右侧「文件位置 v」按钮
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(
            Modifier.weight(1f).horizontalScroll(rememberScrollState()),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                rootPath,
                modifier = Modifier.clickable(enabled = !busy && path.isNotEmpty()) { go(place, "") }.padding(vertical = 6.dp),
                color = palette.ink,
                fontFamily = FontFamily.Monospace,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            if (path.isNotEmpty()) {
                val segments = path.split('/').filter { it.isNotEmpty() }
                segments.forEachIndexed { idx, seg ->
                    Text(" / ", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                    val target = segments.take(idx + 1).joinToString("/")
                    Text(
                        seg,
                        modifier = Modifier.clickable(enabled = !busy) { go(place, target) }.padding(vertical = 6.dp),
                        color = palette.muted,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 13.sp,
                    )
                }
            }
        }
        Spacer(Modifier.width(8.dp))
        if (topTab == "mailbox") {
            DshSegmentedControl(
                options = listOf("inbox" to tr("收件箱"), "outbox" to tr("发件箱")),
                selected = place,
                enabled = !busy,
                modifier = Modifier.width(132.dp),
                onSelect = { if (it != place) go(it, "") },
            )
        } else {
            Box {
                Surface(
                    onClick = { locationMenuOpen = true },
                    shape = RoundedCornerShape(12.dp),
                    color = palette.cardBg,
                    border = BorderStroke(1.dp, palette.lineStrong),
                ) {
                    Row(
                        Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(tr("文件位置"), color = palette.cardInk, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Icon(DshIcons.ChevronDown, null, tint = palette.cardInk, modifier = Modifier.size(15.dp))
                    }
                }
                DropdownMenu(expanded = locationMenuOpen, onDismissRequest = { locationMenuOpen = false }) {
                    listOf(
                        "workspace" to "/root (${tr("工作区")})",
                        "dsh" to "/opt/dsh",
                        "usr" to "/usr",
                        "etc" to "/etc",
                        "sdcard" to "/sdcard (${tr("共享存储")})",
                    ).forEach { (id, label) ->
                        DropdownMenuItem(
                            text = { Text(label) },
                            onClick = { locationMenuOpen = false; go(id, "") },
                        )
                    }
                }
            }
        }
    }

    val snap = directory?.takeIf { it.path.orEmpty() == path }
    val entries = snap?.entries.orEmpty()
    val shown = entries.take(visible)
    val totalBytes = entries.sumOf { it.bytes }

    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text("${entries.size} ${tr("个项目 · 按名称")}", color = palette.muted, fontSize = 13.sp)
        Text("${tr("共")} ${formatFileBytes(totalBytes)}", color = palette.muted, fontSize = 13.sp)
    }

    error?.let {
        DshInlineAlert(title = tr("操作失败"), message = it, isDanger = true)
    }

    if (snap == null && busy) {
        Text(tr("正在读取目录…"), color = palette.muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 24.dp))
    } else if (shown.isEmpty()) {
        // 空态：1:1 还原 orig_files.png
        Column(
            modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp, horizontal = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            WhaleStickerCard(size = 92.dp, emote = "Zzz")
            Spacer(Modifier.height(2.dp))
            Text(tr("这个目录还是空的"), color = palette.ink, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            Text(
                tr("新建的文件和上传的文件都会落到 {0}。").replace("{0}", displayPath),
                color = palette.muted,
                fontSize = 13.5.sp,
            )
            Spacer(Modifier.height(6.dp))
            DshPrimaryButton(
                text = tr("新建文件"),
                enabled = !busy && snap != null,
                onClick = { createKind = "file"; newName = ""; error = null },
                glow = false,
            )
            DshSecondaryButton(
                text = tr("从手机上传"),
                enabled = !busy && snap != null,
                onClick = { onUpload(null) },
                fullWidth = true,
            )
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
            shown.forEach { entry ->
                val isDir = entry.kind == "directory"
                val isFile = entry.kind == "file"
                val rel = childPath(path, entry.name)
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = palette.cardBg,
                    border = BorderStroke(1.dp, palette.line),
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable(enabled = !busy && (isDir || isFile)) {
                                if (isDir) go(place, rel) else onOpen(rel, false)
                            }
                            .padding(start = 10.dp, end = 6.dp, top = 9.dp, bottom = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(
                            Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(11.dp))
                                .background(if (isDir) palette.accentSoft else palette.surfaceMuted),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                if (isDir) DshIcons.Folder else DshIcons.Document,
                                null,
                                tint = if (isDir) palette.accent else palette.muted,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(entry.name, color = palette.cardInk, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                if (isDir) tr("目录") else if (isFile) formatFileBytes(entry.bytes) else tr("不支持"),
                                color = palette.cardMuted,
                                fontSize = 12.sp,
                            )
                        }
                        DshIconButton(
                            icon = DshIcons.MoreHorizontal,
                            contentDescription = "${entry.name} ${tr("的操作")}",
                            onClick = { actionEntry = entry },
                            enabled = !busy,
                            mutedSurface = true,
                            size = 38.dp,
                            tint = palette.cardMuted,
                        )
                    }
                }
            }
        }
        val cursor = snap?.nextCursor?.takeIf { snap.truncated }
        if (entries.size > visible || cursor != null) {
            DshSecondaryButton(
                tr("加载更多"),
                fullWidth = true,
                enabled = !busy,
                onClick = {
                    if (entries.size > visible) visible += FILES_PAGE_SIZE
                    else cursor?.let { visible += FILES_PAGE_SIZE; onList(place, path, it) }
                },
            )
        }
    }

    // 右下角「+ 新建」按钮
    Box(Modifier.fillMaxWidth().padding(top = 6.dp), contentAlignment = Alignment.CenterEnd) {
        DshPrimaryButton(
            text = tr("新建"),
            icon = DshIcons.Plus,
            enabled = !busy && snap != null,
            onClick = { createSheetOpen = true },
            fullWidth = false,
            glow = true,
        )
    }

    if (createSheetOpen) {
        AlertDialog(
            onDismissRequest = { createSheetOpen = false },
            title = { Text(tr("新建"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshPrimaryButton(tr("新建文件"), enabled = !busy, icon = DshIcons.Document, glow = false, onClick = {
                        createSheetOpen = false; createKind = "file"; newName = ""; error = null
                    })
                    DshSecondaryButton(tr("新建文件夹"), fullWidth = true, icon = DshIcons.Folder, onClick = {
                        createSheetOpen = false; createKind = "folder"; newName = ""; error = null
                    })
                    DshSecondaryButton(tr("从手机上传"), fullWidth = true, icon = DshIcons.Upload, onClick = {
                        createSheetOpen = false; onUpload(null)
                    })
                }
            },
            confirmButton = { TextButton(onClick = { createSheetOpen = false }) { Text(tr("取消")) } },
        )
    }

    createKind?.let { kind ->
        AlertDialog(
            onDismissRequest = { createKind = null },
            title = { Text(tr(if (kind == "folder") "新建文件夹" else "新建文件"), fontWeight = FontWeight.Bold) },
            text = {
                DshTextField(
                    value = newName,
                    onValueChange = { newName = it.take(256); error = null },
                    label = tr("新名称"),
                    placeholder = tr(if (kind == "folder") "输入文件夹名" else "输入文件名"),
                    errorText = error,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val err = nameError(newName, tr)
                    if (err != null) error = err
                    else {
                        val rel = childPath(path, newName.trim())
                        createKind = null
                        onMutate(kind, rel, null)
                        newName = ""
                    }
                }) { Text(tr("确认")) }
            },
            dismissButton = { TextButton(onClick = { createKind = null; error = null }) { Text(tr("取消")) } },
        )
    }

    actionEntry?.let { entry ->
        val isDir = entry.kind == "directory"
        val isFile = entry.kind == "file"
        val rel = childPath(path, entry.name)
        AlertDialog(
            onDismissRequest = { actionEntry = null },
            title = { Text(entry.name, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (isDir) DshPrimaryButton(tr("进入"), enabled = !busy, glow = false, onClick = { actionEntry = null; go(place, rel) })
                    if (isFile) {
                        DshPrimaryButton(tr("打开"), enabled = !busy, glow = false, onClick = { actionEntry = null; onOpen(rel, false) })
                        DshSecondaryButton(tr("编辑"), fullWidth = true, icon = DshIcons.Edit, onClick = { actionEntry = null; onEdit(rel) })
                        DshSecondaryButton(tr("分享"), fullWidth = true, icon = DshIcons.Share, onClick = { actionEntry = null; onOpen(rel, true) })
                        DshSecondaryButton(tr("替换文件"), fullWidth = true, icon = DshIcons.Upload, onClick = {
                            actionEntry = null; pending = PendingMutation("replace", rel, null, false)
                        })
                    }
                    DshSecondaryButton(tr("重命名"), fullWidth = true, onClick = {
                        actionEntry = null; renameEntry = entry; renameText = entry.name; error = null
                    })
                    DshDangerQuietButton(tr("删除"), fullWidth = true, icon = DshIcons.Clean, onClick = {
                        actionEntry = null; pending = PendingMutation("delete", rel, null, isDir)
                    })
                }
            },
            confirmButton = { TextButton(onClick = { actionEntry = null }) { Text(tr("取消")) } },
        )
    }

    renameEntry?.let { entry ->
        AlertDialog(
            onDismissRequest = { renameEntry = null },
            title = { Text(tr("重命名"), fontWeight = FontWeight.Bold) },
            text = {
                DshTextField(
                    value = renameText,
                    onValueChange = { renameText = it.take(256); error = null },
                    label = tr("新名称"),
                    errorText = error,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val err = nameError(renameText, tr)
                    if (err != null) error = err
                    else {
                        val rel = childPath(path, entry.name)
                        val target = childPath(path, renameText.trim())
                        renameEntry = null
                        onMutate("move", rel, target)
                    }
                }) { Text(tr("确认")) }
            },
            dismissButton = { TextButton(onClick = { renameEntry = null; error = null }) { Text(tr("取消")) } },
        )
    }

    pending?.let { p ->
        AlertDialog(
            onDismissRequest = { if (!busy) pending = null },
            title = { Text(tr(if (p.action == "replace") "替换文件" else "删除"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("${tr("完整路径")}：${p.path}", fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    if (p.action == "replace") Text(tr("选择新文件后将覆盖原文件，无法撤销。"), color = palette.red)
                    if (p.dir) Text(tr("该目录包含子项，删除后将一并移除"), color = palette.red)
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !busy,
                    onClick = {
                        pending = null
                        if (p.action == "replace") onUpload(p.path) else onMutate(p.action, p.path, p.target)
                    },
                ) { Text(tr("确认"), color = palette.red) }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}
