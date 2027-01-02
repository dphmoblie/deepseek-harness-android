package io.deepseekharness.mobile.runtime

import android.content.Context
import android.system.Os
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardOpenOption.READ
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** 宿主核对安装树和配置档。缺少本机库、链接越界、目录过大时禁用加速，不影响正常启动。 */
internal object ModuleInventory {
    private val loaded by lazy { System.loadLibrary("dsh_pty") }
    private external fun updateNative(root: ByteArray, digest: MessageDigest): Boolean

    fun fingerprint(root: File, profileKey: String): String? {
        loaded
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update("modules-v1:$profileKey".toByteArray())
        val base = root.toPath().toRealPath()
        for (path in listOf("opt/node/bin/node", "usr/local/bin/dsh", "usr/local/lib/dsh-mobile-auth.cjs",
            "root/.dsh/profiles/web/package.json", "root/.dsh-mobile/plugin-manager/${PluginInstallLock.FILE_NAME}")) {
            val file = base.resolve(path)
            if (!Files.isRegularFile(file, NOFOLLOW_LINKS) || file.toRealPath() != file) return null
            val stat = Os.lstat(file.toString())
            if (path == "opt/node/bin/node") {
                digest.update("|${stat.st_dev}:${stat.st_ino}:${stat.st_size}:${stat.st_ctime}:${stat.st_mtime}".toByteArray())
            } else {
                // 认证预载每次都会校正权限，不能把 chmod 造成的时间变化误判为脚本变化。
                val content = readBounded(file, 256 * 1024) ?: return null
                digest.update(MessageDigest.getInstance("SHA-256").digest(content))
            }
        }
        if (!updateNative(base.toString().toByteArray(), digest)) return null
        return digest.digest().hexDigest()
    }
}

private fun readBounded(file: java.nio.file.Path, limit: Int): ByteArray? {
    FileChannel.open(file, READ, NOFOLLOW_LINKS).use { channel ->
        val size = channel.size()
        if (size !in 1L..limit.toLong()) return null
        val bytes = ByteBuffer.allocate(size.toInt())
        while (bytes.hasRemaining()) if (channel.read(bytes) <= 0) return null
        return bytes.array()
    }
}

private fun ByteArray.hexDigest(): String = joinToString("") { "%02x".format(it.toInt() and 255) }

/**
 * 访客文件只是候选。宿主单独保存上次完整启动认可的指纹和文件摘要，启动前先消费凭证，
 * 失败、取消或中断均不会留下可重放凭证。新表必须由本次启动签发，且学习前后安装树一致。
 */
internal class RuntimeModuleCache(
    private val read: () -> String?,
    private val save: (String?) -> Boolean,
    private val fingerprint: () -> String?,
    private val candidate: () -> ByteArray?,
) {
    private var generation: String? = null
    private var expected: String? = null

    fun prepare(eligible: Boolean, verified: Boolean): String? {
        // 无论哪个环节中断，都不允许使用上一次准备留下的授权。
        generation = null
        expected = null
        val previous = try {
            read()
        } catch (_: Exception) {
            runCatching { save(null) }
            return null
        }
        if (previous != null && !runCatching { save(null) }.getOrDefault(false)) return null
        if (!eligible) return null
        val current = fingerprint() ?: return null
        generation = current
        expected = previous?.removePrefix("$current:")?.takeIf { verified && previous.startsWith("$current:") && SHA.matches(it) }
        return expected ?: "record"
    }

    /** 只由进入 RUNNING 的同一次启动调用。返回值为诊断枚举，不记录摘要、路径或凭据。 */
    fun confirm(password: String): String {
        val current = generation ?: return "disabled"
        generation = null
        val bytes = candidate() ?: return "miss"
        if (bytes.size !in 66..LIMIT || bytes[64] != 10.toByte()) return "miss"
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes).hexDigest()
        val reused = hash == expected
        if (!reused) {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(password.toByteArray(Charsets.US_ASCII), "HmacSHA256"))
            mac.update("dsh-module-cache-v1\u0000".toByteArray())
            mac.update(bytes, 65, bytes.size - 65)
            if (!MessageDigest.isEqual(mac.doFinal().hexDigest().toByteArray(), bytes.copyOf(64)) ||
                fingerprint() != current) return "miss"
        }
        if (!save("$current:$hash")) return "miss"
        return if (reused) "verified" else "recorded"
    }

    data class PrefetchedInventory(
        val eligible: Boolean,
        val fingerprintComputed: Boolean,
        val fingerprint: String?,
    )

    companion object {
        private const val KEY = "validated"
        private const val LIMIT = 2 * 1024 * 1024
        private val SHA = Regex("[0-9a-f]{64}")
        private fun prefs(context: Context) = context.getSharedPreferences("module_resolution_v1", Context.MODE_PRIVATE)

        // 删除失败也要让本进程中的其他解析器停止信任旧凭证，直至新表持久化成功。
        @Volatile private var invalidated = false

        fun invalidate(context: Context) {
            invalidated = true
            runCatching { prefs(context).edit().remove(KEY).commit() }
        }

        fun begin(
            context: Context,
            store: RuntimeStore,
            key: String,
            bundled: Boolean,
            verified: Boolean,
            precomputedBundledEligible: Boolean? = null,
            precomputedInventory: PrefetchedInventory? = null,
        ): Pair<RuntimeModuleCache, String>? {
            val prefs = prefs(context)
            val root = store.currentRoot
            var initialComputed = precomputedInventory?.fingerprintComputed == true
            var initialFingerprint = precomputedInventory?.fingerprint
            val cache = RuntimeModuleCache(
                read = { prefs.getString(KEY, null) },
                save = { value ->
                    invalidated = true
                    val saved = prefs.edit().putString(KEY, value).commit()
                    if (saved && value != null) invalidated = false
                    saved
                },
                fingerprint = {
                    if (initialComputed) {
                        initialComputed = false
                        val value = initialFingerprint
                        initialFingerprint = null
                        value
                    } else {
                        ModuleInventory.fingerprint(root, key)
                    }
                },
                candidate = { readCandidate(root) },
            )
            val manifest = store.installedManifest()
            // 独立 Harness、第三方插件、恢复未完成或账本不符，均使用原解析器。
            val eligible = bundled && manifest != null && (precomputedBundledEligible ?: (BundledPluginInventory.verifiedCount(root, manifest) {
                context.assets.open("support/mobile-profile.example.json").bufferedReader().use {
                    RuntimeManifest.readBundleNames(JSONObject(it.readText()))
                }
            } != null))
            val mode = cache.prepare(eligible, verified && !invalidated) ?: return null
            return cache to mode
        }

        /** 纯只读预计算当前运行时的内置插件合规性与模块树指纹，不消费或修改已存缓存令牌。 */
        fun prefetchFingerprint(
            context: Context,
            store: RuntimeStore,
            key: String,
            bundledPluginsVerified: Boolean? = null,
        ): PrefetchedInventory {
            val manifest = store.installedManifest()
                ?: return PrefetchedInventory(eligible = false, fingerprintComputed = true, fingerprint = null)
            val root = store.currentRoot
            val eligible = bundledPluginsVerified ?: (BundledPluginInventory.verifiedCount(root, manifest) {
                context.assets.open("support/mobile-profile.example.json").bufferedReader().use {
                    RuntimeManifest.readBundleNames(JSONObject(it.readText()))
                }
            } != null)
            if (!eligible) return PrefetchedInventory(eligible = false, fingerprintComputed = true, fingerprint = null)
            return PrefetchedInventory(eligible = true, fingerprintComputed = true, fingerprint = ModuleInventory.fingerprint(root, key))
        }

        internal fun readCandidate(root: File): ByteArray? {
            val base = root.toPath().toRealPath()
            val file = base.resolve("usr/local/lib/.dsh-module-cache-v1")
            if (!Files.isRegularFile(file, NOFOLLOW_LINKS) || file.toRealPath() != file) return null
            return readBounded(file, LIMIT)
        }
    }
}
