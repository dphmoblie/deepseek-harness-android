package io.deepseekharness.mobile.launcher

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.runtime.*
import io.deepseekharness.mobile.runtime.diagnostics.ClientIncidentLog
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import java.net.URLConnection

/** 只接受原生界面选择的逻辑根。目录枚举、共享和修改沿用已有的不跟随链接与描述符校验。 */
internal class LauncherFiles(private val app: Context, private val controller: MobileRuntimeController) {
    val storage by lazy {
        RuntimeStorageDirs.from(app, controller.store) { level, fields ->
            controller.store.diagnostics.record(level, DiagnosticEvent.STORAGE_DIRS, fields)
        }
    }
    // 绑定序号可在移除后复用，旧页面必须复核它仍指向同一条绑定，不能只比较序号。
    @Volatile private var shared: StorageDirStatus? = null

    fun browseShared(binding: StorageDirStatus): DirectorySnapshot = controller.withFilesOperation {
        if (binding != storage.requireGuestDirectory(binding.guestPath)) throw RuntimeFailure("STORAGE_DIR_NOT_FOUND", "请重新选择共享目录")
        ManagedFiles(storage.resolveDirectory(binding.guestPath, null), "", RuntimeDirectoryBrowser.SHARED_STORAGE).list(null)
    }

    fun selectShared(binding: StorageDirStatus) { shared = binding }

    private fun <T> access(place: String, operation: (ManagedFiles) -> T): T = controller.withFilesOperation {
        val store = controller.store
        val manager = when (place) {
            "workspace", "dsh", "usr", "etc" -> {
                val root = when (place) { "workspace" -> "root"; "dsh" -> "opt/dsh"; else -> place }
                ManagedFiles(store.runtimeParent, "${store.currentRoot.name}/$root", RuntimeDirectoryBrowser.SHARED_STORAGE, includeLinks = place == "workspace")
            }
            "shared" -> {
                val binding = shared ?: throw RuntimeFailure("STORAGE_DIR_NOT_FOUND", "请重新选择共享目录")
                if (binding != storage.requireGuestDirectory(binding.guestPath)) throw RuntimeFailure("STORAGE_DIR_NOT_FOUND", "请重新选择共享目录")
                ManagedFiles(storage.resolveDirectory(binding.guestPath, null), "", RuntimeDirectoryBrowser.SHARED_STORAGE)
            }
            "sdcard" -> {
                storage.requireReady()
                @Suppress("DEPRECATION")
                val root = android.os.Environment.getExternalStorageDirectory().canonicalFile
                ManagedFiles(root, "", RuntimeDirectoryBrowser.SHARED_STORAGE)
            }
            "inbox", "outbox" -> ManagedFiles(RuntimeMailbox(store).managedRoot(place), "", RuntimeDirectoryBrowser.MAILBOX)
            else -> throw RuntimeFailure("FILES_TARGET_INVALID", "未知文件位置")
        }
        operation(manager)
    }

    fun list(place: String, path: String, cursor: String?) = access(place) {
        if (cursor != null && !ManagedFiles.isCursor(cursor)) throw RuntimeFailure("FILES_TARGET_INVALID", "分页标记无效")
        it.list(path, cursor)
    }

    fun mutate(place: String, parent: String, action: String, path: String, target: String?) = access(place) {
        // 防止旧目录上的对话框在根目录切换后投递到其他文件。
        fun child(value: String) = ManagedFiles.requirePath(value).substringBeforeLast('/', "") == parent
        if (!child(path) || when (action) {
                "move" -> target == null || !child(target)
                "file", "folder", "delete" -> target != null
                else -> true
            }) throw RuntimeFailure("FILES_TARGET_INVALID", "文件操作无效")
        it.write(action, path, target)
        it.list(parent)
    }

    fun prepareUpload(place: String, parent: String, replace: String?): UploadRequest = access(place) { manager ->
        require(replace == null || ManagedFiles.requirePath(replace).substringBeforeLast('/', "") == parent)
        UploadRequest(place, parent, manager.directoryIdentity(parent), replace, replace?.let(manager::identity))
    }

    fun upload(request: UploadRequest, uri: android.net.Uri, onProgress: ((Int) -> Unit)? = null): DirectorySnapshot {
        if (uri.scheme != "content" || uri.authority.isNullOrBlank()) throw RuntimeFailure("FILES_UPLOAD_FAILED", "文件选择结果无效")
        val resolver = app.contentResolver
        var totalSize = -1L
        val path = request.replace ?: run {
            var name: String? = null
            resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME, android.provider.OpenableColumns.SIZE), null, null, null)
                ?.use {
                    if (it.moveToFirst()) {
                        name = it.getString(0)
                        if (!it.isNull(1)) totalSize = it.getLong(1)
                    }
                }
            if (name == null || !ManagedFiles.isName(name!!)) throw RuntimeFailure("FILES_TARGET_INVALID", "所选文件名无效")
            ManagedFiles.requirePath(if (request.parent.isEmpty()) name!! else "${request.parent}/$name")
        }
        if (totalSize <= 0L) {
            resolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst() && !it.isNull(0)) totalSize = it.getLong(0)
            }
        }
        onProgress?.invoke(4)
        // 内容提供方可能很慢：流式暂存不占用生命周期锁，最后在短事务中重新校验并发布。
        val staging = if (request.place in setOf("workspace", "dsh", "usr", "etc")) controller.store.runtimeParent else app.cacheDir
        var lastReported = 4
        val staged = ManagedFiles.stage(
            staging,
            onBytesCopied = { copied ->
                val pct = if (totalSize > 0L) {
                    (4 + (copied.coerceAtMost(totalSize) * 86L / totalSize).toInt()).coerceIn(4, 90)
                } else {
                    (4 + (80.0 * (1.0 - kotlin.math.exp(-copied / (1024.0 * 1024.0 * 4.0)))).toInt()).coerceIn(4, 86)
                }
                if (pct > lastReported) {
                    lastReported = pct
                    onProgress?.invoke(pct)
                }
            },
        ) { resolver.openInputStream(uri) }
        return try {
            onProgress?.invoke(94)
            access(request.place) { manager ->
                if (manager.directoryIdentity(request.parent) != request.directory) throw RuntimeFailure("FILES_TARGET_INVALID", "目录已更换")
                if (request.replace != null) manager.replace(path, staged, requireNotNull(request.identity))
                else manager.write("upload", path, upload = staged)
                onProgress?.invoke(98)
                manager.list(request.parent)
            }
        } finally { staged.delete() }
    }

    fun read(place: String, path: String) = access(place) { it.readText(ManagedFiles.requirePath(path)) }

    fun save(draft: OpenText, text: String) = access(draft.place) {
        it.writeText(ManagedFiles.requirePath(draft.path), text, draft.original.revision, app.cacheDir)
    }

    fun open(place: String, path: String, share: Boolean): Intent {
        val target = access(place) { it.share(ManagedFiles.requirePath(path), app.cacheDir, ManagedFiles.shareSession(app.cacheDir)) }
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.diagnostics", target)
        val mime = URLConnection.guessContentTypeFromName(target.name) ?: "application/octet-stream"
        val intent = if (share) Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
            else Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
        intent.clipData = ClipData.newRawUri(target.name, uri)
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return Intent.createChooser(intent, null)
    }

    fun shareDiagnostics(): Intent {
        val log = controller.store.diagnostics
        val incidents = ClientIncidentLog(app).read(64 * 1024).text.takeIf { it.isNotBlank() }
        val harnessLog = if (log.includeHarnessLog()) HarnessOutputTailSource.read(64 * 1024) else null
        val export = log.export(harnessLog = harnessLog, incidentLog = incidents)
            ?: throw RuntimeFailure("DIAGNOSTIC_EXPORT_EMPTY", "没有可导出的诊断日志")
        val uri = FileProvider.getUriForFile(app, log.fileProviderAuthority(), log.exportedFile(export))
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, app.getString(R.string.diagnostic_share_subject))
            clipData = ClipData.newRawUri(export.fileName, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return Intent.createChooser(send, app.getString(R.string.diagnostic_share_title))
    }
}

internal class OpenText(val place: String, val path: String, val original: ManagedFiles.TextSnapshot)

internal class UploadRequest(val place: String, val parent: String, val directory: Pair<Long, Long>,
                             val replace: String?, val identity: LongArray?)
