package io.deepseekharness.mobile.runtime

import android.os.Build
import android.os.Environment
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.UUID

/**
 * 投递区可用性。
 *
 * 档位与 `docs/measurements/真机缺陷与改进清单.md` §5.1 的 T0–T3 口径一致：
 * - [AVAILABLE] 对应 **T2**（已授予「所有文件访问」，且目录真实可读写）；
 * - [NEEDS_PERMISSION] / [UNSUPPORTED] / [UNWRITABLE] 一律落回 **T0**（控制台上传），
 *   界面必须如实说明投递区不可用——**不得静默降级到别的目录**（例如退回到应用私有目录冒充投递区）。
 */
internal enum class MailboxAvailability(val wireValue: String, val level: String) {
    /** T2：可用。 */
    AVAILABLE("available", "T2"),

    /** 系统支持「所有文件访问」但尚未授予：给出授权入口，不代替用户决定。 */
    NEEDS_PERMISSION("needsPermission", "T0"),

    /** 系统不存在这一档（Android 11 以下）：隐藏授权入口，说明只能用控制台上传。 */
    UNSUPPORTED("unsupported", "T0"),

    /** 已授权但目录仍不可写（ROM 限制或目录被占用）：如实报告，不猜测原因。 */
    UNWRITABLE("unwritable", "T0"),
}

/** inbox 中可作为导入候选的 tar（界面用来显示「将导入哪一个」）。 */
internal data class MailboxTarCandidate(val name: String, val bytes: Long)

/** 投递区状态快照。只含**用户可见路径**与计数，不含任何私有路径或文件内容。 */
internal data class MailboxState(
    val availability: MailboxAvailability,
    val supported: Boolean,
    val granted: Boolean,
    val inboxPath: String,
    val outboxPath: String,
    val guestInboxPath: String,
    val guestOutboxPath: String,
    /** inbox 内的常规文件数（未授予权限时恒为 0，不代表目录是空的）。 */
    val inboxFileCount: Int,
    /** inbox 内的 tar 候选，最多列 5 个。 */
    val inboxTars: List<MailboxTarCandidate>,
    /** 导出产物的固定文件名，供界面直接展示。 */
    val exportTarName: String,
    val exportManifestName: String,
    val importDirectory: String,
) {
    val available: Boolean get() = availability == MailboxAvailability.AVAILABLE
}

/** 投递区目录浏览条目；符号链接与特殊文件不会通过此接口暴露。 */
internal data class MailboxDirectoryEntry(
    val name: String,
    val kind: String,
    val bytes: Long,
)

/** 投递区目录浏览快照；path 为空表示当前位于所选根目录。 */
internal data class MailboxDirectoryState(
    val root: String,
    val path: String?,
    val entries: List<MailboxDirectoryEntry>,
    val truncated: Boolean,
)

/** 一次导入的结果。 */
internal data class MailboxImportOutcome(
    /** 归档条目数（目录 + 文件 + 链接）。 */
    val entryCount: Int,
    val fileCount: Int,
    val directoryCount: Int,
    val symlinkCount: Int,
    val hardlinkCount: Int,
    /** 内容总字节数（不含目录与链接）。 */
    val bytes: Long,
    val tarName: String,
    val tarBytes: Long,
    /** 导入时是否用 manifest 逐条校验过。 */
    val verified: Boolean,
    /** 用到的 manifest 文件名；没有 manifest 时为 null。 */
    val manifestName: String?,
    /** inbox 里被忽略的散文件数（它们不会被写进工作区）。 */
    val ignoredFiles: Int,
    /** 落点：相对工作区的固定子目录。 */
    val target: String,
)

/** 一次导出的结果。 */
internal data class MailboxExportOutcome(
    val entryCount: Int,
    val bytes: Long,
    val tarName: String,
    val tarBytes: Long,
    val tarSha256: String,
    val manifestName: String,
    /** 导出起点相对工作区的路径；null 表示整个工作区。 */
    val subdirectory: String?,
    /** 用户选择的相对父目录；null 表示所选根目录。 */
    val destinationDirectory: String?,
    /** 三个导出产物共同所在的子目录。 */
    val exportDirectoryName: String,
    /** 因目标越出导出起点而被跳过的符号链接数。 */
    val skippedLinks: Int,
    /** 因类型无法表达（FIFO / 设备节点 / 套接字）而被跳过的条目数。 */
    val skippedSpecial: Int,
)

internal data class MailboxManifestEntry(
    val path: String,
    val type: String,
    val bytes: Long,
    val sha256: String?,
    val target: String?,
)

/**
 * 导出 manifest 的内容。
 *
 * 形状固定且**只含相对路径**：`entries[].path` 是归档内相对路径，符号链接的 `target`
 * 也只写落点内的相对目标。绝对路径、宿主路径、私有区路径一律不写入产物。
 */
internal data class MailboxManifest(
    val format: String,
    val subdirectory: String?,
    val entryCount: Int,
    val totalBytes: Long,
    val tarName: String,
    val tarBytes: Long,
    val tarSha256: String,
    val skippedLinks: Int,
    val skippedSpecial: Int,
    val entries: List<MailboxManifestEntry>,
)

internal object MailboxManifestCodec {
    private val SHA256_PATTERN = Regex("^[a-f0-9]{64}$")

    fun render(plan: MailboxExportPlan, tarBytes: Long, tarSha256: String, tarName: String): String {
        val entries = JSONArray()
        plan.entries.forEach { entry ->
            val json = JSONObject()
                .put("path", entry.name)
                .put("type", wireType(entry.kind))
                .put("bytes", entry.bytes)
            if (entry.sha256 != null) json.put("sha256", entry.sha256)
            if (entry.linkTarget != null) json.put("target", entry.linkTarget)
            entries.put(json)
        }
        return JSONObject()
            .put("format", RuntimeMailboxLayout.MANIFEST_FORMAT)
            .put("subdirectory", plan.subdirectory ?: JSONObject.NULL)
            .put("entryCount", plan.entries.size)
            .put("totalBytes", plan.totalBytes)
            .put("tarName", tarName)
            .put("tarBytes", tarBytes)
            .put("tarSha256", tarSha256)
            .put(
                "skipped",
                JSONObject().put("linksOutside", plan.skippedLinks).put("special", plan.skippedSpecial),
            )
            .put("entries", entries)
            .toString(2)
    }

    /** 解析并严格校验 manifest；任何字段缺失、类型不符或越界都按结构非法拒绝。 */
    fun parse(text: String): MailboxManifest {
        val json = try {
            JSONObject(text)
        } catch (error: Exception) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 不是合法的 JSON", error)
        }
        val format = json.requiredString("format")
        if (format != RuntimeMailboxLayout.MANIFEST_FORMAT) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 格式标识不受支持")
        }
        val subdirectory = json.optionalString("subdirectory")?.let { rawSubdirectory ->
            // manifest 是一份整体产物：其中任何路径不合法都按「结构非法」报，
            // 不把内部的路径码泄漏成两种失败口径。
            try {
                RuntimeMailboxPolicy.normalizeSubdirectory(rawSubdirectory)
            } catch (error: RuntimeFailure) {
                throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 导出起点无效", error)
            }
        }
        val entryCount = json.requiredCount("entryCount")
        val totalBytes = json.requiredCount("totalBytes")
        val tarBytes = json.requiredCount("tarBytes")
        val tarName = json.requiredString("tarName")
        if (tarName.isEmpty() || tarName.contains('/') || tarName.length > 255) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 归档名无效")
        }
        val tarSha256 = json.requiredString("tarSha256").lowercase()
        if (!SHA256_PATTERN.matches(tarSha256)) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 归档摘要无效")
        }
        if (entryCount > RuntimeMailboxLimits.MAX_ENTRIES) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 条目数超过限额")
        }
        val skipped = json.optJSONObject("skipped")
        val array = json.optJSONArray("entries")
            ?: throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 缺少条目表")
        if (array.length().toLong() != entryCount) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 条目数与声明不一致")
        }
        val entries = ArrayList<MailboxManifestEntry>(array.length())
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index)
                ?: throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 条目格式无效")
            val path = try {
                RuntimeMailboxPolicy.normalizeManifestPath(item.requiredString("path"))
            } catch (error: RuntimeFailure) {
                throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 条目路径无效", error)
            }
            val type = item.requiredString("type")
            if (type !in WIRE_TYPES) {
                throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 条目类型无效")
            }
            val bytes = item.requiredCount("bytes")
            val sha256 = item.optionalString("sha256")?.ifEmpty { null }
            if (type == WIRE_FILE && (sha256 == null || !SHA256_PATTERN.matches(sha256))) {
                throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 文件条目缺少有效摘要")
            }
            val target = item.optionalString("target")?.ifEmpty { null }
            if (type == WIRE_SYMLINK) {
                if (target == null || target.startsWith('/')) {
                    throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 符号链接目标无效")
                }
            }
            entries += MailboxManifestEntry(path, type, bytes, sha256, target)
        }
        return MailboxManifest(
            format = format,
            subdirectory = subdirectory,
            entryCount = entryCount.toInt(),
            totalBytes = totalBytes,
            tarName = tarName,
            tarBytes = tarBytes,
            tarSha256 = tarSha256,
            skippedLinks = skipped?.optInt("linksOutside", 0) ?: 0,
            skippedSpecial = skipped?.optInt("special", 0) ?: 0,
            entries = entries,
        )
    }

    private fun JSONObject.requiredCount(key: String): Long {
        val value = opt(key)
        if (value !is Number) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 缺少数值字段")
        }
        val asLong = value.toLong()
        if (asLong < 0L || value.toDouble() != asLong.toDouble()) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 数值字段越界")
        }
        return asLong
    }

    private fun JSONObject.requiredString(key: String): String {
        val value = opt(key)
        if (value !is String || value.isEmpty()) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 缺少文本字段")
        }
        return value
    }

    private fun JSONObject.optionalString(key: String): String? {
        if (!has(key) || isNull(key)) return null
        val value = opt(key)
        if (value !is String) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "manifest 文本字段类型无效")
        }
        return value
    }

    const val WIRE_FILE = "file"
    const val WIRE_DIRECTORY = "directory"
    const val WIRE_SYMLINK = "symlink"

    private val WIRE_TYPES = setOf(WIRE_FILE, WIRE_DIRECTORY, WIRE_SYMLINK)

    private fun wireType(kind: MailboxEntryKind): String = when (kind) {
        MailboxEntryKind.FILE -> WIRE_FILE
        MailboxEntryKind.DIRECTORY -> WIRE_DIRECTORY
        MailboxEntryKind.SYMLINK -> WIRE_SYMLINK
        MailboxEntryKind.HARDLINK -> WIRE_FILE
    }
}

/**
 * 外置投递区门面：路径解析、状态查询、宿主→访客绑定，以及两个一键搬运动作。
 *
 * 三条硬边界：
 * 1. **只做批量搬运**：投递区不是工作区，不承担保留语义（`RuntimePreservePolicy` 的白名单里
 *    没有它，也不需要——投递区目录本来就在应用私有存储之外，运行时更新不会碰它）。
 * 2. **不用 `write` 工具写投递区**：实测该路径对 dsh 的 `write` 工具是 EACCES（P0-1 同一根因）。
 *    这是「投递区不是工作区」的判据，本实现刻意不去「修好」它；搬运由 App 侧完成。
 * 3. **无权限不静默降级**：没有「所有文件访问」时如实返回不可用并给出授权入口，
 *    绝不退回到别的目录冒充投递区。
 */
internal class RuntimeMailbox(private val store: RuntimeStore) : OptionalBindProvider {
    private data class HostDirectories(val inbox: File, val outbox: File) {
        fun byName(name: String): File =
            if (name == RuntimeMailboxLayout.INBOX_DIRECTORY) inbox else outbox
    }

    /** 工作区：与 `RuntimeWorkspaceFiles` 同一路径口径（`currentRoot/root/1`）。 */
    private val workspace: File get() = File(store.currentRoot, "root/1")

    /** 投递区可选绑定的归类：`/mnt/inbox` 与 `/mnt/outbox` 同属一类，一起加、一起撤。 */
    override val group: OptionalBindGroup get() = OptionalBindGroup.MAILBOX

    fun state(): MailboxState {
        val supported = accessSupported()
        val granted = supported && allFilesGranted()
        val directories = if (granted) hostDirectories(create = true, probeWrite = true) else null
        val availability = when {
            !supported -> MailboxAvailability.UNSUPPORTED
            !granted -> MailboxAvailability.NEEDS_PERMISSION
            directories == null -> MailboxAvailability.UNWRITABLE
            else -> MailboxAvailability.AVAILABLE
        }
        return MailboxState(
            availability = availability,
            supported = supported,
            granted = granted,
            inboxPath = displayPath(RuntimeMailboxLayout.INBOX_DIRECTORY),
            outboxPath = displayPath(RuntimeMailboxLayout.OUTBOX_DIRECTORY),
            guestInboxPath = RuntimeMailboxLayout.GUEST_INBOX,
            guestOutboxPath = RuntimeMailboxLayout.GUEST_OUTBOX,
            inboxFileCount = directories?.let { countInboxFiles(it.inbox) } ?: 0,
            inboxTars = directories?.let { listTars(it.inbox) } ?: emptyList(),
            exportTarName = RuntimeMailboxLayout.EXPORT_TAR_NAME,
            exportManifestName = RuntimeMailboxLayout.EXPORT_MANIFEST_NAME,
            importDirectory = RuntimeMailboxLayout.IMPORT_DIRECTORY,
        )
    }

    /**
     * 列出固定 inbox/outbox 根目录下的一个相对目录。
     *
     * 目录解析、条目过滤与截断都在 [RuntimeDirectoryBrowser] 里，与用户目录白名单共用同一段实现：
     * 前端用的是同一个文件浏览组件，两边的排序与截断口径不能有任何差别。
     * 这里只负责「投递区」这一侧的三件事：可用性（[requireDirectories]）、根名解析
     * （inbox/outbox）、以及错误码与文案族。
     */
    fun listDirectory(rootName: String, subdirectory: String?): MailboxDirectoryState {
        val directories = requireDirectories()
        val normalized = RuntimeMailboxPolicy.normalizeSubdirectory(subdirectory)
        val root = directoryFor(directories, rootName)
        val snapshot = RuntimeDirectoryBrowser.snapshot(root, normalized, RuntimeDirectoryBrowser.MAILBOX)
        return MailboxDirectoryState(
            root = rootName,
            path = snapshot.path,
            entries = snapshot.entries,
            truncated = snapshot.truncated,
        )
    }

    /**
     * 在固定根目录下创建一个相对目录。父目录可按需创建，但最终目录必须通过 CREATE_NEW
     * 建立，已有文件或目录一律拒绝，避免把用户误操作变成静默覆盖。
     *
     * 建完就走 [listDirectory] 回一份新快照：这样「建目录返回的列表」与「再浏览一次的列表」
     * 必然同源，不会出现两份口径不同的列举实现。
     */
    fun createDirectory(rootName: String, subdirectory: String): MailboxDirectoryState {
        val directories = requireDirectories()
        val normalized = RuntimeMailboxPolicy.normalizeSubdirectory(subdirectory)
            ?: throw RuntimeFailure(MailboxCodes.PATH_INVALID, "投递区新目录路径不能为空")
        val root = directoryFor(directories, rootName)
        RuntimeDirectoryBrowser.createFolder(root, normalized, RuntimeDirectoryBrowser.MAILBOX)
        val parent = normalized.substringBeforeLast("/", "")
        return listDirectory(rootName, parent.ifEmpty { null })
    }

    /** Copy one browsed mailbox file into the app cache for a FileProvider URI. */
    fun copyFileForSharing(rootName: String, relative: String, cacheDir: File): File {
        val directories = requireDirectories()
        val root = directoryFor(directories, rootName)
        return RuntimeDirectoryBrowser.copyFileForSharing(root, relative, RuntimeDirectoryBrowser.MAILBOX, cacheDir)
    }

    /**
     * 追加到 PRoot 启动档的投递区绑定。
     *
     * **不可访问时返回空列表**：绑定一个不存在的宿主路径会让 PRoot 直接起不来，
     * 因此这里只在宿主目录确实可访问时才追加，并同时确保访客侧挂载点存在。
     * 这条分支（可用 → 追加两个绑定；不可用 → 一个也不追加）是设计的一部分，
     * 不是降级。
     */
    override fun bindMounts(): List<ProotBindMount> {
        val directories = hostDirectories(create = true, probeWrite = false) ?: return emptyList()
        // 挂载点创建与用户目录白名单共用同一份实现（见 OptionalBindProvider.kt）：两条链路在
        // 「挂载点建不出来就跳过这条绑定」上的口径必须一致。
        if (!ensureGuestMountPoint(store.currentRoot, RuntimeMailboxLayout.GUEST_INBOX)) return emptyList()
        if (!ensureGuestMountPoint(store.currentRoot, RuntimeMailboxLayout.GUEST_OUTBOX)) return emptyList()
        return RuntimeMailboxLayout.MOUNT_POINTS.map { (target, name) ->
            ProotBindMount(directories.byName(name).absolutePath, target)
        }
    }

    /** 便宜的可用性判断（供启动档缓存键使用，不创建任何文件）。 */
    fun mountableNow(): Boolean = hostDirectories(create = false, probeWrite = false) != null

    /**
     * 启动档缓存键片段：投递区**没有内容维度的缓存**（搬运是显式动作，浏览不缓存），
     * 只有可用性——「所有文件访问」被授予或撤销都会改变这一项。
     */
    override fun cacheToken(): String = mountableNow().toString()

    /** 工作区搬运核心：与宿主目录来源解耦，既服务内置 inbox/outbox，也服务已校验的共享目录。 */
    private val transferEngine: MailboxTransferEngine
        get() = MailboxTransferEngine(
            workspace = workspace,
            stagingParent = store.runtimeParent,
            recordOutcome = ::recordOutcome,
        )

    fun importInbox(sourceDirectory: String? = null, rootName: String = RuntimeMailboxLayout.INBOX_DIRECTORY, archiveName: String? = null): MailboxImportOutcome {
        val directories = requireDirectories()
        val root = directoryFor(directories, rootName)
        val normalizedSource = RuntimeMailboxPolicy.normalizeSubdirectory(sourceDirectory)
        val source = resolveDirectory(root, normalizedSource)
        return importFromDirectory(source, archiveName)
    }

    /** 从任意已通过边界校验的真实目录导入 tar 归档到工作区 `mailbox-import/`。 */
    fun importFromDirectory(sourceDirectory: File, archiveName: String? = null): MailboxImportOutcome =
        transferEngine.importFromDirectory(sourceDirectory, archiveName)

    fun exportWorkspace(
        subdirectory: String?,
        destinationDirectory: String? = null,
        rootName: String = RuntimeMailboxLayout.OUTBOX_DIRECTORY,
    ): MailboxExportOutcome {
        val directories = requireDirectories()
        val root = directoryFor(directories, rootName)
        val normalizedDestination = RuntimeMailboxPolicy.normalizeSubdirectory(destinationDirectory)
        val outputDirectory = resolveDirectory(root, normalizedDestination)
        return exportWorkspaceToDirectory(subdirectory, outputDirectory, normalizedDestination)
    }

    /** 将工作区（或指定子目录）导出到任意已通过边界校验的真实可写目录。 */
    fun exportWorkspaceToDirectory(
        subdirectory: String?,
        outputDirectory: File,
        destinationDirectory: String? = null,
    ): MailboxExportOutcome =
        transferEngine.exportWorkspaceToDirectory(subdirectory, outputDirectory, destinationDirectory)

    internal fun managedRoot(root: String): File = directoryFor(requireDirectories(), root)

    private fun requireDirectories(): HostDirectories {
        if (!accessSupported()) {
            throw RuntimeFailure(
                MailboxCodes.UNSUPPORTED,
                "当前系统不支持「所有文件访问」，投递区不可用；请在终端或控制台上传",
            )
        }
        if (!allFilesGranted()) {
            throw RuntimeFailure(
                MailboxCodes.UNAVAILABLE,
                "尚未授予「所有文件访问」，投递区不可用；请先在系统设置中授予后重试",
            )
        }
        return hostDirectories(create = true, probeWrite = true)
            ?: throw RuntimeFailure(MailboxCodes.UNAVAILABLE, "投递区目录不可读写")
    }

    private fun directoryFor(directories: HostDirectories, rootName: String): File = when (rootName) {
        RuntimeMailboxLayout.INBOX_DIRECTORY -> directories.inbox
        RuntimeMailboxLayout.OUTBOX_DIRECTORY -> directories.outbox
        else -> throw RuntimeFailure(MailboxCodes.ROOT_INVALID, "投递区根目录无效")
    }

    /**
     * 解析投递区内的相对目录（导出目标目录用）。
     *
     * 只做「解析」不做「列举」，但逐级 NoFollow 的口径与浏览完全一致：直接委托给共享浏览核心，
     * 避免导出与浏览各判一套，出现「列不出来却写得进去」这种不一致。
     */
    private fun resolveDirectory(root: File, path: String?): File =
        RuntimeDirectoryBrowser.requireDirectory(root, path, RuntimeDirectoryBrowser.MAILBOX)

    /**
     * 解析宿主侧目录。
     *
     * `Documents` 先 `canonicalFile` 解析成**真实路径**再往下拼（`/sdcard` 是符号链接，不能作为
     * PRoot 绑定源）；`DSH` / `inbox` / `outbox` 三级要求是真实目录（NoFollow），
     * 任何一级是符号链接都直接判不可用——否则绑定源可能被替换成别处。
     */
    private fun hostDirectories(create: Boolean, probeWrite: Boolean): HostDirectories? {
        if (!accessSupported() || !allFilesGranted()) return null
        val documents = File(RuntimeMailboxLayout.PUBLIC_DOCUMENTS)
        if (!documents.isDirectory) return null
        val realDocuments = try {
            documents.canonicalFile
        } catch (_: IOException) {
            return null
        }
        val appDirectory = File(realDocuments, RuntimeMailboxLayout.APP_DIRECTORY)
        if (!ensureDirectory(appDirectory, create)) return null
        val inbox = File(appDirectory, RuntimeMailboxLayout.INBOX_DIRECTORY)
        val outbox = File(appDirectory, RuntimeMailboxLayout.OUTBOX_DIRECTORY)
        if (!ensureDirectory(inbox, create) || !ensureDirectory(outbox, create)) return null
        if (!inbox.canRead() || !inbox.canWrite() || !inbox.canExecute()) return null
        if (!outbox.canRead() || !outbox.canWrite() || !outbox.canExecute()) return null
        if (probeWrite && (!writeProbe(inbox) || !writeProbe(outbox))) return null
        return HostDirectories(inbox, outbox)
    }

    private fun ensureDirectory(directory: File, create: Boolean): Boolean {
        val path = directory.toPath()
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return MailboxTree.isRealDirectory(path)
        if (!create) return false
        return try {
            directory.mkdirs() || MailboxTree.isRealDirectory(path)
        } catch (_: SecurityException) {
            false
        }
    }

    /**
     * 真实写探测：FUSE 上 `canWrite()` 不一定可信，因此真的写一个隐藏临时文件再删掉。
     * 探测失败不抛错，由调用方降级为「不可用」——投递区不可用是预期状态，不是故障。
     */
    private fun writeProbe(directory: File): Boolean {
        val probe = File(directory, "$PROBE_PREFIX${UUID.randomUUID()}")
        return try {
            Files.newOutputStream(
                probe.toPath(),
                StandardOpenOption.CREATE_NEW,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            ).use { it.write(PROBE_BYTES) }
            true
        } catch (_: Throwable) {
            false
        } finally {
            probe.delete()
        }
    }

    private fun listRegularFiles(directory: File): List<File> {
        val entries = directory.listFiles() ?: return emptyList()
        return entries.filter { isRegularFileNoFollow(it) && !it.name.startsWith(PROBE_PREFIX) }
    }

    private fun isRegularFileNoFollow(file: File): Boolean = MailboxTree.isRealRegularFile(file.toPath())

    private fun countInboxFiles(inbox: File): Int = listRegularFiles(inbox).size

    private fun listTars(inbox: File): List<MailboxTarCandidate> = listRegularFiles(inbox)
        .filter { it.name.lowercase().endsWith(".tar") }
        .sortedBy { it.name }
        .take(MAX_LISTED_TARS)
        .map { MailboxTarCandidate(it.name, MailboxTree.sizeOrNull(it.toPath()) ?: 0L) }

    private fun accessSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

    /**
     * 是否已授予「所有文件访问」。
     *
     * 版本守卫必须与调用写在**同一个表达式**里：`Environment.isExternalStorageManager()` 是 API 30 起
     * 才有的方法，minSdk 是 26，直接调用在 Android 8–10 上是 `NoSuchMethodError`（本方法虽然有
     * `catch (Throwable)` 兜底，但那是「掩盖问题」而不是「按版本分支」，Android Lint 的 `NewApi`
     * 也因此会把 release 构建拦下来——本地只跑 `testDebugUnitTest` 时看不到，CI 的 `lintRelease` 才会）。
     */
    private fun allFilesGranted(): Boolean = try {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
    } catch (_: Throwable) {
        false
    }

    /** 用户可见路径：始终展示文档里的固定路径，不把 canonical 后的宿主路径暴露到界面。 */
    private fun displayPath(name: String): String =
        "${RuntimeMailboxLayout.PUBLIC_DOCUMENTS}/${RuntimeMailboxLayout.APP_DIRECTORY}/$name"

    private fun recordOutcome(event: DiagnosticEvent, fields: Map<String, String>) {
        try {
            store.diagnostics.record(DiagnosticLevel.INFO, event, fields)
        } catch (_: Throwable) {
            // 诊断日志本身不可用时不能影响搬运结果。
        }
    }

    private companion object {
        const val MAX_LISTED_TARS = 5

        /** 写探测文件的固定前缀：既不会被当成导入输入，也不会被算作「被忽略的散文件」。 */
        const val PROBE_PREFIX = MailboxInputSelection.PROBE_PREFIX

        /** 写探测的内容：一个字节即可证明「能创建 + 能写 + 能删」。 */
        val PROBE_BYTES = byteArrayOf('1'.code.toByte())
    }
}

/**
 * 工作区与外部目录之间的 tar/manifest/sha256 搬运核心（纯 JVM 实现，不依赖 Android Context）。
 *
 * 投递区（inbox/outbox）与共享目录（`/mnt/user/<序号>`）共享这一份导入/导出实现：
 * 路径准入与权限边界由各自门面先验完，再把真实宿主目录交到这里，保证两端的安全校验、
 * 原子替换与自证口径完全一致。
 */
internal class MailboxTransferEngine(
    private val workspace: File,
    private val stagingParent: File,
    private val recordOutcome: (DiagnosticEvent, Map<String, String>) -> Unit = { _, _ -> },
    private val exchangeImport: (java.nio.file.Path, java.nio.file.Path) -> Unit =
        RuntimeSharedFilePublisher::exchangeMailbox,
) {
    fun importFromDirectory(sourceDirectory: File, archiveName: String? = null): MailboxImportOutcome {
        val target = requireWorkspace()
        if (!MailboxTree.isRealDirectory(sourceDirectory.toPath()) || !sourceDirectory.canRead()) {
            throw RuntimeFailure(MailboxCodes.UNAVAILABLE, "导入源目录不可读或已不存在")
        }
        val parent = stagingParent.toPath().toAbsolutePath().normalize()
        synchronized(importStagingLock) { cleanInterruptedImports(parent) }
        val input = MailboxInputSelection.select(sourceDirectory, archiveName)
        val destination = File(target, RuntimeMailboxLayout.IMPORT_DIRECTORY)
        // 规划阶段不写任何文件：越界、绝对符号链接、超限、重复条目都在这里被拒绝，
        // 因此被拒绝的导入在访客私有区里不产生任何改动。
        val plan = MailboxArchiveReader().plan(input.tar, destination.toPath())
        var verified = false
        var manifestName: String? = null
        input.manifest?.let { manifestFile ->
            val manifest = MailboxManifestCodec.parse(readTextBounded(manifestFile, RuntimeMailboxLimits.MAX_MANIFEST_BYTES))
            MailboxManifestVerifier.verify(manifest, plan)
            verified = true
            manifestName = manifestFile.name
        }
        input.sha256File?.let { shaFile ->
            val expected = readTextBounded(shaFile, RuntimeMailboxLimits.MAX_DIGEST_FILE_BYTES)
                .trim().split(Regex("\\s+")).firstOrNull().orEmpty().lowercase()
            if (!MailboxDigest.isValid(expected) || expected != plan.tarSha256) {
                throw RuntimeFailure(MailboxCodes.MANIFEST_MISMATCH, "投递归档摘要与 .sha256 文件不一致")
            }
        }

        val staging = parent.resolve(STAGING_PREFIX + UUID.randomUUID())
        try {
            synchronized(importStagingLock) {
                Files.createDirectory(staging)
                activeImports.add(staging)
            }
        } catch (error: IOException) {
            throw RuntimeFailure(MailboxCodes.FILESYSTEM_ERROR, "无法创建投递暂存目录", error)
        }
        try {
            MailboxArchiveExtractor().extract(input.tar, plan, staging)
            MailboxTree.replaceDirectory(staging, destination.toPath(), exchangeImport)
        } finally {
            MailboxTree.deleteTreeQuietly(staging)
            synchronized(importStagingLock) { activeImports.remove(staging) }
        }
        recordOutcome(
            DiagnosticEvent.MAILBOX,
            mapOf(
                "reason" to "import",
                "result" to "ok",
                "files" to plan.entries.size.toString(),
                "bytes" to plan.totalBytes.toString(),
                "count" to plan.symlinkCount.toString(),
            ),
        )
        return MailboxImportOutcome(
            entryCount = plan.entries.size,
            fileCount = plan.fileCount,
            directoryCount = plan.directoryCount,
            symlinkCount = plan.symlinkCount,
            hardlinkCount = plan.hardlinkCount,
            bytes = plan.totalBytes,
            tarName = input.tar.name,
            tarBytes = plan.tarBytes,
            verified = verified,
            manifestName = manifestName,
            ignoredFiles = input.ignoredFiles,
            target = RuntimeMailboxLayout.IMPORT_DIRECTORY,
        )
    }

    private fun cleanInterruptedImports(parent: Path) {
        if (!MailboxTree.isRealDirectory(parent)) return
        try {
            Files.newDirectoryStream(parent, "$STAGING_PREFIX*").use { entries ->
                for (staging in entries) {
                    val id = staging.fileName.toString().removePrefix(STAGING_PREFIX)
                    // 这个应用私有槽在交换前装半成品，交换后装上一份落点。
                    if (EXPORT_ID.matches(id) && staging !in activeImports && MailboxTree.isRealDirectory(staging)) {
                        MailboxTree.deleteTreeQuietly(staging)
                    }
                }
            }
        } catch (_: IOException) {
            // 下次导入时重试清理。
        }
    }

    fun exportWorkspaceToDirectory(
        subdirectory: String?,
        outputDirectory: File,
        destinationDirectory: String? = null,
    ): MailboxExportOutcome {
        val target = requireWorkspace()
        val normalized = RuntimeMailboxPolicy.normalizeSubdirectory(subdirectory)
        val normalizedDestination = RuntimeMailboxPolicy.normalizeSubdirectory(destinationDirectory)
        val exportId = UUID.randomUUID().toString()
        val bundleName = EXPORT_BUNDLE_PREFIX + exportId
        // 目录浏览和文件分享使用同一个相对路径上限，发布前校验最长的产物路径。
        RuntimeMailboxPolicy.normalizeEntryName(
            listOfNotNull(normalizedDestination, bundleName, RuntimeMailboxLayout.EXPORT_MANIFEST_NAME).joinToString("/"),
            message = "请选用层级更少或路径更短的导出目录",
        )
        if (!MailboxTree.isRealDirectory(outputDirectory.toPath()) || !writeProbe(outputDirectory)) {
            throw RuntimeFailure(MailboxCodes.UNAVAILABLE, "导出目标目录不可写")
        }
        val outputPath = outputDirectory.toPath().toRealPath()
        val exportRecords = exportRecords(outputPath)
        synchronized(exportLock) { cleanInterruptedExports(outputPath, exportRecords) }
        val plan = MailboxWorkspaceScanner().scan(target.toPath(), normalized)
        // 导出起点：整个工作区，或用户指定的子目录。tar 条目名以子目录名为前缀，
        // 因此写盘时必须以导出起点（而不是工作区）为基准解析源文件。
        val exportRoot = normalized?.let { File(target, it) } ?: target

        val staging = outputPath.resolve(EXPORT_STAGING_PREFIX + exportId)
        val published = outputPath.resolve(bundleName)
        val record = exportRecords.resolve(exportId)
        val marker = UUID.randomUUID().toString()
        synchronized(exportLock) { activeExports.add(exportId) }
        try {
            prepareExportStaging(staging, record, marker)
            val tarTemp = staging.resolve(RuntimeMailboxLayout.EXPORT_TAR_NAME).toFile()
            MailboxArchiveWriter().write(exportRoot.toPath(), plan, tarTemp)
            val (tarBytes, tarSha256) = MailboxDigest.bytesAndSha256(tarTemp)
            val manifestText = MailboxManifestCodec.render(
                plan,
                tarBytes,
                tarSha256,
                RuntimeMailboxLayout.EXPORT_TAR_NAME,
            )
            writeTextAtomic(staging.resolve(RuntimeMailboxLayout.EXPORT_MANIFEST_NAME).toFile(), manifestText)
            writeTextAtomic(
                staging.resolve(RuntimeMailboxLayout.EXPORT_SHA256_NAME).toFile(),
                "$tarSha256  ${RuntimeMailboxLayout.EXPORT_TAR_NAME}\n",
            )
            // 导出自证：把刚写出的归档重新读一遍，用同一份 manifest 逐条比对。
            // 工作区在「扫描」与「写盘」之间被改动时（Agent 正在写文件），这里会失败并
            // 丢掉临时产物，而不是留下一个 manifest 与 tar 不符的产物让导入端去拒。
            MailboxManifestVerifier.verify(
                MailboxManifestCodec.parse(manifestText),
                MailboxArchiveReader().plan(tarTemp, stagingParent.toPath()),
            )
            // 同一目录下的一次原子改名会同时发布归档、清单和摘要。
            try {
                Files.move(staging, published, StandardCopyOption.ATOMIC_MOVE)
            } catch (error: IOException) {
                throw RuntimeFailure(MailboxCodes.FILESYSTEM_ERROR, "无法发布导出目录", error)
            }
            recordOutcome(
                DiagnosticEvent.MAILBOX,
                mapOf(
                    "reason" to "export",
                    "result" to "ok",
                    "files" to plan.entries.size.toString(),
                    "bytes" to plan.totalBytes.toString(),
                    "count" to plan.skippedLinks.toString(),
                ),
            )
            return MailboxExportOutcome(
                entryCount = plan.entries.size,
                bytes = plan.totalBytes,
                tarName = RuntimeMailboxLayout.EXPORT_TAR_NAME,
                tarBytes = tarBytes,
                tarSha256 = tarSha256,
                manifestName = RuntimeMailboxLayout.EXPORT_MANIFEST_NAME,
                subdirectory = normalized,
                destinationDirectory = normalizedDestination,
                exportDirectoryName = bundleName,
                skippedLinks = plan.skippedLinks,
                skippedSpecial = plan.skippedSpecial,
            )
        } finally {
            synchronized(exportLock) {
                activeExports.remove(exportId)
                finishExportRecord(outputPath, record)
            }
        }
    }

    private fun exportRecords(output: Path): Path {
        val hash = MailboxDigest.hex(MessageDigest.getInstance("SHA-256").digest(output.toString().toByteArray(Charsets.UTF_8)))
        return stagingParent.toPath().resolve("mailbox-exports").resolve(hash)
    }

    private fun prepareExportStaging(staging: Path, record: Path, marker: String) {
        try {
            Files.createDirectories(record.parent)
            FileChannel.open(record, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE).use { channel ->
                val bytes = ByteBuffer.wrap(marker.toByteArray(Charsets.UTF_8))
                while (bytes.hasRemaining()) channel.write(bytes)
                channel.force(true)
            }
            Files.createDirectory(staging)
            try {
                writeTextAtomic(staging.resolve(EXPORT_OWNER_FILE).toFile(), marker)
            } catch (failure: RuntimeFailure) {
                MailboxTree.deleteQuietly(staging.resolve(EXPORT_OWNER_FILE))
                MailboxTree.deleteQuietly(staging)
                throw failure
            }
        } catch (error: IOException) {
            throw RuntimeFailure(MailboxCodes.FILESYSTEM_ERROR, "无法建立导出暂存目录", error)
        }
    }

    private fun cleanInterruptedExports(output: Path, records: Path) {
        if (!MailboxTree.isRealDirectory(records)) return
        try {
            Files.newDirectoryStream(records).use { entries ->
                entries.filter { record ->
                    val id = record.fileName.toString()
                    EXPORT_ID.matches(id) && id !in activeExports
                }.forEach { finishExportRecord(output, it) }
            }
        } catch (_: IOException) {
            // 下次进入同一目标时可重试清理。
        }
    }

    private fun finishExportRecord(output: Path, record: Path) {
        try {
            val token = readExportOwner(record) ?: return
            val id = record.fileName.toString()
            val staging = output.resolve(EXPORT_STAGING_PREFIX + id)
            val published = output.resolve(EXPORT_BUNDLE_PREFIX + id)
            if (MailboxTree.isRealDirectory(staging) && readExportOwner(staging.resolve(EXPORT_OWNER_FILE)) == token) {
                Files.newDirectoryStream(staging).use { entries ->
                    if (entries.any { it.fileName.toString() !in EXPORT_STAGING_FILES || !MailboxTree.isRealRegularFile(it) }) return
                }
                // 先清理归档产物，再清理所有权文件。删除失败时保留记录供下次重试。
                EXPORT_ARTIFACTS.forEach { Files.deleteIfExists(staging.resolve(it)) }
                Files.deleteIfExists(staging.resolve(EXPORT_OWNER_FILE))
                Files.deleteIfExists(staging)
            }
            if (MailboxTree.isRealDirectory(published) && readExportOwner(published.resolve(EXPORT_OWNER_FILE)) == token) {
                Files.deleteIfExists(published.resolve(EXPORT_OWNER_FILE))
            }
            Files.deleteIfExists(record)
        } catch (_: IOException) {
            // 清理失败不影响本次发布结果。
        }
    }

    private fun readExportOwner(file: Path): String? {
        if (!MailboxTree.isRealRegularFile(file)) return null
        val token = ByteArray(36)
        return try {
            DataInputStream(Files.newInputStream(file, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)).use { input ->
                input.readFully(token)
                if (input.read() == -1) token.toString(Charsets.UTF_8).takeIf(EXPORT_ID::matches) else null
            }
        } catch (_: EOFException) {
            null
        }
    }

    private fun requireWorkspace(): File {
        if (!MailboxTree.isRealDirectory(workspace.toPath())) {
            throw RuntimeFailure(MailboxCodes.WORKSPACE_UNAVAILABLE, "工作区不可用（运行时尚未安装）")
        }
        return workspace
    }

    private fun readTextBounded(file: File, maxBytes: Int): String {
        return try {
            Files.newInputStream(file.toPath(), StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)
                .use { input ->
                    val output = ByteArrayOutputStream()
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    while (true) {
                        val remaining = maxBytes - output.size()
                        val count = input.read(buffer, 0, minOf(buffer.size, remaining + 1))
                        if (count < 0) break
                        if (count > remaining) {
                            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "投递区清单或摘要文件超过大小上限")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toString(Charsets.UTF_8.name())
                }
        } catch (error: IOException) {
            throw RuntimeFailure(MailboxCodes.MANIFEST_INVALID, "无法读取投递区清单或摘要文件", error)
        }
    }

    private fun writeTextAtomic(file: File, text: String) {
        try {
            Files.newOutputStream(
                file.toPath(),
                StandardOpenOption.CREATE_NEW,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            ).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        } catch (error: IOException) {
            throw RuntimeFailure(MailboxCodes.FILESYSTEM_ERROR, "无法写出投递产物", error)
        }
    }

    private fun writeProbe(directory: File): Boolean {
        val probe = File(directory, "${MailboxInputSelection.PROBE_PREFIX}${UUID.randomUUID()}")
        return try {
            Files.newOutputStream(
                probe.toPath(),
                StandardOpenOption.CREATE_NEW,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            ).use { it.write(PROBE_BYTES) }
            true
        } catch (_: Throwable) {
            false
        } finally {
            probe.delete()
        }
    }

    private companion object {
        const val STAGING_PREFIX = "mailbox-staging-"
        const val EXPORT_STAGING_PREFIX = ".dsh-export-"
        const val EXPORT_BUNDLE_PREFIX = "dsh-workspace-"
        const val EXPORT_OWNER_FILE = ".dsh-export-owner"
        val EXPORT_ID = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
        val EXPORT_ARTIFACTS = setOf(
            RuntimeMailboxLayout.EXPORT_TAR_NAME,
            RuntimeMailboxLayout.EXPORT_MANIFEST_NAME,
            RuntimeMailboxLayout.EXPORT_SHA256_NAME,
        )
        val EXPORT_STAGING_FILES = EXPORT_ARTIFACTS + EXPORT_OWNER_FILE
        val importStagingLock = Any()
        val activeImports = mutableSetOf<Path>()
        val exportLock = Any()
        val activeExports = mutableSetOf<String>()
        val PROBE_BYTES = byteArrayOf('1'.code.toByte())
    }
}
