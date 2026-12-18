package io.deepseekharness.mobile.remote

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.RuntimeWorkspaceFiles
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class CompanionWorkspaceInstrumentedTest {
    @Test
    fun readsWorkspaceTextWithoutFollowingGuestSymlinks() = withPrivateDirectory { root ->
        val runtime = root.resolve("current")
        val workspace = Files.createDirectories(runtime.resolve("root/1"))
        val content = "设备协同测试"
        Files.write(workspace.resolve("report.txt"), content.toByteArray(Charsets.UTF_8))
        val outside = Files.write(root.resolve("outside.txt"), byteArrayOf(42))
        Files.createSymbolicLink(workspace.resolve("linked.txt"), outside)

        val files = RuntimeWorkspaceFiles.forDefaultWorkspace(runtime.toFile(), root.toFile(), root.toFile())
        val snapshot = files.readText("report.txt")
        assertEquals(content, snapshot.content)
        assertEquals(digest(content), snapshot.sha256)
        assertEquals(listOf("report.txt"), files.list().files)
        assertThrows(RuntimeFailure::class.java) { files.readText("linked.txt") }
    }

    @Test
    fun listsShareableWorkspaceFilesBeforeApplyingTheLimit() = withPrivateDirectory { root ->
        val runtime = root.resolve("current")
        val directory = Files.createDirectories(runtime.resolve("root/1"))
        val reports = Files.createDirectories(directory.resolve("reports"))
        val hidden = Files.createDirectories(directory.resolve(".git"))
        repeat(101) { index ->
            Files.createFile(hidden.resolve("object-$index.txt"))
            Files.createFile(reports.resolve("image-$index.png"))
        }
        Files.createFile(reports.resolve("报告.md"))
        Files.createFile(reports.resolve("meeting: notes.md"))
        Files.createFile(reports.resolve("中".repeat(78) + ".md"))
        Files.createFile(directory.resolve("overview.txt"))
        Files.createSymbolicLink(directory.resolve("linked"), reports)

        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val files = RuntimeWorkspaceFiles.forDefaultWorkspace(runtime.toFile(), root.toFile(), root.toFile())
        val client = CompanionClient(context)
        try {
            val worker = CompanionWorker(context, client) { files }
            val workspaceId = CompanionWorker.HARNESS_WORKSPACE_ID
            val all = worker.listFiles(workspaceId, "")
            val selected = worker.listFiles(workspaceId, "reports")
            assertEquals(listOf("overview.txt", "reports/报告.md"), listedPaths(all))
            assertEquals(listOf("reports/报告.md"), listedPaths(selected))
            assertEquals("reports", selected.getString("relativePath"))
            assertFalse(all.getBoolean("truncated"))
            assertFalse(selected.getBoolean("truncated"))
            assertThrows(RuntimeFailure::class.java) { worker.listFiles(workspaceId, "linked") }
            assertEquals("PATH_INVALID", assertThrows(RuntimeFailure::class.java) {
                worker.listFiles(CompanionWorker.ANDROID_PRIVATE_WORKSPACE_ID, "reports")
            }.code)
        } finally {
            client.close()
        }
    }

    @Test
    fun replacesWorkspaceTextOnlyWithCurrentDigestAndAuthority() = withPrivateDirectory { root ->
        val runtime = root.resolve("current")
        val workspace = Files.createDirectories(runtime.resolve("root/1"))
        val target = workspace.resolve("report.txt")
        Files.write(target, "原始正文".toByteArray(Charsets.UTF_8))
        val files = RuntimeWorkspaceFiles.forDefaultWorkspace(runtime.toFile(), root.toFile(), root.toFile())
        val original = files.readText("report.txt")
        val content = "更新正文"
        val sha256 = digest(content)

        assertEquals("WORKSPACE_WRITE_DISABLED", assertThrows(RuntimeFailure::class.java) {
            files.replaceText("report.txt", content, original.sha256, sha256) { false }
        }.code)
        assertEquals(original.content, target.toFile().readText())
        val replacement = files.replaceText("report.txt", content, original.sha256, sha256)
        assertEquals(content.toByteArray(Charsets.UTF_8).size, replacement.bytes)
        assertEquals(sha256, replacement.sha256)
        assertEquals("FILE_CHANGED", assertThrows(RuntimeFailure::class.java) {
            files.replaceText("report.txt", content, original.sha256, sha256)
        }.code)
        assertEquals("FILE_NOT_FOUND", assertThrows(RuntimeFailure::class.java) {
            files.replaceText("missing.txt", content, original.sha256, sha256)
        }.code)
        assertEquals(content, target.toFile().readText())
        assertEquals(listOf("report.txt"), workspace.toFile().list()?.toList())
    }

    @Test
    fun publishesReceiptAtomicallyAndPreservesExistingName() = withPrivateDirectory { root ->
        val inboxRoot = root.resolve("inbox")
        val inbox = CompanionInbox(inboxRoot)
        inbox.prepare()
        val content = "收件正文"
        val target = inboxRoot.resolve("report.md")
        assertFalse(Files.exists(target))

        val receipt = inbox.receive("report.md", content, digest(content))
        assertEquals(content, target.toFile().readText())
        assertEquals(digest(content), receipt.sha256)
        assertEquals("FILE_ALREADY_EXISTS", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("report.md", "重复内容", digest("重复内容"))
        }.code)
        assertEquals(content, target.toFile().readText())
        assertEquals(listOf("report.md"), inboxRoot.toFile().list()?.toList())
    }

    @Test
    fun androidWorkerPerformsFileTasksThroughRelay() = withPrivateDirectory { root ->
        val arguments = InstrumentationRegistry.getArguments()
        val endpoint = arguments.getString("companionEndpoint")
        val enrollmentToken = arguments.getString("companionEnrollmentToken")
        assumeTrue("此测试需要通过 ADB 转发的本机协同服务", endpoint != null && enrollmentToken != null)
        requireNotNull(endpoint)
        requireNotNull(enrollmentToken)
        require(Regex("^http://127\\.0\\.0\\.1:[1-9][0-9]{0,4}$").matches(endpoint)) { "验收服务必须使用回环地址" }
        require(Regex("^[A-Za-z0-9_-]{16,64}$").matches(enrollmentToken)) { "验收需要独立的登记凭据" }

        val target = InstrumentationRegistry.getInstrumentation().targetContext
        val preferencesKey = "companion-instrumentation-${UUID.randomUUID()}"
        val context = object : ContextWrapper(target) {
            override fun getApplicationContext(): Context = this
            override fun getNoBackupFilesDir(): File = root.toFile()
            override fun getCacheDir(): File = root.resolve("cache").toFile()
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
                target.getSharedPreferences(preferencesKey, Context.MODE_PRIVATE)
        }
        val runtime = root.resolve("current")
        val workspace = Files.createDirectories(runtime.resolve("root/1"))
        val original = "用于联调的原始文件"
        val path = "relay-report.txt"
        val file = Files.write(workspace.resolve(path), original.toByteArray(Charsets.UTF_8))
        val files = RuntimeWorkspaceFiles.forDefaultWorkspace(runtime.toFile(), context.cacheDir, root.toFile())
        val client = CompanionClient(context)
        val worker = CompanionWorker(context, client, harnessWorkspaceWriteAllowed = { client.status().harnessWorkspaceWriteEnabled }) {
            files.takeIf { client.status().harnessWorkspaceEnabled }
        }
        val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).callTimeout(5, TimeUnit.SECONDS).build()
        val jsonType = "application/json; charset=utf-8".toMediaType()
        fun relay(pathname: String, token: String, body: JSONObject? = null): JSONObject {
            val request = Request.Builder().url(endpoint + pathname).header("Authorization", "Bearer $token")
            if (body != null) request.post(body.toString().toRequestBody(jsonType))
            return http.newCall(request.build()).execute().use { response ->
                val payload = JSONObject(response.body!!.string())
                assertTrue("协同服务响应状态 ${response.code} ${payload.optJSONObject("error")?.optString("code").orEmpty()}", response.isSuccessful)
                payload
            }
        }

        try {
            client.connect(endpoint, enrollmentToken, "仪器手机", worker.capabilities(), worker.currentWorkspaceIds())
            val phone = requireNotNull(client.status().deviceId)
            client.setHarnessWorkspaceEnabled(true)
            client.setHarnessWorkspaceWriteEnabled(true)
            worker.start { true }
            worker.refreshWorkspaceLease(phone)

            val pc = relay("/v1/devices/register", enrollmentToken, JSONObject()
                .put("name", "仪器电脑")
                .put("platform", "windows")
                .put("protocolVersion", 1)
                .put("capabilities", JSONArray())
                .put("workspaceIds", JSONArray()))
            val pcId = pc.getJSONObject("device").getString("id")
            val token = pc.getString("deviceToken")
            val session = relay("/v1/sessions", token, JSONObject()
                .put("deviceId", pcId)
                .put("title", "Android 文件联调")
                .put("memberDeviceIds", JSONArray().put(phone))).getJSONObject("session").getString("id")

            fun task(operation: String, workspaceId: String, relativePath: String, extra: JSONObject = JSONObject()): JSONObject {
                val payload = extra.put("workspaceId", workspaceId).put("relativePath", relativePath)
                val submitted = relay("/v1/tasks", token, JSONObject()
                    .put("requestId", UUID.randomUUID().toString())
                    .put("sessionId", session)
                    .put("sourceDeviceId", pcId)
                    .put("targetDeviceId", phone)
                    .put("operation", operation)
                    .put("payload", payload)).getJSONObject("task")
                val taskId = submitted.getString("id")
                val deadline = SystemClock.elapsedRealtime() + 10_000
                do {
                    val current = relay("/v1/tasks/$taskId", token).getJSONObject("task")
                    if (current.getString("status") in setOf("succeeded", "failed", "canceled")) return current
                    SystemClock.sleep(200)
                } while (SystemClock.elapsedRealtime() < deadline)
                throw AssertionError("Android 执行器未在时限内返回 $operation 回执")
            }

            fun successful(task: JSONObject): JSONObject {
                assertEquals("手机任务失败 ${task.optJSONObject("error")?.optString("code").orEmpty()}", "succeeded", task.getString("status"))
                return task.getJSONObject("result")
            }

            val list = successful(task("files.list", CompanionWorker.HARNESS_WORKSPACE_ID, ""))
            assertEquals(path, list.getJSONArray("entries").getJSONObject(0).getString("relativePath"))
            val read = successful(task("files.read", CompanionWorker.HARNESS_WORKSPACE_ID, path))
            assertEquals(original, read.getString("content"))
            val previousSha256 = read.getString("sha256")
            assertEquals(digest(original), previousSha256)

            val replacement = "由电脑提交的修改"
            val replacePayload = JSONObject()
                .put("content", replacement)
                .put("sha256", digest(replacement))
                .put("expectedSha256", previousSha256)
            val replaced = successful(task("files.replace", CompanionWorker.HARNESS_WORKSPACE_ID, path, replacePayload))
            assertEquals(digest(replacement), replaced.getString("sha256"))
            assertEquals("FILE_CHANGED", task("files.replace", CompanionWorker.HARNESS_WORKSPACE_ID, path, replacePayload)
                .getJSONObject("error").getString("code"))
            assertEquals(replacement, file.toFile().readText())

            val received = "由电脑发给手机的收件"
            val receivePayload = JSONObject().put("content", received).put("sha256", digest(received))
            val inbox = CompanionWorker.ANDROID_PRIVATE_WORKSPACE_ID
            val receipt = successful(task("files.write", inbox, "received.txt", receivePayload))
            assertEquals(digest(received), receipt.getString("sha256"))
            assertEquals(received, successful(task("files.read", inbox, "received.txt")).getString("content"))
            assertEquals("FILE_ALREADY_EXISTS", task("files.write", inbox, "received.txt", receivePayload)
                .getJSONObject("error").getString("code"))

            arguments.getString("companionWindowsWorkspace")?.let { windowsWorkspace ->
                require(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$").matches(windowsWorkspace))
                val devices = client.requestFromUi("GET", "/v1/devices").getJSONArray("devices")
                val windows = (0 until devices.length()).map(devices::getJSONObject).single { device ->
                    device.optString("platform") == "windows" && device.optBoolean("online") &&
                        device.getJSONArray("workspaceIds").toString().contains("\"$windowsWorkspace\"")
                }.getString("id")
                val outboundSession = client.requestFromUi("POST", "/v1/sessions", JSONObject()
                    .put("deviceId", phone).put("title", "手机发起文件联调")
                    .put("memberDeviceIds", JSONArray().put(windows))).getJSONObject("session").getString("id")

                fun windowsTask(operation: String, workspaceId: String, path: String, payload: JSONObject = JSONObject()): JSONObject {
                    val taskId = client.requestFromUi("POST", "/v1/tasks", JSONObject()
                        .put("requestId", UUID.randomUUID().toString()).put("sessionId", outboundSession)
                        .put("sourceDeviceId", phone).put("targetDeviceId", windows).put("operation", operation)
                        .put("payload", payload.put("workspaceId", workspaceId).put("relativePath", path)))
                        .getJSONObject("task").getString("id")
                    val deadline = SystemClock.elapsedRealtime() + 10_000
                    do {
                        val state = client.requestFromUi("GET", "/v1/tasks/$taskId").getJSONObject("task")
                        if (state.getString("status") in setOf("succeeded", "failed", "canceled")) return successful(state)
                        SystemClock.sleep(200)
                    } while (SystemClock.elapsedRealtime() < deadline)
                    throw AssertionError("Windows 执行器未及时回执 $operation")
                }

                val source = windowsTask("files.read", windowsWorkspace, "report.txt")
                val fromPhone = "安卓真机发起的更新"
                val modified = windowsTask("files.replace", windowsWorkspace, "report.txt", JSONObject()
                    .put("expectedSha256", source.getString("sha256")).put("content", fromPhone).put("sha256", digest(fromPhone)))
                assertEquals(digest(fromPhone), modified.getString("sha256"))
                val windowsReceipt = windowsTask("files.write", "windows-inbox", "from-phone.txt", JSONObject()
                    .put("content", fromPhone).put("sha256", digest(fromPhone)))
                assertEquals(digest(fromPhone), windowsReceipt.getString("sha256"))
            }
        } finally {
            worker.stop()
            client.close()
            target.deleteSharedPreferences(preferencesKey)
            http.dispatcher.cancelAll()
            http.connectionPool.evictAll()
        }
    }

    private fun withPrivateDirectory(action: (Path) -> Unit) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val root = Files.createTempDirectory(context.noBackupFilesDir.toPath(), "companion-test-")
        try {
            action(root)
        } finally {
            // Files.walk 不跟随用例创建的符号链接，清理范围仅为本次临时目录。
            Files.walk(root).use { paths ->
                paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
            }
        }
    }

    private fun digest(content: String): String = MessageDigest.getInstance("SHA-256")
        .digest(content.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }

    private fun listedPaths(result: JSONObject): List<String> {
        val entries = result.getJSONArray("entries")
        return List(entries.length()) { entries.getJSONObject(it).getString("relativePath") }
    }
}
