package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import javax.crypto.SecretKey

/**
 * 每次自动化运行独立落盘的事件历史。
 *
 * 目录布局：filesDir/automation_runs/<runId>/meta.json 与 events.jsonl。
 * 事件只保存节点名、事件类型、脱敏后的配置提示与识别得分，不写入截图或整屏 OCR 原文。
 * 逐条 append + flush，应用进程退出后已完成的事件仍可读取；更早的记录按时间窗口清理。
 */
internal class WorkflowRunHistoryStore(
    filesDir: File,
    private val maxRuns: Int = 60,
    private val maxEventsPerRun: Int = 20_000,
    private val maxEventBytesPerRun: Long = 4L * 1024 * 1024,
) {
    private val base = File(filesDir, "automation_runs")
    private val counts = mutableMapOf<String, Int>()
    private val limits = mutableMapOf<String, Int>()

    private fun directory(runId: String): File {
        require(runIdPattern.matches(runId)) { "运行标识无效" }
        return File(base, runId)
    }

    private fun readJson(file: File): JSONObject? = runCatching {
        if (file.isFile && file.length() in 1..(512L * 1024)) JSONObject(file.readText())
        else null
    }.getOrNull()

    @Synchronized
    fun begin(runId: String, meta: JSONObject) {
        val dir = directory(runId)
        if (!dir.isDirectory && !dir.mkdirs()) return
        val data = JSONObject(meta.toString())
            .put("runId", runId).put("version", 1)
            .put("status", meta.optString("status", "running"))
            .put("startedAtMs", meta.optLong("startedAtMs", System.currentTimeMillis()))
            .put("eventCount", 0)
            .put("interrupted", false)
        runCatching {
            MaaResourcePackageStore.atomic(File(dir, "meta.json"), data.toString())
            File(dir, "events.jsonl").let { if (!it.exists()) it.createNewFile() }
        }
        prune(runId)
    }

    @Synchronized
    fun append(runId: String, event: JSONObject) {
        val dir = directory(runId)
        if (!dir.isDirectory) return
        val file = File(dir, "events.jsonl")
        val count = counts.getOrPut(runId) { lineCount(file) }
        if (count >= maxEventsPerRun || file.length() >= maxEventBytesPerRun) return
        runCatching {
            FileOutputStream(file, true).use { out ->
                out.write((event.toString() + "\n").toByteArray(Charsets.UTF_8))
                out.flush()
            }
            counts[runId] = count + 1
        }
    }

    @Synchronized
    fun finish(
        runId: String,
        status: String,
        errorCode: String? = null,
        errorMessage: String? = null,
        updated: JSONObject = JSONObject(),
        finishedAtMs: Long = System.currentTimeMillis(),
    ) {
        val dir = directory(runId)
        val meta = readJson(File(dir, "meta.json")) ?: return
        val count = counts[runId] ?: lineCount(File(dir, "events.jsonl"))
        meta.put("status", status)
            .put("finishedAtMs", finishedAtMs)
            .put("eventCount", count)
            .put("interrupted", false)
            .put("errorCode", errorCode ?: JSONObject.NULL)
            .put("errorMessage", errorMessage?.take(240) ?: JSONObject.NULL)
        for (key in updated.keys()) {
            if (key in allowedUpdateKeys) meta.put(key, updated.get(key))
        }
        runCatching { MaaResourcePackageStore.atomic(File(dir, "meta.json"), meta.toString()) }
        counts.remove(runId)
    }

    /** 运行中途的单字段元数据更新（任务名、当前任务序号等），只改 meta，不触碰事件流。 */
    @Synchronized
    fun update(runId: String, fields: JSONObject) {
        val dir = directory(runId)
        val meta = readJson(File(dir, "meta.json")) ?: return
        for (key in fields.keys()) {
            if (key in allowedUpdateKeys) meta.put(key, fields.get(key))
        }
        runCatching { MaaResourcePackageStore.atomic(File(dir, "meta.json"), meta.toString()) }
    }

    @Synchronized
    fun list(limit: Int = 50, packageId: String? = null, activeRunId: String? = null): JSONArray {
        val runs = base.listFiles()?.filter { it.isDirectory && it.name.matches(runIdPattern) }.orEmpty()
        val entries = runs.mapNotNull { dir ->
            val meta = readJson(File(dir, "meta.json")) ?: return@mapNotNull null
            if (!packageId.isNullOrBlank() && meta.optString("packageId") != packageId) return@mapNotNull null
            val active = dir.name == activeRunId && meta.optString("status") == "running"
            if (meta.optString("status") == "running" && meta.optLong("finishedAtMs", -1L) < 0) {
                meta.put("eventCount", lineCount(File(dir, "events.jsonl")))
                if (!active) {
                    meta.put("interrupted", true)
                    meta.put("status", "interrupted")
                }
            }
            meta.put("runId", dir.name).also { it.remove("version") }
        }.sortedByDescending { it.optLong("startedAtMs", 0L) }.take(limit.coerceIn(1, 200))
        return JSONArray(entries)
    }

    @Synchronized
    fun read(runId: String, limit: Int = 4000, activeRunId: String? = null): JSONObject? {
        val dir = directory(runId)
        val meta = readJson(File(dir, "meta.json")) ?: return null
        val events = readEvents(File(dir, "events.jsonl"))
        val total = events.size
        val tail = if (total > limit.coerceIn(1, 20_000)) events.takeLast(limit) else events
        if (runId != activeRunId && meta.optString("status") == "running" && meta.optLong("finishedAtMs", -1L) < 0) {
            meta.put("interrupted", true).put("status", "interrupted")
        }
        meta.put("runId", runId)
        meta.put("events", JSONArray(tail))
        meta.put("eventCount", total)
        meta.put("eventsTruncated", total > tail.size)
        return meta
    }

    private fun readEvents(file: File): List<JSONObject> {
        if (!file.isFile || file.length() > maxEventBytesPerRun + 1_048_576) return emptyList()
        return runCatching {
            file.useLines { lines ->
                lines.mapNotNull { line -> runCatching { JSONObject(line) }.getOrNull() }.toList()
            }
        }.getOrDefault(emptyList())
    }

    private fun lineCount(file: File): Int {
        if (!file.isFile) return 0
        return runCatching { file.useLines { it.count { line -> line.isNotBlank() } } }.getOrDefault(0)
    }

    private fun prune(keepRunId: String) {
        val runs = base.listFiles()?.filter { it.isDirectory && it.name.matches(runIdPattern) }.orEmpty()
        if (runs.size <= maxRuns) return
        runs.mapNotNull { dir ->
            val meta = readJson(File(dir, "meta.json"))
            dir to (meta?.optLong("startedAtMs", 0L) ?: 0L)
        }.sortedBy { it.second }
            .take(runs.size - maxRuns)
            .forEach { (dir, _) -> if (dir.name != keepRunId) runCatching { dir.deleteRecursively() } }
    }

    private companion object {
        val runIdPattern = Regex("[A-Za-z0-9_-]{6,64}")
        val allowedUpdateKeys = setOf(
            "mode", "packageName", "packageId", "taskName", "taskIndex", "taskTotal",
            "items", "startedAtMs", "fallbackTier", "lastNode",
        )
    }
}

/**
 * 关键失败现场：元数据为脱敏 JSON，失败帧沿用工作流 AES-GCM 密钥加密，仅保存在应用私有目录。
 */
internal class WorkflowFailureStore(
    filesDir: File,
    private val keyProvider: () -> SecretKey = { AutomationWorkflowPreferences.encryptionKey },
    private val maxFailuresPerRun: Int = 4,
) {
    private val base = File(filesDir, "automation_runs")
    private val pattern = Regex("[A-Za-z0-9_-]{6,64}")
    private val indexPattern = Regex("[0-9]{1,2}")

    private fun directory(runId: String): File {
        require(pattern.matches(runId)) { "运行标识无效" }
        return File(File(base, runId), "failures")
    }

    @Synchronized
    fun save(runId: String, index: Int, metadata: JSONObject, image: ByteArray?): Boolean {
        if (index !in 0 until maxFailuresPerRun) return false
        return runCatching {
            val dir = directory(runId)
            if (!dir.isDirectory && !dir.mkdirs()) return false
            val record = JSONObject(metadata.toString()).put("index", index)
            var storedImage = false
            if (image != null && image.size in 1..MAX_IMAGE_BYTES) {
                val encrypted = AutomationWorkflowPreferences.seal("failure:$runId:$index", image, keyProvider())
                writeBytes(File(dir, "failure-$index.bin"), encrypted)
                MaaResourcePackageStore.atomic(File(dir, "failure-$index.json"), record.put("frameEncrypted", true).toString())
                storedImage = true
            }
            if (!storedImage) MaaResourcePackageStore.atomic(File(dir, "failure-$index.json"), record.put("frameEncrypted", false).toString())
            storedImage
        }.getOrDefault(false)
    }

    @Synchronized
    fun list(runId: String): JSONArray {
        val dir = runCatching { directory(runId) }.getOrNull() ?: return JSONArray()
        return JSONArray(dir.listFiles().orEmpty().filter { it.name.matches(Regex("failure-[0-9]{1,2}\\.json")) }
            .sortedBy { it.name }.mapNotNull { readMeta(it) })
    }

    @Synchronized
    fun readFrame(runId: String, index: Int): ByteArray? {
        if (!indexPattern.matches(index.toString()) || index !in 0 until maxFailuresPerRun) return null
        val dir = runCatching { directory(runId) }.getOrNull() ?: return null
        val file = File(dir, "failure-$index.bin")
        if (!file.isFile || file.length() !in 28L..(MAX_IMAGE_BYTES + 64L)) return null
        return runCatching {
            AutomationWorkflowPreferences.open("failure:$runId:$index", file.readBytes(), keyProvider())
        }.getOrNull()
    }

    private fun readMeta(file: File): JSONObject? = runCatching {
        if (file.length() > 64 * 1024) null else JSONObject(file.readText())
    }.getOrNull()

    private fun writeBytes(file: File, bytes: ByteArray) {
        val tmp = File.createTempFile("frame", ".tmp", file.parentFile)
        try {
            FileOutputStream(tmp).use { out -> out.write(bytes); out.fd.sync() }
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            tmp.delete()
        }
    }

    private companion object {
        const val MAX_IMAGE_BYTES = 2 * 1024 * 1024
    }
}
