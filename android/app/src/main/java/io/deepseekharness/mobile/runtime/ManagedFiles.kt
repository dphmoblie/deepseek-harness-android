package io.deepseekharness.mobile.runtime

import android.os.ParcelFileDescriptor
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.file.Files
import java.security.MessageDigest

/** 应用文件管理只接受逻辑根和相对路径。宿主根由原生侧确定。 */
internal class ManagedFiles(
    private val anchor: File,
    private val prefix: String,
    private val texts: DirectoryBrowseTexts,
    private val includeLinks: Boolean = false,
) {
    private val root = if (prefix.isEmpty()) anchor else RuntimeDirectoryBrowser.requireDirectory(anchor, prefix, texts)

    fun list(path: String?, cursor: String? = null): DirectorySnapshot {
        val directory = path?.takeIf(String::isNotEmpty)?.let { checkRelative(it) }
        return RuntimeDirectoryBrowser.managedSnapshot(root, directory, texts, cursor, includeLinks)
    }

    data class TextSnapshot(val text: String, val revision: String)

    private data class FileVersion(val identity: LongArray, val contents: ByteArray) {
        fun revision(): String {
            val identityBytes = ByteBuffer.allocate(identity.size * Long.SIZE_BYTES)
            identity.forEach { identityBytes.putLong(it) }
            val digest = MessageDigest.getInstance("SHA-256")
            digest.update(identityBytes.array())
            return digest.digest(contents).joinToString("") { "%02x".format(it) }
        }
    }

    fun readText(path: String): TextSnapshot {
        val version = readVersion(path)
        val text = try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(version.contents)).toString()
        } catch (error: CharacterCodingException) {
            throw RuntimeFailure("FILES_TEXT_UNSUPPORTED", "此文件不是可直接编辑的 UTF-8 文本，请使用替换文件", error)
        }
        if ('\u0000' in text) throw RuntimeFailure("FILES_TEXT_UNSUPPORTED", "此文件不是可直接编辑的 UTF-8 文本，请使用替换文件")
        return TextSnapshot(text, version.revision())
    }

    fun writeText(path: String, text: String, revision: String, cache: File) {
        if (!REVISION.matches(revision)) throw RuntimeFailure("FILES_TARGET_INVALID", "文件版本无效")
        if (text.length > MAX_TEXT_BYTES) throw textTooLarge()
        val contents = try {
            val encoded = Charsets.UTF_8.newEncoder().encode(java.nio.CharBuffer.wrap(text))
            ByteArray(encoded.remaining()).also { encoded.get(it) }
        } catch (error: CharacterCodingException) {
            throw RuntimeFailure("FILES_TEXT_UNSUPPORTED", "内容含有无效的 UTF-8 字符", error)
        }
        if (contents.size > MAX_TEXT_BYTES) throw textTooLarge()
        if ('\u0000' in text) throw RuntimeFailure("FILES_TEXT_UNSUPPORTED", "文本内容不能包含空字符")
        val version = readVersion(path)
        if (version.revision() != revision) throw conflict()
        val staged = stage(cache) { contents.inputStream() }
        try {
            replace(path, staged, version.identity)
        } finally {
            staged.delete()
        }
    }

    /** 文件选择器返回后重新确认父目录，防止选取期间运行时切换后写入另一个同名目录。 */
    internal fun directoryIdentity(path: String): Pair<Long, Long> {
        val relative = path.takeIf { it.isNotEmpty() }?.let(::checkRelative)
        val directory = RuntimeDirectoryBrowser.requireDirectory(root, relative, texts)
        val stat = android.system.Os.lstat(directory.absolutePath)
        if (!android.system.OsConstants.S_ISDIR(stat.st_mode)) throw conflict()
        return stat.st_dev to stat.st_ino
    }

    fun identity(path: String): LongArray = withRegularFile(path, ::fileIdentity)

    fun replace(path: String, staged: File, expectedIdentity: LongArray) {
        write("replace", path, upload = staged, expectedIdentity = expectedIdentity)
    }

    private fun readVersion(path: String): FileVersion = withRegularFile(path) { handle ->
        val before = fileIdentity(handle)
        if (before[IDENTITY_SIZE_INDEX] > MAX_TEXT_BYTES) throw textTooLarge()
        val contents = ByteArray(MAX_TEXT_BYTES + 1)
        var length = 0
        ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(handle.fileDescriptor)).use { stream ->
            while (length < contents.size) {
                val count = stream.read(contents, length, contents.size - length)
                if (count < 0) break
                length += count
            }
        }
        if (length > MAX_TEXT_BYTES) throw textTooLarge()
        if (!before.contentEquals(fileIdentity(handle))) throw conflict()
        FileVersion(before, contents.copyOf(length))
    }

    /** 读取和替换都从同一个原生目录锚出发，不通过符号链接读取宿主位置。 */
    private fun <T> withRegularFile(path: String, action: (ParcelFileDescriptor) -> T): T {
        val relative = checked(path)
        return try {
            libraryLoaded
            val descriptor = openNative(anchor.absolutePath.encodeToByteArray(), relative.encodeToByteArray())
            if (descriptor < 0) throw RuntimeFailure("FILES_ENTRY_UNAVAILABLE", "文件已移动、删除或不可访问")
            ParcelFileDescriptor.adoptFd(descriptor).use(action)
        } catch (error: LinkageError) {
            throw RuntimeFailure("FILES_ACTION_FAILED", "无法加载文件操作组件", error)
        } catch (error: IOException) {
            throw RuntimeFailure("FILES_ACTION_FAILED", "文件读取失败，请重新读取当前目录", error)
        }
    }

    private fun fileIdentity(handle: ParcelFileDescriptor): LongArray =
        identityNative(handle.fd) ?: throw RuntimeFailure("FILES_ENTRY_UNAVAILABLE", "无法核对文件状态")

    fun share(path: String, cache: File, session: File): File {
        val relative = checkRelative(path)
        val parent = RuntimeDirectoryBrowser.requireDirectory(root, relative.substringBeforeLast('/', "").ifEmpty { null }, texts)
        val entry = File(parent, relative.substringAfterLast('/'))
        if (!MailboxTree.isRealDirectory(entry.toPath())) {
            if (prefix.isEmpty()) {
                return RuntimeDirectoryBrowser.copyFileForSharing(root, relative, texts, cache, session, managedPath = true)
            }
            // 访客文件通过固定的描述符读取，避免目录在分享过程中被替换为链接。
            val output = Files.createTempDirectory(session.toPath(), "item-").resolve(entry.name).toFile()
            withRegularFile(relative) { source ->
                ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(source.fileDescriptor)).use { input ->
                    output.outputStream().use { target -> input.copyTo(target) }
                }
            }
            return output
        }
        // 文件夹用现有归档器打包。归档只收当前目录里的内容，并保留可安全表达的链接。
        val directory = Files.createTempDirectory(session.toPath(), "item-").toFile()
        val archive = File(directory, entry.name + ".tar")
        val plan = MailboxWorkspaceScanner().scan(entry.toPath(), null)
        MailboxArchiveWriter().write(entry.toPath(), plan, archive)
        return archive
    }

    fun write(action: String, path: String, target: String? = null, upload: File? = null, expectedIdentity: LongArray? = null) {
        val source = checked(path)
        val destination = target?.let(::checked)
        if (destination != null && (destination == source || destination.startsWith("$source/"))) {
            throw RuntimeFailure("FILES_TARGET_INVALID", "不能将项目放到自身或其子目录")
        }
        val result = try {
            libraryLoaded
            mutateNative(
                action.encodeToByteArray(),
                anchor.absolutePath.encodeToByteArray(),
                source.encodeToByteArray(),
                destination?.encodeToByteArray(),
                upload?.absolutePath?.encodeToByteArray(),
                expectedIdentity,
            )
        } catch (error: LinkageError) {
            throw RuntimeFailure("FILES_ACTION_FAILED", "无法加载文件操作组件", error)
        }
        when (result) {
            0 -> Unit
            1 -> throw RuntimeFailure("FILES_TARGET_EXISTS", "目标位置已有同名项目")
            2 -> throw RuntimeFailure("FILES_ENTRY_UNAVAILABLE", "文件或目录已移动、删除或不可访问")
            3 -> throw RuntimeFailure("FILES_NO_SPACE", "设备存储空间不足")
            5 -> throw conflict()
            else -> throw RuntimeFailure("FILES_ACTION_FAILED", "文件操作失败，请重新读取当前目录")
        }
    }

    private fun checked(path: String): String {
        return listOf(prefix, checkRelative(path)).filter { it.isNotEmpty() }.joinToString("/")
    }

    private fun checkRelative(path: String): String {
        val relative = requirePath(path)
        if (relative.split('/').any { !texts.nameFilter(it) }) {
            throw RuntimeFailure("FILES_TARGET_INVALID", "此文件名由应用保留")
        }
        return relative
    }

    private external fun openNative(anchor: ByteArray, source: ByteArray): Int

    private external fun identityNative(descriptor: Int): LongArray?

    private external fun mutateNative(
        action: ByteArray,
        anchor: ByteArray,
        source: ByteArray,
        destination: ByteArray?,
        upload: ByteArray?,
        expectedIdentity: LongArray?,
    ): Int

    companion object {
        const val IDENTITY_FIELDS = 7
        // 与原生文件身份布局同步，Android 8.0 通过 fstat 也可取得纳秒精度。
        private const val IDENTITY_SIZE_INDEX = 2
        private val libraryLoaded by lazy { System.loadLibrary("dsh_pty") }
        private const val MAX_TEXT_BYTES = 1024 * 1024
        private val REVISION = Regex("[0-9a-f]{64}")

        fun isName(name: String): Boolean = name.isNotEmpty() && name != "." && name != ".." &&
            name.length <= 255 && name.encodeToByteArray().size <= 255 && !name.startsWith(".dsh-file-tmp-") &&
            !name.any { it == '/' || it == '\\' || it == '\u0000' || it == '\r' || it == '\n' }

        fun requirePath(path: String): String {
            if (path.isEmpty() || path.length > 4095 || path.encodeToByteArray().size > 4095 ||
                !path.split('/').all(::isName)
            ) throw RuntimeFailure("FILES_TARGET_INVALID", "文件路径无效")
            return path
        }

        fun isCursor(cursor: String): Boolean = (cursor.startsWith("0:") || cursor.startsWith("1:")) &&
            isName(cursor.substring(2))

        private fun conflict() = RuntimeFailure("FILES_CONFLICT", "原文件已在其他位置修改，请重新读取后再保存")

        private fun textTooLarge() = RuntimeFailure("FILES_TEXT_TOO_LARGE", "文本超过 1 MiB，请使用替换文件")

        fun shareSession(cache: File): File {
            val base = File(cache, "external-share")
            if ((!base.isDirectory && !base.mkdirs()) || Files.isSymbolicLink(base.toPath())) {
                throw RuntimeFailure("FILES_ACTION_FAILED", "无法准备文件分享目录")
            }
            val cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000
            base.listFiles()?.filter {
                it.name.startsWith("session-") && !Files.isSymbolicLink(it.toPath()) && it.lastModified() < cutoff
            }?.forEach { it.deleteRecursively() }
            return Files.createTempDirectory(base.toPath(), "session-").toFile()
        }

        /** 上传先在应用私有暂存区流式接收，磁盘写入失败时清理半成品。 */
        fun stage(
            directory: File,
            onBytesCopied: ((Long) -> Unit)? = null,
            open: () -> java.io.InputStream?,
        ): File {
            val pending = Files.createTempFile(directory.toPath(), "dsh-upload-", ".tmp").toFile()
            try {
                val input = open() ?: throw IOException("系统未返回文件内容")
                input.use { stream ->
                    pending.outputStream().use { out ->
                        val buffer = ByteArray(32 * 1024)
                        var copied = 0L
                        while (true) {
                            val read = stream.read(buffer)
                            if (read < 0) break
                            out.write(buffer, 0, read)
                            copied += read
                            onBytesCopied?.invoke(copied)
                        }
                    }
                }
                return pending
            } catch (error: Exception) {
                pending.delete()
                throw RuntimeFailure("FILES_UPLOAD_FAILED", "无法读取或暂存所选文件", error)
            }
        }
    }
}
