package io.deepseekharness.mobile.remote

import android.content.Context
import android.os.Build
import android.os.SystemClock
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.RuntimeWorkspaceFiles
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import org.json.JSONArray
import org.json.JSONObject

/**
 * 处理发给 Android 的最小协同任务。
 *
 * 上报应用私有收件区及本机选中的 Harness 工作区。领取任务后再次校验工作区和写入许可，
 * 确保服务端的旧能力快照不能覆盖本机设置。
 */
internal class CompanionWorker(
    context: Context,
    private val client: CompanionClient,
    private val harnessWorkspaceWriteAllowed: () -> Boolean = { false },
    private val harnessWorkspaceProvider: () -> RuntimeWorkspaceFiles?,
) {
    private val appContext = context.applicationContext
    private val root = File(appContext.noBackupFilesDir, "companion-workspace")
    private val inbox = CompanionInbox(root.toPath())
    private val inboxFiles = RuntimeWorkspaceFiles(root, appContext.cacheDir, appContext.noBackupFilesDir)
    private var executor: ScheduledExecutorService? = null
    private val heartbeatLock = Any()
    @Volatile private var generation = 0

    @Synchronized
    fun start(allowed: () -> Boolean) {
        if (executor != null || !allowed()) return
        val current = ++generation
        val worker = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "dsh-companion-worker").apply { isDaemon = true }
        }
        executor = worker
        worker.execute { poll(current) }
    }

    @Synchronized
    fun stop() {
        generation++
        executor?.shutdownNow()
        executor = null
    }

    private fun active(current: Int): Boolean = generation == current && !Thread.currentThread().isInterrupted

    fun refreshWorkspaceLease(deviceId: String) {
        synchronized(heartbeatLock) {
            try {
                client.heartbeat(deviceId, capabilities(), currentWorkspaceIds())
            } catch (_: CompanionClient.Failure) {
                // 保留本机共享设置，下次轮询重试续租。
            }
        }
    }

    private fun poll(current: Int) {
        var nextHeartbeatAt = 0L
        var advertised = ""
        var previousDeviceId: String? = null
        var completion: PendingCompletion? = null
        while (active(current)) {
            try {
                val deviceId = client.status().deviceId ?: break
                if (deviceId != previousDeviceId) {
                    nextHeartbeatAt = 0L
                    completion = null
                    previousDeviceId = deviceId
                }
                synchronized(heartbeatLock) {
                    val now = SystemClock.elapsedRealtime()
                    val workspaceIds = currentWorkspaceIds()
                    val capabilitySet = capabilities()
                    val snapshot = "$workspaceIds:$capabilitySet"
                    if (now >= nextHeartbeatAt || advertised != snapshot || !client.status().connected) {
                        client.heartbeat(deviceId, capabilitySet, workspaceIds)
                        advertised = snapshot
                        nextHeartbeatAt = now + HEARTBEAT_INTERVAL_MS
                    }
                }
                if (completion != null) {
                    submitCompletion(deviceId, completion)
                    completion = null
                }
                val response = client.request("GET", "/v1/devices/$deviceId/tasks/next", expectedDeviceId = deviceId)
                val tasks = response.optJSONArray("tasks") ?: JSONArray()
                for (index in 0 until tasks.length()) {
                    if (!active(current)) break
                    val task = tasks.optJSONObject(index) ?: continue
                    completion = handleTask(current, deviceId, task) ?: continue
                    submitCompletion(deviceId, completion)
                    completion = null
                }
            } catch (_: Exception) {
                // 网络中断和服务端暂时不可达由下一轮重试处理，不把原始异常写入日志。
            }
            try {
                Thread.sleep(POLL_INTERVAL_MS)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        synchronized(this) {
            if (generation == current) {
                executor?.shutdown()
                executor = null
            }
        }
    }

    private data class PendingCompletion(val taskId: String, val body: JSONObject)

    private fun submitCompletion(deviceId: String, completion: PendingCompletion) {
        try {
            client.request("POST", "/v1/tasks/${completion.taskId}/complete", completion.body, deviceId)
        } catch (error: CompanionClient.Failure) {
            if (error.code !in TERMINAL_COMPLETION_ERRORS) throw error
        }
    }

    private fun handleTask(current: Int, deviceId: String, task: JSONObject): PendingCompletion? {
        if (CompanionHandoffBridge.isHandoffOperation(task.optString("operation"))) return null
        val taskId = task.optString("id").takeIf(TASK_ID::matches) ?: return null
        if (task.optString("targetDeviceId") != deviceId) return null
        val claim = try {
            client.request("POST", "/v1/tasks/$taskId/claim", JSONObject().put("deviceId", deviceId), deviceId)
        } catch (_: CompanionClient.Failure) {
            return null
        }
        val claimed = claim.optJSONObject("task") ?: return null
        if (!active(current) || client.status().deviceId != deviceId ||
            claimed.optString("id") != taskId || claimed.optString("targetDeviceId") != deviceId ||
            claimed.optString("status") != "running"
        ) return null
        val receipt = JSONObject().put("deviceId", deviceId)
        try {
            receipt.put("ok", true).put("result", execute(claimed))
        } catch (error: RuntimeFailure) {
            receipt.put("ok", false).put("error", JSONObject().put("code", error.code).put("message", error.message))
        } catch (_: Exception) {
            receipt.put("ok", false).put("error", JSONObject().put("code", "COMPANION_TASK_FAILED").put("message", "设备任务失败"))
        }
        return PendingCompletion(taskId, receipt)
    }

    private fun execute(task: JSONObject): JSONObject {
        return when (task.optString("operation")) {
            "device.info" -> JSONObject()
                .put("platform", "android")
                .put("sdkInt", Build.VERSION.SDK_INT)
                .put("release", Build.VERSION.RELEASE ?: "")
                .put("packageName", appContext.packageName)
                .put("workspaceIds", currentWorkspaceIds())
            "files.list" -> listFiles(task)
            "files.read" -> readFile(task)
            "files.write" -> writeFile(task)
            "files.replace" -> replaceFile(task)
            else -> throw RuntimeFailure("UNSUPPORTED_OPERATION", "手机端不支持此协同操作")
        }
    }

    private fun listFiles(task: JSONObject): JSONObject {
        val payload = task.optJSONObject("payload") ?: JSONObject()
        return listFiles(payload.optString("workspaceId"), payload.optString("relativePath"))
    }

    internal fun listFiles(workspaceId: String, relative: String): JSONObject {
        if (relative.isNotEmpty() && !isSharedPath(workspaceId, relative, directory = true)) {
            throw RuntimeFailure("PATH_INVALID", "请输入工作区内的有效相对路径")
        }
        val snapshot = workspace(workspaceId).list(
            relativeDirectory = relative,
            maxDepth = if (workspaceId == ANDROID_PRIVATE_WORKSPACE_ID) 1 else 6,
        ) { path, directory -> isSharedPath(workspaceId, path, directory) }
        val entries = JSONArray()
        for (path in snapshot.files) {
            entries.put(JSONObject().put("relativePath", path).put("kind", "file"))
        }
        return JSONObject().put("workspaceId", workspaceId).put("relativePath", relative)
            .put("entries", entries).put("truncated", snapshot.truncated)
    }

    private fun readFile(task: JSONObject): JSONObject {
        val payload = task.optJSONObject("payload") ?: JSONObject()
        val workspaceId = payload.optString("workspaceId")
        val relative = payload.optString("relativePath")
        if (!isSharedPath(workspaceId, relative, directory = false)) {
            throw RuntimeFailure("REMOTE_FILE_TYPE_UNSUPPORTED", "该文件不属于协同文本范围")
        }
        val snapshot = workspace(workspaceId).readText(relative)
        val expectedDigest = task.optJSONArray("fileRefs")?.optJSONObject(0)?.optString("sha256").orEmpty()
        if (expectedDigest.isNotEmpty() && !snapshot.sha256.equals(expectedDigest, ignoreCase = true)) {
            throw RuntimeFailure("FILE_DIGEST_MISMATCH", "工作区文件内容已变更")
        }
        return JSONObject()
            .put("workspaceId", workspaceId)
            .put("relativePath", snapshot.relativePath)
            .put("encoding", "utf8")
            .put("bytes", snapshot.bytes)
            .put("sha256", snapshot.sha256)
            .put("content", snapshot.content)
    }

    private fun writeFile(task: JSONObject): JSONObject {
        val payload = task.optJSONObject("payload") ?: throw RuntimeFailure("INVALID_INPUT", "缺少协同收件参数")
        val workspaceId = payload.optString("workspaceId")
        if (workspaceId != ANDROID_PRIVATE_WORKSPACE_ID) {
            throw RuntimeFailure("WORKSPACE_MISMATCH", "协同写入只能使用手机收件区")
        }
        val relative = payload.opt("relativePath") as? String ?: throw RuntimeFailure("PATH_INVALID", "缺少协同收件文件名")
        val content = payload.opt("content") as? String ?: throw RuntimeFailure("INVALID_INPUT", "缺少协同收件正文")
        val receipt = inbox.receive(relative, content, payload.optString("sha256"))
        return JSONObject().put("workspaceId", workspaceId).put("relativePath", relative)
            .put("bytes", receipt.bytes).put("sha256", receipt.sha256)
    }

    private fun replaceFile(task: JSONObject): JSONObject {
        val payload = task.optJSONObject("payload") ?: throw RuntimeFailure("INVALID_INPUT", "缺少协同修改参数")
        val workspaceId = payload.opt("workspaceId") as? String
        if (workspaceId != HARNESS_WORKSPACE_ID) {
            throw RuntimeFailure("WORKSPACE_MISMATCH", "协同修改仅支持手机共享工作区")
        }
        if (!harnessWorkspaceWriteAllowed()) {
            throw RuntimeFailure("WORKSPACE_WRITE_DISABLED", "手机未启用工作区修改权限")
        }
        val relative = payload.opt("relativePath") as? String ?: throw RuntimeFailure("PATH_INVALID", "缺少工作区文件路径")
        if (!isSharedPath(workspaceId, relative, directory = false)) {
            throw RuntimeFailure("REMOTE_FILE_TYPE_UNSUPPORTED", "该文件不属于协同文本范围")
        }
        val content = payload.opt("content") as? String ?: throw RuntimeFailure("INVALID_INPUT", "缺少协同修改正文")
        val expectedSha256 = payload.opt("expectedSha256") as? String ?: throw RuntimeFailure("INVALID_INPUT", "缺少原文件摘要")
        val sha256 = payload.opt("sha256") as? String ?: throw RuntimeFailure("INVALID_INPUT", "缺少修改正文摘要")
        val receipt = workspace(workspaceId).replaceText(relative, content, expectedSha256, sha256) {
            harnessWorkspaceWriteAllowed() && harnessWorkspaceProvider() != null
        }
        return JSONObject().put("workspaceId", workspaceId).put("relativePath", relative)
            .put("bytes", receipt.bytes).put("sha256", receipt.sha256)
    }

    private fun workspace(workspaceId: String): RuntimeWorkspaceFiles = when (workspaceId) {
        ANDROID_PRIVATE_WORKSPACE_ID -> inboxFiles.takeIf { inbox.available() }
        HARNESS_WORKSPACE_ID -> harnessWorkspaceProvider()
        else -> throw RuntimeFailure("WORKSPACE_MISMATCH", "协同工作区不匹配")
    } ?: throw RuntimeFailure("WORKSPACE_DIRECTORY_UNAVAILABLE", "协同工作区不可用")

    fun currentWorkspaceIds(): JSONArray = JSONArray().apply {
        if (inboxAvailable()) put(ANDROID_PRIVATE_WORKSPACE_ID)
        if (harnessWorkspaceProvider() != null) put(HARNESS_WORKSPACE_ID)
    }

    fun capabilities(): JSONArray = JSONArray().apply {
        put("device.info")
        put(CompanionHandoffBridge.SNAPSHOT)
        put(CompanionHandoffBridge.PROMPT)
        val canReceive = inboxAvailable()
        val sharedWorkspace = harnessWorkspaceProvider() != null
        if (canReceive || sharedWorkspace) {
            put("files.list")
            put("files.read")
        }
        if (canReceive) put("files.write")
        if (sharedWorkspace && harnessWorkspaceWriteAllowed()) put("files.replace")
    }

    fun copyInboxFileForSharing(relativePath: String): File {
        if (!CompanionInbox.validFileName(relativePath)) throw RuntimeFailure("PATH_INVALID", "协同收件文件名无效")
        return workspace(ANDROID_PRIVATE_WORKSPACE_ID).copyForSharing(relativePath)
    }

    private fun inboxAvailable(): Boolean {
        if (!inbox.available()) runCatching { inbox.prepare() }
        return inbox.available()
    }

    private fun isSharedPath(workspaceId: String, path: String, directory: Boolean): Boolean {
        if (workspaceId == ANDROID_PRIVATE_WORKSPACE_ID) return !directory && CompanionInbox.validFileName(path)
        return RemoteTaskProtocol.isRelativePath(path) && path.split('/').none { it.startsWith('.') } &&
            (directory || path.substringAfterLast('.', "").lowercase() in TEXT_EXTENSIONS)
    }

    companion object {
        const val ANDROID_PRIVATE_WORKSPACE_ID = "android-private"
        const val HARNESS_WORKSPACE_ID = "harness-default"
        private const val POLL_INTERVAL_MS = 1500L
        private const val HEARTBEAT_INTERVAL_MS = 5000L
        private val TASK_ID = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
        private val TERMINAL_COMPLETION_ERRORS = setOf("TASK_NOT_RUNNING", "TASK_NOT_FOUND", "TASK_RESULT_CONFLICT", "TASK_OWNER_MISMATCH")
        private val TEXT_EXTENSIONS = setOf("csv", "ini", "json", "jsonl", "log", "md", "patch", "txt", "toml", "xml", "yaml", "yml")
    }
}
