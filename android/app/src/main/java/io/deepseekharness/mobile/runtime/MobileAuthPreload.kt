package io.deepseekharness.mobile.runtime

import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.nio.channels.FileChannel
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.PosixFilePermissions

/**
 * 把 APK 内的认证预载脚本刷新到**已安装**运行时的固定路径。
 *
 * 运行时可以独立于 APK 安装、切换和回退。只更新 APK 里的预载不会影响设备上已经解压的
 * rootfs；而旧预载把 dsh 令牌的发现完全押在 stdout 截获上，一旦插件日志先打印了带
 * `token=` 的地址，就会把外置浏览器送到 dsh 的 401 页。因此每次启动前都把 APK 里的
 * 预载原子替换到当前运行时，保证宿主侧修复不依赖用户先重装/升级运行环境。
 *
 * 同样刷新设备插件支持模块，使已安装 rootfs 可使用新版任务信号和协同面板。
 * 常规刷新限定在下列固定路径，启动兼容补丁仅处理摘要精确匹配的旧版启动模块和预览说明客户端。
 * 运行时清单、摘要和 rootfs 链接由运行时管理器维护。
 * 目标必须是普通文件；临时文件与目标同目录，写入并 fsync 后再原子替换。
 */
internal object MobileAuthPreload {
    const val ASSET_PATH = "support/mobile-auth-preload.cjs"
    const val GUEST_PATH = "/usr/local/lib/dsh-mobile-auth.cjs"
    const val TURN_SIGNAL_ASSET_PATH = "support/mobile-turn-signal.js"
    const val TURN_SIGNAL_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/turn-signal.js"
    const val PTY_GUARD_ASSET_PATH = "support/mobile-pty-guard.js"
    const val PTY_GUARD_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/pty-guard.js"
    const val SESSION_ERROR_REPORTER_ASSET_PATH = "support/mobile-session-error-reporter.js"
    const val SESSION_ERROR_REPORTER_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/session-error-reporter.js"
    const val DEVICE_PLUGIN_INDEX_ASSET_PATH = "support/mobile-shizuku-index.js"
    const val DEVICE_PLUGIN_INDEX_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/index.js"
    const val DEVICE_PLUGIN_PACKAGE_ASSET_PATH = "support/mobile-shizuku-package.json"
    const val DEVICE_PLUGIN_PACKAGE_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/package.json"
    const val COMPANION_HANDOFF_ASSET_PATH = "support/mobile-companion-handoff.mjs"
    const val COMPANION_HANDOFF_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/companion-handoff.mjs"
    const val COMPANION_GATEWAY_ASSET_PATH = "support/mobile-companion-gateway.mjs"
    const val COMPANION_GATEWAY_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/companion-gateway.mjs"
    const val COMPANION_HOST_ASSET_PATH = "support/host.mjs"
    const val COMPANION_HOST_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/host.mjs"
    const val COMPANION_RPC_ASSET_PATH = "support/rpc.mjs"
    const val COMPANION_RPC_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/rpc.mjs"
    const val COMPANION_SESSIONS_ASSET_PATH = "support/sessions.mjs"
    const val COMPANION_SESSIONS_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/sessions.mjs"
    const val COMPANION_SHELL_ASSET_PATH = "support/shell.mjs"
    const val COMPANION_SHELL_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/shell.mjs"
    const val COMPANION_WORKSPACES_ASSET_PATH = "support/workspaces.mjs"
    const val COMPANION_WORKSPACES_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/workspaces.mjs"
    const val COMPANION_CLIENT_ASSET_PATH = "support/mobile-companion-client.js"
    const val COMPANION_CLIENT_GUEST_PATH = "/opt/dsh/plugins/dsh-mobile-shizuku/lib/companion-client.js"

    const val DSH_APP_BOOT_COMPAT_ASSET_PATH = "support/dsh-app-boot-patched.js"
    private const val OLD_BOOT_BYTES = 227100
    private const val OLD_BOOT_SHA = "a8d2138bb274bd982079df14a615f6c0d5d7589c9faeae81973128a72293b6de"

    /** 旧包通过 pnpm 的固定别名定位，仅接受当前运行时内该版本的原版 index.js。 */
    fun installDshAppBootCompat(
        root: File,
        originalBytes: Int = OLD_BOOT_BYTES,
        originalSha256: String = OLD_BOOT_SHA,
        openAsset: () -> InputStream,
    ) {
        val current = root.toPath().toRealPath()
        val store = current.resolve("opt/dsh/node_modules/.pnpm")
        val alias = store.resolve("node_modules/@deepseek-ai/dsh-app-boot")
        // 浅层依赖布局已在打包时应用补丁，没有旧版 pnpm 别名。
        if (!Files.isSymbolicLink(alias)) return
        if (store.toRealPath() != store) return
        val packageDir = alias.toRealPath()
        if (!packageDir.startsWith(store) || !packageDir.endsWith("node_modules/@deepseek-ai/dsh-app-boot")) return
        val target = packageDir.resolve("lib/index.js")
        if (target.toRealPath() != target || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS) ||
            Files.size(target) != originalBytes.toLong()) return
        val metadata = packageDir.resolve("package.json")
        if (!Files.isRegularFile(metadata, LinkOption.NOFOLLOW_LINKS) || Files.size(metadata) !in 1..65536L) return
        val pkg = JSONObject(metadata.toFile().readText())
        if (pkg.optString("name") != "@deepseek-ai/dsh-app-boot" || pkg.optString("version") != "0.2.2-rc.5") return
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        Files.newInputStream(target, LinkOption.NOFOLLOW_LINKS).use { input ->
            val bytes = ByteArray(originalBytes)
            java.io.DataInputStream(input).readFully(bytes)
            if (input.read() != -1) return
            digest.update(bytes)
        }
        if (digest.digest().joinToString("") { "%02x".format(it) } != originalSha256) return
        val description = "dsh-app-boot 兼容补丁"
        replaceAtomically(target, readAssetBytes(description, openAsset), description)
    }

    const val WELCOME_SAVE_ASSET_PATH = "support/harness-welcome-save.js"

    /** 只修补 0.4.9 内置客户端原件。不同版本、自定义内容、符号链接一律不改。 */
    fun installWelcomeSaveCompat(
        root: File,
        originalBytes: Int = 321963,
        originalSha256: String = "4eceaf56819e41aeae863138f2f74086d2f2515810bf815a1de2dc80ef5d8c6f",
        openAsset: () -> InputStream,
    ) {
        val guest = "/opt/dsh/node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js"
        val target = checkedTarget(root, guest, "预览版说明")
        if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS) || Files.size(target) != originalBytes.toLong()) return
        val bytes = ByteArray(originalBytes)
        Files.newInputStream(target, LinkOption.NOFOLLOW_LINKS).use { input ->
            java.io.DataInputStream(input).readFully(bytes)
            if (input.read() != -1) return
        }
        val sha = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
        if (sha.joinToString("") { "%02x".format(it) } != originalSha256) return
        val source = bytes.toString(Charsets.UTF_8)
        val before = """try {
        await this.scope.set(WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_VERSION);
      } finally {
        this.saving = false;
      }""".replace("\r\n", "\n")
        if (!source.contains(before) || source.indexOf(before) != source.lastIndexOf(before)) return
        val helper = readAssetBytes("预览版说明", openAsset).toString(Charsets.UTF_8).trim()
        require(helper.contains("async function dshSaveWelcomeNotice()"))
        val updated = source.replaceFirst(before, "$helper\nif (!await dshSaveWelcomeNotice.call(this)) return false;")
        replaceAtomically(target, updated.toByteArray(Charsets.UTF_8), "预览版说明")
    }

    private const val MAX_BYTES = 256 * 1024
    private const val BUFFER_BYTES = 16 * 1024

    fun install(root: File, openAsset: () -> InputStream) {
        install(root, GUEST_PATH, "认证预载", openAsset)
    }

    // 先更新依赖，最后才发布指向新模块的入口和清单。每个诊断码均来自固定表。
    private data class PluginAsset(val asset: String, val guest: String, val reason: String)
    private val pluginAssets = listOf(
        PluginAsset(TURN_SIGNAL_ASSET_PATH, TURN_SIGNAL_GUEST_PATH, "turn-signal"),
        PluginAsset(PTY_GUARD_ASSET_PATH, PTY_GUARD_GUEST_PATH, "pty-guard"),
        PluginAsset(SESSION_ERROR_REPORTER_ASSET_PATH, SESSION_ERROR_REPORTER_GUEST_PATH, "session-error-reporter"),
        PluginAsset(COMPANION_HANDOFF_ASSET_PATH, COMPANION_HANDOFF_GUEST_PATH, "companion-handoff"),
        PluginAsset(COMPANION_RPC_ASSET_PATH, COMPANION_RPC_GUEST_PATH, "companion-rpc"),
        PluginAsset(COMPANION_SESSIONS_ASSET_PATH, COMPANION_SESSIONS_GUEST_PATH, "companion-sessions"),
        PluginAsset(COMPANION_WORKSPACES_ASSET_PATH, COMPANION_WORKSPACES_GUEST_PATH, "companion-workspaces"),
        PluginAsset(COMPANION_SHELL_ASSET_PATH, COMPANION_SHELL_GUEST_PATH, "companion-shell"),
        PluginAsset(COMPANION_HOST_ASSET_PATH, COMPANION_HOST_GUEST_PATH, "companion-host"),
        PluginAsset(COMPANION_GATEWAY_ASSET_PATH, COMPANION_GATEWAY_GUEST_PATH, "companion-gateway"),
        PluginAsset(COMPANION_CLIENT_ASSET_PATH, COMPANION_CLIENT_GUEST_PATH, "companion-client"),
        PluginAsset(DEVICE_PLUGIN_INDEX_ASSET_PATH, DEVICE_PLUGIN_INDEX_GUEST_PATH, "device-plugin-index"),
        PluginAsset(DEVICE_PLUGIN_PACKAGE_ASSET_PATH, DEVICE_PLUGIN_PACKAGE_GUEST_PATH, "device-plugin-package"),
    )
    private data class Change(val item: PluginAsset, val content: ByteArray, val previous: ByteArray?)

    /** 所有资源和目标先过校验。可恢复的写入失败按逆序恢复旧模块，避免发布不完整的面板。 */
    @Synchronized
    fun refreshDevicePlugin(root: File, openAsset: (String) -> InputStream, onFailure: (String) -> Unit) {
        val changes = mutableListOf<Change>()
        var complete = true
        for (item in pluginAssets) {
            try {
                val target = checkedTarget(root, item.guest, "设备插件")
                val content = readAssetBytes("设备插件") { openAsset(item.asset) }
                if (content.isEmpty()) throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "设备插件资源为空")
                val previous = if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
                    val size = Files.size(target)
                    if (size == content.size.toLong()) {
                        val existing = Files.readAllBytes(target)
                        if (content.contentEquals(existing)) continue
                        existing
                    } else {
                        readAssetBytes("原设备插件") { Files.newInputStream(target, LinkOption.NOFOLLOW_LINKS) }
                    }
                } else null
                if (!content.contentEquals(previous)) changes += Change(item, content, previous)
            } catch (_: RuntimeFailure) {
                complete = false
                onFailure(item.reason)
            }
        }
        if (!complete) return
        for ((index, change) in changes.withIndex()) {
            try {
                replaceAtomically(checkedTarget(root, change.item.guest, "设备插件"), change.content, "设备插件")
            } catch (_: RuntimeFailure) {
                onFailure(change.item.reason)
                // 无法恢复时由启动流程报错，下一次启动会重新检查全部固定文件。
                for (prior in changes.take(index).asReversed()) {
                    val target = checkedTarget(root, prior.item.guest, "设备插件")
                    if (prior.previous == null) Files.deleteIfExists(target)
                    else replaceAtomically(target, prior.previous, "原设备插件")
                }
                return
            }
        }
    }

    private fun checkedTarget(root: File, guestPath: String, description: String): Path {
        val relative = guestPath.removePrefix("/").split('/')
        var directory = root
        for (part in relative.dropLast(1)) {
            directory = File(directory, part)
            if (!Files.isDirectory(directory.toPath(), LinkOption.NOFOLLOW_LINKS)) {
                throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "运行时${description}目录无效")
            }
        }

        val target = File(directory, relative.last())
        val targetPath = target.toPath()
        if (Files.exists(targetPath, LinkOption.NOFOLLOW_LINKS) &&
            !Files.isRegularFile(targetPath, LinkOption.NOFOLLOW_LINKS)) {
            throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "运行时${description}目标不是普通文件")
        }

        return targetPath
    }

    private fun install(root: File, guestPath: String, description: String, openAsset: () -> InputStream) {
        val targetPath = checkedTarget(root, guestPath, description)
        val content = readAssetBytes(description, openAsset)
        if (hasSameContent(targetPath, content)) {
            runCatching {
                Files.setPosixFilePermissions(targetPath, PosixFilePermissions.fromString("rw-r--r--"))
            }
            return
        }

        replaceAtomically(targetPath, content, description)
    }

    private fun replaceAtomically(targetPath: Path, content: ByteArray, description: String) {
        val pending = try {
            Files.createTempFile(targetPath.parent, ".dsh-mobile-support.", ".tmp")
        } catch (error: Throwable) {
            throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "无法创建运行时${description}临时文件", error)
        }

        try {
            Files.newOutputStream(pending, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING)
                .use { output ->
                    output.write(content)
                    output.flush()
                }
            FileChannel.open(pending, StandardOpenOption.WRITE).use { it.force(true) }
            // 0600 也足够同 UID 的访客读取；尽力恢复 0644，保持与 rootfs 原件一致。
            runCatching {
                Files.setPosixFilePermissions(pending, PosixFilePermissions.fromString("rw-r--r--"))
            }
            try {
                Files.move(pending, targetPath, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(pending, targetPath, StandardCopyOption.REPLACE_EXISTING)
            }
        } catch (error: Throwable) {
            if (error is RuntimeFailure) throw error
            throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "无法更新运行时${description}", error)
        } finally {
            runCatching { Files.deleteIfExists(pending) }
        }
    }

    private fun readAssetBytes(description: String, openAsset: () -> InputStream): ByteArray = try {
        openAsset().use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(BUFFER_BYTES)
            var total = 0
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > MAX_BYTES) {
                    throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "运行时${description}超过大小上限")
                }
                output.write(buffer, 0, read)
            }
            output.toByteArray()
        }
    } catch (error: Throwable) {
        if (error is RuntimeFailure) throw error
        throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "无法更新运行时${description}", error)
    }

    private fun hasSameContent(targetPath: java.nio.file.Path, expected: ByteArray): Boolean = try {
        Files.isRegularFile(targetPath, LinkOption.NOFOLLOW_LINKS) &&
            Files.size(targetPath) == expected.size.toLong() &&
            Files.readAllBytes(targetPath).contentEquals(expected)
    } catch (_: Throwable) {
        false
    }
}
