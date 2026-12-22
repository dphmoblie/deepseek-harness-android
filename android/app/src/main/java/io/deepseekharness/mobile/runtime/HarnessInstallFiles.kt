package io.deepseekharness.mobile.runtime

import java.io.Closeable
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream
import java.net.InetAddress
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest

/**
 * 仅在安装事务内把 npm 暂存区绑定给访客，不挂载整个 Android 缓存。
 * 生命周期锁保证同一时间只有一次安装。普通启动和切换版本不创建这些文件。
 */
internal class HarnessInstallFiles(
    cacheDir: File,
    private val cleanup: RuntimeResidueCleanup = RuntimeResidueCleanup(),
) : Closeable {
    private val parent = File(cacheDir, RuntimeCacheEntries.PROOT_TMP)
    private val input = File(parent, "harness-npm")
    private var hosts: File? = null
    private var prepared = false
    var installed = false
    var lockDigest = "-"
        private set

    fun prepare(entry: HarnessPackageCatalog.Entry, address: InetAddress?, openAsset: (String) -> InputStream) {
        val version = HarnessPackageCatalog.requireVersion(entry.version)
        for (dir in listOf(parent, input)) {
            if (!Files.isDirectory(dir.toPath(), LinkOption.NOFOLLOW_LINKS) && !dir.mkdir() &&
                !Files.isDirectory(dir.toPath(), LinkOption.NOFOLLOW_LINKS)
            ) throw RuntimeFailure("HARNESS_PATH_INVALID", "安装缓存目录不可用")
        }
        prepared = true
        RuntimeDns.npmHosts(address)?.let { bytes ->
            hosts = writePrivateTemp(parent, bytes.inputStream())
        }
        val stream = try {
            openAsset("support/harness-locks/$version.json")
        } catch (_: FileNotFoundException) {
            return // 没有随 APK 收录的新版本走在线解析，绝不信任旧事务留下的锁。
        }
        val digest = MessageDigest.getInstance("SHA-256")
        val pending = stream.use { writePrivateTemp(input, it, digest) }
        try {
            Files.move(pending.toPath(), File(input, "lock.json").toPath(), StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING)
        } finally {
            pending.delete()
        }
        lockDigest = digest.digest().joinToString("") { "%02x".format(it) }
    }

    fun mounts(base: List<ProotBindMount>): List<ProotBindMount> {
        check(prepared)
        val override = hosts
        return base.map { mount ->
            if (override != null && mount.target == "/etc/hosts") mount.copy(source = override.absolutePath) else mount
        } + ProotBindMount(input.absolutePath, GUEST_PATH)
    }

    override fun close() {
        hosts?.delete()
        if (!prepared || !Files.isDirectory(parent.toPath(), LinkOption.NOFOLLOW_LINKS) ||
            !Files.isDirectory(input.toPath(), LinkOption.NOFOLLOW_LINKS)) return
        File(input, "lock.json").delete()
        // 下载被中断时保留已校验归档供下次 npm ci 使用。成功、超预算或手动清理运行时缓存后释放。
        val clear = installed || RuntimeResidueSizing.of(input).let { it.truncated || it.bytes > 512L * 1024 * 1024 }
        if (clear) cleanup.delete(input, parent)
    }

    private fun writePrivateTemp(directory: File, source: InputStream, digest: MessageDigest? = null): File {
        // createTempFile 在 Android/Linux 上仅给所有者读写权限，写入时拒绝跟随链接。
        val file = Files.createTempFile(directory.toPath(), ".npm-", ".tmp")
        try {
            // 流式投递，限制解压后的大小。摘要只覆盖这次实际写入的字节。
            Files.newOutputStream(file, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { output ->
                val buffer = ByteArray(8192)
                var size = 0
                while (true) {
                    val n = source.read(buffer)
                    if (n < 0) break
                    size += n
                    if (n == 0 || size > 8 * 1024 * 1024) throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "安装文件大小无效")
                    output.write(buffer, 0, n)
                    digest?.update(buffer, 0, n)
                }
                if (size == 0) throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "安装文件为空")
            }
            return file.toFile()
        } catch (error: Exception) {
            file.toFile().delete()
            throw error
        }
    }

    companion object {
        const val GUEST_PATH = "/root/.dsh-mobile/npm-install"
    }
}
