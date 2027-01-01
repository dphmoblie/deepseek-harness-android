package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

/** 文件正文和草稿只存在当前内存中。关闭前确认丢弃，保存时由文件层复核原始版本。 */
@Composable
internal fun NativeTextEditor(file: OpenText, busy: Boolean, error: String?, tr: (String) -> String,
                              close: () -> Unit, save: (String) -> Unit) {
    var text by remember(file) { mutableStateOf(file.original.text) }
    var discard by remember(file) { mutableStateOf(false) }
    val dirty = text != file.original.text
    fun dismiss() {
        if (!busy) {
            if (dirty) discard = true else close()
        }
    }
    Dialog(onDismissRequest = ::dismiss, properties = DialogProperties(usePlatformDefaultWidth = false,
        dismissOnClickOutside = false, securePolicy = SecureFlagPolicy.SecureOn)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(file.path.substringAfterLast('/'), style = MaterialTheme.typography.titleMedium, maxLines = 2)
                OutlinedTextField(text, { if (!busy && it.length <= 1_048_576) text = it },
                    Modifier.weight(1f).fillMaxWidth(), readOnly = busy,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace))
                if (error != null) Text(tr(launcherErrorMessage(error)), color = MaterialTheme.colorScheme.error)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(::dismiss, enabled = !busy) { Text(tr("取消")) }
                    Button({ save(text) }, enabled = !busy && dirty) { Text(tr("保存")) }
                }
            }
        }
    }
    if (discard) AlertDialog(onDismissRequest = { discard = false }, title = { Text(tr("放弃未保存的修改？")) },
        confirmButton = { TextButton(close, enabled = !busy) { Text(tr("放弃修改")) } },
        dismissButton = { TextButton({ discard = false }) { Text(tr("继续编辑")) } })
}
