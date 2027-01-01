package io.deepseekharness.mobile.runtime

import java.nio.ByteBuffer
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.READ
import java.nio.file.StandardOpenOption.WRITE

/** 只为独立实验包的 741 内置 Harness 启用；不探测设备权限，不扫描依赖目录。 */
internal object PluginLinkPrototype {
    const val PACKAGE = "io.deepseekharness.mobile.pluginlab"
    const val SNAPSHOT_FLAG = "--snapshot-links"
    private const val ARCHIVE = "27f7878ecb8052a8f9398578141bb5ddb3f3b6dcd488bc055ffc82d0277e1dda"
    private const val WORKSPACE = "/root/.dsh/profiles/web/pnpm-workspace.yaml"
    private const val ORIGINAL = "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n"
    private const val EXTRA = "\npackageImportMethod: copy\nstoreDir: /root/.local/share/pnpm/store\n"

    fun enabled(packageName: String, version: String?, digest: String?, bundled: Boolean): Boolean =
        packageName == PACKAGE && version == "0.4.7-mobile-741" && digest == ARCHIVE && bundled

    // 只接受固定长度、逐字节匹配的普通文件，避免读取已有的大配置或跟随链接。
    private fun matches(file: Path, expected: ByteArray): Boolean {
        if (!Files.isRegularFile(file, NOFOLLOW_LINKS)) return false
        return Files.newByteChannel(file, READ, NOFOLLOW_LINKS).use { channel ->
            if (channel.size() != expected.size.toLong()) return false
            val buffer = ByteBuffer.allocate(expected.size)
            while (buffer.hasRemaining()) if (channel.read(buffer) <= 0) return false
            buffer.array().contentEquals(expected) && channel.size() == expected.size.toLong()
        }
    }

    /**
     * 给本次服务进程树绑定一份私有副本。源文件放在访客根之外，终端、独立版和原工作区不改动。
     * 如遇自定义配置、异常路径或不支持原子投递的文件系统，保留 pnpm 原行为，不阻止启动。
     */
    fun workspaceMount(currentRoot: Path): ProotBindMount? {
        return try {
            if (!Files.isDirectory(currentRoot, NOFOLLOW_LINKS)) return null
            val root = currentRoot.toRealPath()
            val workspace = root.resolve(WORKSPACE.drop(1))
            var parent = workspace.parent
            while (parent != root) {
                if (!Files.isDirectory(parent, NOFOLLOW_LINKS)) return null
                parent = parent.parent
            }
            if (!matches(workspace, ORIGINAL.toByteArray())) return null
            if (listOf(workspace.resolveSibling(".npmrc"), root.resolve("root/.npmrc"),
                    root.resolve("root/.config/pnpm/config.yaml")).any { !Files.notExists(it, NOFOLLOW_LINKS) }) return null

            val copy = root.resolveSibling("pluginlab-web-workspace.yaml")
            val bytes = (ORIGINAL + EXTRA).toByteArray()
            if (Files.notExists(copy, NOFOLLOW_LINKS)) {
                // 同目录临时文件在 Android 上以 0600 创建，正式路径绝不原地写入。
                val pending = Files.createTempFile(copy.parent, ".pluginlab-", ".tmp")
                try {
                    Files.write(pending, bytes, WRITE, NOFOLLOW_LINKS)
                    Files.move(pending, copy, ATOMIC_MOVE)
                } finally { Files.deleteIfExists(pending) }
            }
            if (!matches(copy, bytes)) return null
            ProotBindMount(copy.toString(), WORKSPACE)
        } catch (_: Exception) { null }
    }
}
