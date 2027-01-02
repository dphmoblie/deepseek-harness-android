package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path

/** 冷启动时，从磁盘确认 plugin-manager repair 没有版本可修复、账本也已反映现状。 */
internal object BundledPluginInventory {
    fun verifiedCount(root: File, installed: RuntimeManifest, legacyProfile: () -> List<String>?): Int? = try {
        verify(root.toPath().toRealPath(), installed, legacyProfile)
    } catch (_: Exception) {
        null
    }

    private fun verify(root: Path, installed: RuntimeManifest, legacyProfile: () -> List<String>?): Int? {
        val home = root.resolve("root/.dsh-mobile/plugin-manager")
        val profiles = root.resolve("root/.dsh/profiles")
        val lock = home.resolve(PluginInstallLock.FILE_NAME)
        val profile = profiles.resolve("web/package.json")
        if (lock.toRealPath() != lock || !Files.isRegularFile(lock, NOFOLLOW_LINKS) || profile.toRealPath() != profile) return null
        if (!Files.notExists(home.resolve("transaction.json"), NOFOLLOW_LINKS)) return null
        // 即便版本目录意外丢失，商店绑定仍需交给访客检查，不能把丢包误认为仅有预装插件。
        if (!Files.notExists(home.resolve("store-v1.json"), NOFOLLOW_LINKS)) return null
        val versions = home.resolve("versions")
        if (!Files.notExists(versions, NOFOLLOW_LINKS) &&
            (!Files.isDirectory(versions, NOFOLLOW_LINKS) ||
                Files.newDirectoryStream(versions).use { it.iterator().hasNext() })
        ) return null

        // repair 只改 versions 下的包和登记在 profile 里的链接。先对照账本查清所有启用/禁用项。
        val entries = PluginInstallLock.read(lock.toFile())?.entries ?: return null
        if (entries.isEmpty() || packageNames(readPackage(profile)) != entries.map { it.id }) return null

        val installation = root.resolve("opt/dsh")
        val modules = installation.resolve("node_modules")
        if (modules.toRealPath() != modules) return null
        val anchor = modules.resolve("@deepseek-ai/dsh/package.json").toRealPath()
        if (!anchor.startsWith(modules)) return null
        val bundledNames = installed.bundledPluginNames ?: run {
            // 旧启动器没有保存 bundles。构建会把它们注入内置 dsh 的直接依赖；
            // 仅接受该版本确实依赖、且本 APK 构建 profile 已知的包。
            val dsh = readPackage(anchor)
            if (dsh.opt("name") != "@deepseek-ai/dsh" || installed.dshVersion == null ||
                dsh.opt("version") != installed.dshVersion) return null
            val dependencies = dsh.getJSONObject("dependencies")
            legacyProfile()?.filter { dependencies.opt(it) is String } ?: return null
        }
        val search = packageSearchRoots(anchor, modules, profiles)
        for (entry in entries) {
            if (
                entry.transaction != null ||
                entry.version == null ||
                entry.source !in BUNDLED_SOURCES ||
                entry.id !in bundledNames
            ) return null
            val candidates = search.map { it.resolve(entry.id) }.filterNot { Files.notExists(it, NOFOLLOW_LINKS) }
            val directory = candidates.map { it.toRealPath() }.distinct().singleOrNull() ?: return null
            if (!directory.startsWith(modules) && !directory.startsWith(installation.resolve("plugins"))) return null
            val manifest = readPackage(directory.resolve("package.json"))
            if (manifest.optString("name") != entry.id || manifest.getString("version") != entry.version) return null
        }
        return entries.size
    }

    private val BUNDLED_SOURCES = setOf("bundle", "unknown")

    private fun packageNames(config: JSONObject): List<String> {
        val enabled = config.getJSONObject("dsh").getJSONObject("profile").getJSONArray("bundles")
        val mobile = config.optJSONObject("dshMobile")
        val disabled = if (mobile?.has("disabledBundles") == true) mobile.getJSONArray("disabledBundles") else JSONArray()
        require(enabled.length() + disabled.length() <= 32)
        return listOf(enabled, disabled).flatMap { rows -> (0 until rows.length()).map(rows::getString) }
    }

    private fun packageSearchRoots(anchor: Path, modules: Path, profiles: Path): List<Path> {
        require(Files.isRegularFile(anchor, NOFOLLOW_LINKS))
        // 与访客的 createRequire(anchor).resolve.paths 一样检查 pnpm 依赖根及 profile 根。
        // 遇到装有不同副本的目录布局时交回访客，避免依赖宿主和访客的解析优先级。
        return generateSequence(anchor.parent) { it.parent }
            .takeWhile { it.startsWith(modules) }
            .filter { it.fileName.toString() != "node_modules" }
            .map { it.resolve("node_modules") }
            .toList() + listOf(modules, profiles.resolve("web/node_modules"), profiles.resolve("node_modules"))
    }

    private fun readPackage(file: Path): JSONObject {
        require(Files.isRegularFile(file, NOFOLLOW_LINKS))
        val length = Files.size(file)
        require(length in 1..PluginInstallLock.MAX_BYTES)
        val bytes = ByteArray(length.toInt())
        DataInputStream(Files.newInputStream(file, NOFOLLOW_LINKS)).use {
            it.readFully(bytes)
            require(it.read() == -1)
        }
        return JSONObject(bytes.toString(Charsets.UTF_8))
    }
}
