package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.channels.FileChannel
import java.nio.charset.CharacterCodingException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest

/** 协同收件区只接受单层 UTF-8 文本，已存在的收件不会被覆盖。 */
internal class CompanionInbox(private val root: Path) {
    fun available(): Boolean = Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)

    fun prepare() {
        Files.createDirectories(root)
    }

    fun receive(relativePath: String, content: String, expectedDigest: String): Receipt {
        if (!validFileName(relativePath)) {
            throw RuntimeFailure("PATH_INVALID", "协同收件仅支持一个安全的文本文件名")
        }
        if (content.length > MAX_BYTES || content.contains('\u0000')) {
            throw RuntimeFailure("REMOTE_FILE_TYPE_UNSUPPORTED", "协同收件仅支持不超过 64 KiB 的 UTF-8 文本")
        }
        val bytes = try {
            val encoded = Charsets.UTF_8.newEncoder().encode(CharBuffer.wrap(content))
            ByteArray(encoded.remaining()).also(encoded::get)
        } catch (error: CharacterCodingException) {
            throw RuntimeFailure("REMOTE_FILE_ENCODING_UNSUPPORTED", "协同收件必须是有效的 UTF-8 文本", error)
        }
        if (bytes.size > MAX_BYTES) throw RuntimeFailure("REMOTE_FILE_TOO_LARGE", "协同收件超过 64 KiB")
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        if (!DIGEST.matches(expectedDigest) || !digest.equals(expectedDigest, ignoreCase = true)) {
            throw RuntimeFailure("FILE_DIGEST_MISMATCH", "协同收件的摘要不匹配")
        }
        if (!available()) throw RuntimeFailure("WORKSPACE_DIRECTORY_UNAVAILABLE", "协同收件区不可用")

        try {
            val temporary = Files.createTempFile(root, ".incoming-", ".tmp")
            try {
                FileChannel.open(temporary, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { channel ->
                    val buffer = ByteBuffer.wrap(bytes)
                    while (buffer.hasRemaining()) channel.write(buffer)
                    channel.force(true)
                }
                val target = root.resolve(relativePath)
                // 收件区只有本进程写入。原子移动对同名文件的行为依赖文件系统，检查和发布须共用进程级锁。
                synchronized(PUBLISH_LOCK) {
                    if (!Files.notExists(target, LinkOption.NOFOLLOW_LINKS)) {
                        throw FileAlreadyExistsException(relativePath)
                    }
                    Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE)
                }
            } finally {
                runCatching { Files.deleteIfExists(temporary) }
            }
        } catch (error: FileAlreadyExistsException) {
            throw RuntimeFailure("FILE_ALREADY_EXISTS", "协同收件区已存在同名文件", error)
        } catch (error: IOException) {
            throw RuntimeFailure("WORKSPACE_WRITE_FAILED", "无法保存协同收件", error)
        } catch (error: UnsupportedOperationException) {
            throw RuntimeFailure("WORKSPACE_WRITE_FAILED", "当前文件系统无法安全保存协同收件", error)
        }
        return Receipt(bytes.size, digest)
    }

    data class Receipt(val bytes: Int, val sha256: String)

    companion object {
        fun validFileName(value: String): Boolean =
            FILE_NAME.matches(value) && !RESERVED_NAME.matches(value) && !value.contains("..") &&
                !value.equals("desktop.ini", ignoreCase = true) && value.toByteArray(Charsets.UTF_8).size <= 240

        private const val MAX_BYTES = 64 * 1024
        private val PUBLISH_LOCK = Any()
        private val FILE_NAME = Regex("^[\\p{L}\\p{N}][\\p{L}\\p{N} ._-]{0,95}\\.(txt|md|json|csv)$", RegexOption.IGNORE_CASE)
        private val RESERVED_NAME = Regex("^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\\..*$", RegexOption.IGNORE_CASE)
        private val DIGEST = Regex("^[a-fA-F0-9]{64}$")
    }
}
