package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.zip.ZipInputStream

/** 仅写应用私有目录。导入从空暂存目录开始，校验全部任务后一次发布，包内不得携带用户授权。 */
internal class MaaResourcePackageStore(filesDir: File) {
    private val base = File(filesDir, "automation_packages").apply { mkdirs() }
    companion object {
        private val allowed = Regex("interface\\.json|resource/(default_pipeline\\.json|(?:tasks|pipeline|data)/.+\\.json|(?:image|tasks/images)/.+\\.(?:png|jpg|jpeg|webp))", RegexOption.IGNORE_CASE)
        private val idPattern = Regex("[a-f0-9]{32}")
        fun relative(root: File, path: String): File {
            require(path.length in 1..400 && path.none { it.isISOControl() || it == ':' || it == '\\' })
            val parts = path.split('/')
            require(parts.size <= 24 && parts.none { it.isBlank() || it == "." || it == ".." })
            val file = File(root, path)
            require(file.canonicalFile.toPath().startsWith(root.canonicalFile.toPath()))
            return file
        }
        fun atomic(file: File, data: String) {
            val tmp = File.createTempFile("maa", ".tmp", file.parentFile)
            try {
                tmp.outputStream().use { it.write(data.toByteArray()); it.fd.sync() }
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } finally { tmp.delete() }
        }
    }
    private class Import(val root: File) {
        var total = 0L
        var count = 0
        val paths = hashSetOf<String>()
        val buffer = ByteArray(32768)
        fun entry(name: String, stream: InputStream) {
            val file = relative(root, name.trimEnd('/'))
            require(++count <= 12000 && paths.add(name.lowercase()))
            if (name.endsWith('/')) { require(stream.read() == -1); return }
            require(name.matches(allowed))
            file.parentFile?.mkdirs()
            require(file.createNewFile())
            var size = 0
            file.outputStream().use { out ->
                while (true) {
                    val n = stream.read(buffer)
                    if (n < 0) break
                    total += n; size += n
                    require(size <= 16 * 1024 * 1024 && total <= 128 * 1024 * 1024)
                    out.write(buffer, 0, n)
                }
            }
            if (file.extension == "json") {
                val text = file.readText().removePrefix("\uFEFF")
                // 深度检查先于系统 JSON 解析器，避免不可信嵌套耗尽线程栈。
                var quoted = false; var escaped = false; var depth = 0
                for (ch in text) {
                    if (escaped) { escaped = false; continue }
                    if (quoted && ch == '\\') escaped = true
                    else if (ch == '"') quoted = !quoted
                    else if (!quoted && (ch == '[' || ch == '{')) require(++depth <= 64)
                    else if (!quoted && (ch == ']' || ch == '}')) require(--depth >= 0)
                }
                require(!quoted && depth == 0)
                val tokener = JSONTokener(text)
                val value = tokener.nextValue()
                require((value is JSONObject || value is JSONArray && name.startsWith("resource/data/")) && tokener.nextClean() == '\u0000')
            }
        }
    }
    private fun publish(write: (Import) -> Unit): JSONObject {
        val id = UUID.randomUUID().toString().replace("-", "")
        val temp = File(base, ".$id")
        require(temp.mkdir())
        try {
            write(Import(temp))
            val parser = MaaPipelineParser(temp)
            val state = parser.initial()
            parser.check(state)
            atomic(File(temp, "state.json"), state.toString())
            require(temp.renameTo(File(base, id)))
            return summary(id)
        } finally { if (temp.exists()) temp.deleteRecursively() }
    }
    fun importZip(source: InputStream) = publish { target ->
        ZipInputStream(source.buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                target.entry(entry.name, zip)
                zip.closeEntry()
            }
        }
    }
    fun importDirectory(source: File) = publish { target ->
        require(source.isDirectory && !Files.isSymbolicLink(source.toPath()))
        source.walkTopDown().onEnter { dir ->
            require(!Files.isSymbolicLink(dir.toPath()))
            dir == source || dir.relativeTo(source).invariantSeparatorsPath.let {
                it == "resource" || it == "resource/tasks/images" ||
                    it.substringAfter("resource/").substringBefore('/') in setOf("tasks", "pipeline", "data", "image")
            }
        }.forEach { file ->
            require(!Files.isSymbolicLink(file.toPath()))
            val name = file.relativeTo(source).invariantSeparatorsPath
            if (file.isFile && allowed.matches(name)) file.inputStream().use { target.entry(name, it) }
        }
    }
    fun directory(id: String): File {
        require(id.matches(idPattern))
        return relative(base, id).also { require(it.isDirectory && !Files.isSymbolicLink(it.toPath())) }
    }
    fun state(id: String) = JSONObject(File(directory(id), "state.json").readText())
    private fun summary(id: String): JSONObject {
        val dir = directory(id)
        val manifest = JSONObject(File(dir, "interface.json").readText().removePrefix("\uFEFF"))
        val state = state(id)
        return workflowJson(
            "id" to id,
            "name" to manifest.optString("name"),
            "title" to manifest.optString("title", manifest.getString("name")),
            "version" to manifest.optString("version"),
            "description" to manifest.optString("description"),
            "packageName" to state.optString("packageName"),
            "state" to state,
        )
    }
    fun list() = JSONArray(base.list().orEmpty().filter { it.matches(idPattern) }.sorted().map { id ->
        val baseSummary = summary(id)
        runCatching {
            val parser = MaaPipelineParser(directory(id))
            val stats = parser.stats()
            baseSummary.put("taskCount", parser.tasks.size)
                .put("groupCount", parser.groups.size)
                .put("presetCount", parser.presets.size)
                .put("nodeCount", parser.nodes.size)
                .put("builtinNodeCount", stats.builtinNodes)
                .put("externalNodeCount", stats.externalNodes)
        }.getOrDefault(baseSummary)
    })
    fun detail(id: String, task: String?, draft: JSONObject? = null): JSONObject {
        val parser = MaaPipelineParser(directory(id))
        val current = draft ?: state(id)
        val stats = parser.stats()
        val chosenTask = task?.takeIf { it.isNotBlank() && it in parser.tasks } ?: parser.tasks.keys.first()
        val plan = parser.compile(chosenTask, current)
        return summary(id)
            .put("state", current)
            .put("tasks", JSONArray(parser.tasks.values.toList()))
            .put("groups", JSONArray(parser.groups.values.toList()))
            .put("presets", JSONArray(parser.presets.values.toList()))
            .put("options", JSONObject(parser.options))
            .put("active", JSONArray(plan.active))
            .put("graph", plan.graph())
            .put("task", plan.task)
            .put("inferred", parser.inferred(current))
            .put("nodeCount", parser.nodes.size)
            .put("builtinNodeCount", stats.builtinNodes)
            .put("externalNodeCount", stats.externalNodes)
            .put("externalCustomNodes", JSONArray(stats.externalIds))
    }
    fun loadTemplateBytes(id: String, name: String): ByteArray? {
        val clean = name.removePrefix("./").trimStart('/')
        if (clean.isEmpty() || clean.contains("..")) return null
        val path = if (clean.startsWith("resource/image/")) clean else "resource/image/$clean"
        val file = runCatching { relative(directory(id), path) }.getOrNull() ?: return null
        if (!file.isFile || file.length() > 16L * 1024 * 1024) return null
        return runCatching { file.readBytes() }.getOrNull()
    }
    fun importInboxZip(filesDir: File): JSONObject {
        val inbox = File(filesDir, "maa.zip")
        require(inbox.isFile && !Files.isSymbolicLink(inbox.toPath())) { "未找到待导入的 maa.zip" }
        val result = inbox.inputStream().use(::importZip)
        // 仅在导入与校验全部成功后清理收件区文件，失败时保留便于排查与重试。
        runCatching { inbox.delete() }
        return result
    }
    fun save(id: String, draft: JSONObject?): JSONObject {
        val parser = MaaPipelineParser(directory(id))
        val state = draft ?: parser.initial()
        require(state.toString().toByteArray().size < 4 * 1024 * 1024)
        parser.check(state)
        atomic(File(parser.root, "state.json"), state.toString())
        return summary(id)
    }
    fun delete(id: String) { require(directory(id).deleteRecursively()) }
}
