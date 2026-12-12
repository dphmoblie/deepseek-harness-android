package io.deepseekharness.mobile.runtime

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.file.Files
import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Keystore 密钥缺失或已失效时抛出的独立异常，用于向用户明确说明历史加密备份不可恢复。 */
internal class SnapshotKeyUnavailableException(
    message: String,
    cause: Throwable? = null,
) : IOException(message, cause)

internal class LegacySnapshotFileTooLargeException(cause: Throwable? = null) : IOException(cause)

/** 生产环境快照文件的加密边界；旧版（layout 1）明文快照仍可只读恢复。 */
internal class RuntimeSnapshotCipher(
    private val keyProvider: (createIfMissing: Boolean) -> SecretKey = ::androidKeyStoreSecretKey,
) : SnapshotCipher {

    override fun encrypt(source: File, destination: File, maxBytes: Long): Long {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        val key = keyProvider(true)
        val fileId = ByteArray(FILE_ID_BYTES).also(random::nextBytes)
        val block = ByteArray(BLOCK_BYTES)
        return Files.newInputStream(source.toPath()).use { input ->
            BufferedOutputStream(Files.newOutputStream(destination.toPath())).use { output ->
                output.write(CHUNKED_MAGIC)
                output.write(fileId)
                var index = 0
                var written = 0L
                while (true) {
                    val count = readUpTo(input, block)
                    requireSnapshotCapacity(count, maxBytes - written)
                    val last = count < BLOCK_BYTES
                    cipher.init(Cipher.ENCRYPT_MODE, key)
                    val iv = cipher.iv
                    if (iv.size != CHUNK_IV_BYTES) throw IOException("Unexpected GCM IV length")
                    cipher.updateAAD(chunkContext(fileId, index++, last))
                    output.write(iv)
                    output.write(cipher.doFinal(block, 0, count))
                    written += count
                    if (last) break
                }
                written
            }
        }
    }

    override fun decrypt(source: File, destination: File, requireEncrypted: Boolean) {
        try {
            BufferedInputStream(Files.newInputStream(source.toPath())).use { input ->
                BufferedOutputStream(Files.newOutputStream(destination.toPath())).use { output ->
                    if (!requireEncrypted) {
                        input.copyTo(output)
                    } else {
                        val size = Files.size(source.toPath())
                        val magic = readExactOrNull(input, MAGIC_BYTES)
                        when {
                            magic.contentEquals(LEGACY_MAGIC) -> decryptLegacy(input, output, size)
                            magic.contentEquals(CHUNKED_MAGIC) -> decryptChunks(input, output, size)
                            else -> throw IOException("Invalid snapshot header")
                        }
                    }
                }
            }
        } catch (error: InvalidKeyException) {
            throw SnapshotKeyUnavailableException("快照加密密钥已失效，已加密备份不可恢复", error)
        } catch (error: GeneralSecurityException) {
            throw IOException("无法解密备份文件", error)
        }
    }

    private fun decryptLegacy(input: InputStream, output: OutputStream, size: Long) {
        val iv = legacyIv(input) ?: throw IOException("Invalid legacy snapshot header")
        // Android 密钥库会在 GCM 认证完成前留存整份明文，保留旧格式的内存预算。
        if (legacyPlaintextBytes(size, iv) > Runtime.getRuntime().maxMemory() / 4) {
            throw LegacySnapshotFileTooLargeException()
        }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, keyProvider(false), GCMParameterSpec(GCM_TAG_BITS, iv))
        try {
            // 显式结束解密，确保旧版密文的认证异常也能交给恢复预检处理。
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                cipher.update(buffer, 0, count)?.let { output.write(it) }
            }
            output.write(cipher.doFinal())
        } catch (error: OutOfMemoryError) {
            throw LegacySnapshotFileTooLargeException(error)
        }
    }

    private fun decryptChunks(input: InputStream, output: OutputStream, size: Long) {
        val fileId = readExactOrNull(input, FILE_ID_BYTES) ?: throw IOException("Invalid snapshot header")
        var remaining = size - CHUNKED_HEADER_BYTES
        if (chunkedPlaintextBytes(remaining) < 0) throw IOException("Incomplete snapshot block")
        val key = keyProvider(false)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        var index = 0
        while (remaining > 0) {
            val frameBytes = minOf(remaining, FRAME_BYTES.toLong()).toInt()
            val iv = readExactOrNull(input, CHUNK_IV_BYTES) ?: throw IOException("Incomplete snapshot IV")
            val encrypted = readExactOrNull(input, frameBytes - CHUNK_IV_BYTES) ?: throw IOException("Incomplete snapshot block")
            remaining -= frameBytes
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.updateAAD(chunkContext(fileId, index++, remaining == 0L))
            output.write(cipher.doFinal(encrypted))
        }
        if (input.read() != -1) throw IOException("Unexpected snapshot data")
    }

    override fun plaintextBytes(file: File, requireEncrypted: Boolean): Long {
        val size = Files.size(file.toPath())
        if (!requireEncrypted) return size
        return Files.newInputStream(file.toPath()).use { input ->
            val magic = readExactOrNull(input, MAGIC_BYTES)
            when {
                magic.contentEquals(LEGACY_MAGIC) -> legacyIv(input)?.let { legacyPlaintextBytes(size, it) } ?: -1
                magic.contentEquals(CHUNKED_MAGIC) -> chunkedPlaintextBytes(size - CHUNKED_HEADER_BYTES)
                else -> -1
            }
        }
    }

    private fun legacyIv(input: InputStream): ByteArray? {
        val ivLength = input.read()
        return if (ivLength in MIN_IV_BYTES..MAX_IV_BYTES) readExactOrNull(input, ivLength) else null
    }

    private fun legacyPlaintextBytes(size: Long, iv: ByteArray): Long =
        (size - MAGIC_BYTES - 1 - iv.size - GCM_TAG_BYTES).coerceAtLeast(-1L)

    // An authenticated short final frame is mandatory, including an empty frame for exact multiples.
    private fun chunkedPlaintextBytes(frameBytes: Long): Long {
        val finalBytes = frameBytes % FRAME_BYTES - FRAME_OVERHEAD_BYTES
        return if (finalBytes < 0) -1 else frameBytes / FRAME_BYTES * BLOCK_BYTES + finalBytes
    }

    private fun chunkContext(fileId: ByteArray, index: Int, last: Boolean): ByteArray =
        ByteBuffer.allocate(FILE_ID_BYTES + Int.SIZE_BYTES + 1)
            .put(fileId)
            .putInt(index)
            .put(if (last) 1.toByte() else 0.toByte())
            .array()

    private fun readExactOrNull(input: InputStream, count: Int): ByteArray? {
        val buffer = ByteArray(count)
        return buffer.takeIf { readUpTo(input, it) == count }
    }

    private fun readUpTo(input: InputStream, buffer: ByteArray): Int {
        var offset = 0
        while (offset < buffer.size) {
            val read = input.read(buffer, offset, buffer.size - offset)
            if (read < 0) break
            offset += read
        }
        return offset
    }

    private companion object {
        val LEGACY_MAGIC = "DSH2".toByteArray(Charsets.US_ASCII)
        val CHUNKED_MAGIC = "DSH3".toByteArray(Charsets.US_ASCII)
        val random = SecureRandom()
        const val ANDROID_KEY_STORE = "AndroidKeyStore"
        const val KEY_ALIAS = "dsh-mobile-runtime-snapshots-v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_TAG_BITS = 128
        const val GCM_TAG_BYTES = 16
        const val MIN_IV_BYTES = 12
        const val MAX_IV_BYTES = 32
        const val BLOCK_BYTES = 1024 * 1024
        const val FILE_ID_BYTES = 16
        const val CHUNK_IV_BYTES = 12
        const val MAGIC_BYTES = 4
        const val CHUNKED_HEADER_BYTES = MAGIC_BYTES + FILE_ID_BYTES
        const val FRAME_OVERHEAD_BYTES = CHUNK_IV_BYTES + GCM_TAG_BYTES
        const val FRAME_BYTES = BLOCK_BYTES + FRAME_OVERHEAD_BYTES
        val KEY_LOCK = Any()

        fun androidKeyStoreSecretKey(createIfMissing: Boolean): SecretKey = synchronized(KEY_LOCK) {
            val keyStore = try {
                KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
            } catch (error: Exception) {
                throw SnapshotKeyUnavailableException("快照加密密钥库不可用，加密备份无法恢复", error)
            }
            val existing = try {
                keyStore.getKey(KEY_ALIAS, null) as? SecretKey
            } catch (error: Exception) {
                throw SnapshotKeyUnavailableException("快照加密密钥已失效，已加密备份不可恢复", error)
            }
            if (existing != null) return@synchronized existing
            if (!createIfMissing) {
                throw SnapshotKeyUnavailableException("快照加密密钥已丢失，已加密备份不可恢复")
            }
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE).apply {
                init(KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(true)
                    .build())
            }.generateKey()
        }
    }
}
