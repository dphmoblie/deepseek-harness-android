package io.deepseekharness.mobile.remote

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.os.Bundle
import android.util.Log
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import io.deepseekharness.mobile.DeviceBridgeServer
import io.deepseekharness.mobile.HarnessKeepAliveService
import io.deepseekharness.mobile.MainActivity
import io.deepseekharness.mobile.runtime.MobileAuthPreload
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.RuntimeHost
import io.deepseekharness.mobile.runtime.RuntimeInstaller
import io.deepseekharness.mobile.runtime.RuntimeLaunchResolver
import io.deepseekharness.mobile.runtime.RuntimeResidueCleanup
import io.deepseekharness.mobile.runtime.RuntimeSource
import io.deepseekharness.mobile.runtime.RuntimeStatus
import io.deepseekharness.mobile.runtime.RuntimeStore
import io.deepseekharness.mobile.shizuku.DeviceCommandRunner
import io.deepseekharness.mobile.shizuku.DeviceShellAccess
import io.deepseekharness.mobile.shizuku.ShizukuRuntime
import java.io.File
import java.net.ServerSocket
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** 在共存应用内使用已安装运行时或独立解压的发布归档，DSH 只监听本机回环。 */
@RunWith(AndroidJUnit4::class)
class CompanionHarnessInstrumentedTest {
    private var phase = "START"

    private fun stage(name: String) {
        phase = name
        Log.i("CompanionTest", "stage=$name")
        InstrumentationRegistry.getInstrumentation().sendStatus(2, Bundle().apply { putString("companionStage", name) })
    }

    /**
     * 双向验收入口 pairedGatewayRoundTrip。接收模拟模型端口、可选归档摘要、后台模式和应用私有文件
     * files/companion-invitation-<本轮标识> 中的纯文本邀请。模型走回环，网关使用邀请中的 HTTPS 地址。
     * 两端均只共享一个会话。双方在各自工作区准备 report.txt，初始内容分别为 phone-before、pc-before。
     * 手机发送 phone-to-pc，调用电脑 Write-Output 'pc-shell-ok' 并将电脑文件修改为 pc-after。
     * 电脑发送 pc-to-phone，调用手机 printf 'phone-shell-ok' 并将手机文件修改为 phone-after。
     */
    @Test
    fun pairedGatewayRoundTrip() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals("只允许在共存测试包运行", "io.deepseekharness.mobile.test", context.packageName)
        val modelPort = InstrumentationRegistry.getArguments().port("companionModelPort")
        // 旧运行时首次拉起可能被厂商冻结。前台验收保持测试应用可见，避免将进程冻结判为协议超时。
        stage("FOREGROUND")
        val background = InstrumentationRegistry.getArguments().getString("companionBackground") == "true"
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            withTestRuntime(context) { runtime ->
                exerciseLifecycle(context, runtime, scenario, modelPort, background)
            }
        }
    }

    /** 指定摘要时只允许在新建的应用私有目录使用 APK 内置归档，安装失败直接终止验收。 */
    private fun withTestRuntime(context: Context, exercise: (Context) -> Unit) {
        val expected = InstrumentationRegistry.getArguments().getString("companionBundledSha256")
            ?: return exercise(context)
        require(Regex("[0-9a-f]{64}").matches(expected))
        val parent = context.noBackupFilesDir
        val directory = Files.createTempDirectory(parent.toPath(), "companion-test-").toFile()
        val preferences = mutableSetOf<String>()
        val isolated = object : ContextWrapper(context) {
            override fun getApplicationContext(): Context = this
            override fun getNoBackupFilesDir(): File = directory
            override fun getFilesDir(): File = directory
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
                val key = "${directory.name}-$name"
                preferences.add(key)
                return context.getSharedPreferences(key, Context.MODE_PRIVATE)
            }
        }
        try {
            stage("INSTALL_BUNDLED")
            val store = RuntimeStore(isolated)
            RuntimeInstaller(store, RuntimeStatus(store)).install(RuntimeSource(null, null), expectedRuntimeDigest = expected)
            check(store.installedManifest()?.rootfs?.sha256 == expected)
            MobileAuthPreload.installDshAppBootCompat(store.currentRoot) {
                context.assets.open(MobileAuthPreload.DSH_APP_BOOT_COMPAT_ASSET_PATH)
            }
            exercise(isolated)
        } finally {
            stage("CLEANUP_BUNDLED")
            preferences.forEach { context.deleteSharedPreferences(it) }
            RuntimeResidueCleanup().delete(directory, parent)
            check(!directory.exists()) { "验收运行时目录尚未清理" }
        }
    }

    private fun exerciseLifecycle(
        context: Context, runtime: Context, scenario: ActivityScenario<MainActivity>, modelPort: Int, background: Boolean,
    ) {
        val startService = background && !RuntimeHost.isForegroundServiceActive()
        var movedToBack = false
        try {
            runPairedGateway(context, runtime, modelPort) {
                if (background) {
                    stage("KEEP_ALIVE")
                    if (startService) HarnessKeepAliveService.start(context)
                    waitFor { true.takeIf { RuntimeHost.isForegroundServiceActive() } }
                    scenario.onActivity { check(it.moveTaskToBack(true)) }
                    movedToBack = true
                    waitFor { true.takeIf { scenario.state == Lifecycle.State.CREATED } }
                    stage("BACKGROUND_START")
                    Thread.sleep(10_000)
                    check(RuntimeHost.isForegroundServiceActive())
                    stage("BACKGROUND")
                }
            }
            if (background) {
                check(RuntimeHost.isForegroundServiceActive())
                check(scenario.state == Lifecycle.State.CREATED)
            }
        } finally {
            // 由电脑端在所有后台断言结束后唤回测试任务，避免系统限制后台启动页面或冻结收尾线程。
            try {
                if (movedToBack) {
                    stage("RESTORE")
                    // 启动器可能重建，或同一任务已经打开对话页。按进程内实际可见的页面确认恢复。
                    waitFor {
                        var visible = false
                        InstrumentationRegistry.getInstrumentation().runOnMainSync {
                            visible = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)
                                .any { it.packageName == context.packageName }
                        }
                        true.takeIf { visible }
                    }
                }
            } finally {
                if (startService) HarnessKeepAliveService.stop(context)
            }
        }
    }

    private fun runPairedGateway(context: Context, runtime: Context, modelPort: Int, beforeShare: () -> Unit) {
        val store = RuntimeStore(runtime)
        assertTrue("测试应用须安装 Ubuntu 运行时", store.currentRoot.isDirectory)
        val manifest = checkNotNull(store.installedManifest()) { "测试应用运行时缺少清单" }
        val version = Regex("[0-9][0-9a-zA-Z.+_-]{0,63}")
        check(version.matches(manifest.version))
        val dsh = manifest.dshVersion?.takeIf(version::matches) ?: "unknown"
        InstrumentationRegistry.getInstrumentation().sendStatus(2, Bundle().apply {
            putString("companionRuntime", "${context.packageName} ${manifest.version} $dsh ${manifest.rootfs.sha256}")
        })
        val testId = UUID.randomUUID().toString()
        val workspace = File(store.currentRoot, "root/companion-workspace-$testId")
        val settings = mutableSetOf<String>()
        val isolated = object : ContextWrapper(context) {
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
                val key = "$name-test-$testId"
                settings.add(key)
                return context.getSharedPreferences(key, Context.MODE_PRIVATE)
            }
        }
        val invitationId = InstrumentationRegistry.getArguments().getString("companionInvitationId").orEmpty()
        require(Regex("[0-9a-f]{32}").matches(invitationId))
        val input = File(context.filesDir, "companion-invitation-$invitationId")
        fun receiveSignal(): String {
            waitFor(45) { input.takeIf { it.isFile } }
            check(input.canonicalFile == File(context.filesDir.canonicalFile, input.name) && input.length() in 1L..4098L)
            return try { input.readText().trim() } finally { check(input.delete()) }
        }
        stage("INVITATION")
        val invitation = receiveSignal()
        val pin = InstrumentationRegistry.getArguments().getString("companionTestRelayPin")
        if (pin != null) require(CompanionGatewayProtocol.decoded(pin, 32).size == 32)
        // 临时中转只从共存包的回环端口访问，复用正式网关的公钥指纹和主机名校验。
        val identity = CompanionDeviceIdentity()
        val gateway = if (pin == null) CompanionGateway(isolated, identity)
            else CompanionGateway(isolated, identity) { CompanionGatewayNetwork.buildClient(pin) }
        try {
            stage("PAIR")
            val peerId = gateway.pair(invitation).getJSONArray("peers").getJSONObject(0).getString("device_id")
            stage("BRIDGE")
            val bridgeToken = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))
            lateinit var runner: DeviceCommandRunner
            val shizuku = ShizukuRuntime(context, { id, data, _ -> runner.onOutput(id, data) }, { _, _ -> })
            try {
                runner = DeviceCommandRunner { id, prepare -> shizuku.writeDeviceCommand(id, prepare) }
                val bridge = DeviceBridgeServer(
                    shizuku = shizuku, runner = runner, token = bridgeToken,
                    shellEnabled = { DeviceShellAccess.enabled(context) },
                    companionGateway = gateway::execute, watchCompanionPairing = gateway::watchPairing,
                )
                assertTrue(workspace.mkdir())
                try {
                    val report = File(workspace, "report.txt")
                    report.writeText("phone-before")
                    withHarness(runtime, store, bridge, bridgeToken, modelPort) { rpc, _ ->
                        if (pin != null) {
                            stage("SWITCH_RELAY")
                            val port = checkNotNull(receiveSignal().toIntOrNull()?.takeIf { it in 1024..65535 })
                            val status = gateway.setMode("relay", "https://127.0.0.1:$port")
                            check(status.getJSONArray("peers").getJSONObject(0).getString("mode") == "relay")
                        }
                        beforeShare()
                        exerciseGateway(rpc, peerId, "/root/${workspace.name}", report, if (pin == null) "lan" else "relay") {
                            if (pin != null) {
                                stage("RELAY_RESTART_READY")
                                check(receiveSignal() == "relay-ready")
                            }
                        }
                        if (pin != null) {
                            stage("SWITCH_LAN")
                            check(gateway.setMode("lan", null).getString("mode") == "lan")
                            val request = JSONObject().put("method", "session.remote.list")
                                .put("params", JSONObject().put("peer_id", peerId))
                            check(rpc("companion/call", request).getJSONObject("result").getJSONArray("sessions").length() == 1)
                        }
                    }
                } finally {
                    workspace.deleteRecursively()
                }
            } finally {
                shizuku.shutdown()
            }
            gateway.revoke(peerId)
            stage("DONE")
        } catch (error: Exception) {
            val code = (error as? RuntimeFailure)?.code?.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{0,63}")) }
                ?: error.javaClass.simpleName
            Log.e("CompanionTest", "stage=$phase code=$code")
            throw AssertionError("协同验收失败 stage=$phase code=$code")
        } finally {
            gateway.close()
            settings.forEach { context.deleteSharedPreferences(it) }
        }
    }

    private fun exerciseGateway(
        rpc: (String, JSONObject) -> JSONObject, peerId: String, cwd: String, report: File, mode: String, afterHistory: () -> Unit,
    ) {
        fun call(method: String, params: JSONObject = JSONObject()): JSONObject {
            val response = rpc("companion/call", JSONObject().put("method", method).put("params", params))
            if (!response.optBoolean("ok")) {
                throw RuntimeFailure(response.optJSONObject("error")?.optString("code") ?: "RPC_FAILED", "协同接口调用失败")
            }
            return response.getJSONObject("result")
        }
        fun target(session: String) = JSONObject().put("session_id", session).put("peer_id", peerId)
        stage("GATEWAY")
        check(call("gateway.status").getString("mode") == mode)
        check(call("gateway.peers").getJSONArray("peers").getJSONObject(0).getString("device_id") == peerId)
        stage("PHONE_SESSION")
        val local = startConversation(rpc, cwd)
        waitFor {
            val sessions = call("session.local.list").getJSONArray("sessions")
            sessions.optJSONObject(0)?.takeIf { it.getString("session_id") == local && !it.getBoolean("running") }
        }
        stage("PHONE_SHARE")
        call("session.share", target(local))
        val workspace = call("workspace.local.list", target(local)).getJSONArray("workspaces").getJSONObject(0)
        call("workspace.bind", target(local).put("workspace_id", workspace.getString("workspace_id")).put("write", true))
        check(call("shell.local.grant", target(local)).getBoolean("enabled"))

        stage("PC_SESSION")
        val remote = waitFor {
            val sessions = call("session.remote.list", JSONObject().put("peer_id", peerId)).getJSONArray("sessions")
            check(sessions.length() <= 1)
            sessions.optJSONObject(0)?.takeIf { !it.getBoolean("running") }
        }.getString("session_id")
        val folder = waitFor {
            call("workspace.remote.list", target(remote)).getJSONArray("workspaces").optJSONObject(0)?.takeIf { it.getBoolean("writable") }
        }
        val grant = waitFor { call("shell.remote.info", target(remote)).takeIf { it.getBoolean("enabled") } }
        val cursor = target(remote)
        var previous = 0L
        var hasHistory = false
        var answered = false
        fun events(): JSONObject {
            val page = call("session.remote.open", cursor)
            val streamId = page.getString("stream_id")
            if (cursor.has("stream_id")) check(cursor.getString("stream_id") == streamId && !page.getBoolean("reset"))
            val events = page.getJSONArray("events")
            for (index in 0 until events.length()) {
                val event = events.getJSONObject(index)
                check(event.getLong("seq") == previous + 1)
                previous++
                if (event.optString("role") == "assistant" && event.optString("type") == "message") {
                    when (event.optString("text")) {
                        "已处理原设备消息" -> hasHistory = true
                        "pc-reply-ok" -> answered = true
                    }
                }
            }
            check(page.getLong("last_seq") == previous)
            cursor.put("stream_id", streamId).put("last_seq", previous)
            return page
        }
        stage("PC_OPEN")
        waitFor { events().takeIf { hasHistory && !it.getBoolean("running") && !it.optBoolean("has_more") } }
        check(!answered)
        afterHistory()
        stage("PC_PROMPT")
        check(call("session.remote.prompt", target(remote).put("text", "phone-to-pc")).getBoolean("accepted"))
        stage("PC_WAIT_REPLY")
        waitFor { events().takeIf { answered && !it.getBoolean("running") } }

        stage("PC_FILE")
        fun file() = target(remote).put("workspace_id", folder.getString("workspace_id")).put("path", "report.txt")
        val original = call("file.remote.read", file())
        check(original.getString("text") == "pc-before")
        stage("PC_WRITE")
        val saved = call("file.remote.write", file().put("text", "pc-after").put("expected_sha256", original.getString("sha256")))
        stage("PC_READ_BACK")
        val latest = call("file.remote.read", file())
        check(latest.getString("text") == "pc-after" && latest.getString("sha256") == saved.getString("sha256"))

        stage("PC_SHELL")
        val job = UUID.randomUUID().toString()
        val request = target(remote).put("grant_id", grant.getString("grant_id")).put("job_id", job)
            .put("issued_at", System.currentTimeMillis()).put("script", "Write-Output 'pc-shell-ok'")
            .put("justification", "核对配对设备的命令回执")
        check(call("shell.remote.submit", request).getString("job_id") == job)
        val receipt = waitFor {
            call("shell.remote.status", target(remote).put("job_id", job)).takeIf { it.getString("state") in setOf("succeeded", "failed", "cancelled") }
        }
        if (receipt.getString("state") != "succeeded") throw RuntimeFailure(receipt.optString("error_code", "SHELL_FAILED"), "电脑命令执行失败")
        val result = receipt.getJSONObject("result")
        check(result.getInt("exit_code") == 0 && result.getString("text").trim() == "pc-shell-ok" && !result.getBoolean("truncated"))
        stage("PHONE_FILE")
        // 电脑最后写回手机文件，随后通过同一数据通道再读电脑文件，确保最后一块回执已经送出。
        waitFor(75) { report.takeIf { it.isFile && it.length() == 11L && it.readText() == "phone-after" } }
        check(call("file.remote.read", file()).getString("text") == "pc-after")
        stage("REVOKE")
        call("session.revoke", target(local))
        check(!call("shell.local.status", target(local)).getBoolean("enabled"))
        check(call("workspace.local.status", target(local)).getJSONArray("workspaces").length() == 0)
    }

    private fun verifyPluginAssets(context: Context, store: RuntimeStore) = with(MobileAuthPreload) {
        val modules = listOf(
            COMPANION_GATEWAY_ASSET_PATH to COMPANION_GATEWAY_GUEST_PATH,
            COMPANION_HOST_ASSET_PATH to COMPANION_HOST_GUEST_PATH,
            COMPANION_RPC_ASSET_PATH to COMPANION_RPC_GUEST_PATH,
            COMPANION_SESSIONS_ASSET_PATH to COMPANION_SESSIONS_GUEST_PATH,
            COMPANION_WORKSPACES_ASSET_PATH to COMPANION_WORKSPACES_GUEST_PATH,
            COMPANION_SHELL_ASSET_PATH to COMPANION_SHELL_GUEST_PATH,
            COMPANION_CLIENT_ASSET_PATH to COMPANION_CLIENT_GUEST_PATH,
            DEVICE_PLUGIN_INDEX_ASSET_PATH to DEVICE_PLUGIN_INDEX_GUEST_PATH,
            DEVICE_PLUGIN_PACKAGE_ASSET_PATH to DEVICE_PLUGIN_PACKAGE_GUEST_PATH,
        )
        modules.forEach { (asset, path) ->
            val installed = File(store.currentRoot, path.removePrefix("/"))
            val packaged = context.assets.open(asset).use { it.readBytes() }
            assertTrue("运行时协同模块未刷新 $asset", installed.isFile && installed.length() == packaged.size.toLong() &&
                installed.readBytes().contentEquals(packaged))
        }
    }

    @Test
    fun originalAndroidDshConversationContinuesThroughDeviceBridge() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        assertTrue("只允许在共存测试包运行", context.packageName.endsWith(".test"))
        val args = InstrumentationRegistry.getArguments()
        val relayPort = args.port("companionRelayPort")
        val modelPort = args.port("companionModelPort")
        val registration = File(context.filesDir, "companion-harness-test-token").readText().trim()
        assertTrue("无效的测试凭据", Regex("^[A-Za-z0-9_-]{32,64}$").matches(registration))
        val store = RuntimeStore(context)
        assertTrue("测试应用须安装 Ubuntu 运行时", store.currentRoot.isDirectory)
        val deviceName = "安卓接力验收"
        val relay = "http://127.0.0.1:$relayPort"
        val owner = register(relay, registration, deviceName, "android", JSONArray(listOf("dsh.snapshot", "dsh.prompt")))
        val peer = register(relay, registration, "接收端验收", "windows", JSONArray())
        val ownerId = owner.getJSONObject("device").getString("id")
        val peerId = peer.getJSONObject("device").getString("id")
        val bridgeToken = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))
        val handoff = CompanionHandoffBridge({ ownerId }) { method, path, body, _ ->
            exchange(relay + path, method, body, bearer = owner.getString("deviceToken"))
        }
        val bridge = DeviceBridgeServer(shizuku = null, runner = DeviceCommandRunner { _, _ ->
            error("测试未启用设备命令")
        }, token = bridgeToken, companionHandoff = handoff::execute)
        withHarness(context, store, bridge, bridgeToken, modelPort) { rpc, homeName ->
            val sessionId = startConversation(rpc, "/root/$homeName")
            val command = { line: String -> rpc("commands/execute", JSONObject().put("agentId", sessionId)
                .put("line", line).put("submittedAttachments", JSONArray())).getJSONObject("result") }
            assertEquals("success", command("/companion-share $peerId").getString("kind"))
            val peerToken = peer.getString("deviceToken")
            val shared = exchange("$relay/v1/sessions", "GET", null, bearer = peerToken).getJSONArray("sessions").getJSONObject(0)
            assertEquals(ownerId, shared.getString("creatorId"))
            assertTrue(shared.getBoolean("handoff"))
            fun task(operation: String, payload: JSONObject): JSONObject {
                val created = exchange("$relay/v1/tasks", "POST", JSONObject().put("requestId", UUID.randomUUID().toString())
                    .put("sessionId", shared.getString("id")).put("targetDeviceId", ownerId).put("operation", operation)
                    .put("payload", payload), bearer = peerToken).getJSONObject("task")
                return waitFor { exchange("$relay/v1/tasks/${created.getString("id")}", "GET", null, bearer = peerToken)
                    .getJSONObject("task").takeIf { it.getString("status") in listOf("succeeded", "failed") } }
                    .also { assertEquals(it.optJSONObject("error")?.optString("code"), "succeeded", it.getString("status")) }
                    .getJSONObject("result")
            }
            waitFor { task("dsh.snapshot", JSONObject()).takeIf { it.toString().contains("已处理原设备消息") } }
            assertTrue(task("dsh.prompt", JSONObject().put("text", "接收设备测试消息")).getBoolean("accepted"))
            waitFor { task("dsh.snapshot", JSONObject()).takeIf { it.toString().contains("已恢复原会话并处理接力消息") } }
            assertEquals("success", command("/companion-share stop").getString("kind"))
            assertEquals(0, exchange("$relay/v1/sessions", "GET", null, bearer = peerToken).getJSONArray("sessions").length())
        }
    }

    private fun startConversation(rpc: (String, JSONObject) -> JSONObject, cwd: String): String {
        val sessionId = rpc("session/create", JSONObject().put("request", JSONObject().put("cwd", cwd))).getString("sessionId")
        rpc("session/prompt", JSONObject().put("request", JSONObject().put("sessionId", sessionId)
            .put("requestId", UUID.randomUUID().toString()).put("mode", "queue")
            .put("content", JSONArray().put(JSONObject().put("type", "text").put("text", "原设备测试消息")))))
        return sessionId
    }

    private fun withHarness(
        context: Context, store: RuntimeStore, bridge: DeviceBridgeServer, bridgeToken: String, modelPort: Int,
        exercise: ((String, JSONObject) -> JSONObject, String) -> Unit,
    ) {
        stage("PREPARE")
        val homeName = ".dsh-handoff-${UUID.randomUUID()}"
        val home = File(store.currentRoot, "root/$homeName")
        assertTrue(home.mkdir())
        var process: Process? = null
        try {
            val profile = File(home, "profiles/web")
            assertTrue(profile.mkdirs())
            // 固定为移动运行时自带的三个 bundle，避免读取日用会话、个人模型配置或其他第三方插件。
            File(profile, "package.json").writeText(JSONObject().put("name", "dsh-companion-test")
                .put("private", true).put("dependencies", JSONObject())
                .put("dsh", JSONObject().put("profile", JSONObject().put("bundles", JSONArray(listOf(
                    "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-harness/dsh-mobile-shizuku",
                )))))
                .toString())
            val fixtureEnv = File(home, "launch-env")
            val webToken = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))
            val authorization = okhttp3.Credentials.basic("dsh-mobile", webToken)
            assertTrue(fixtureEnv.createNewFile())
            android.system.Os.chmod(fixtureEnv.absolutePath, 384)
            fixtureEnv.writeText("""
                export DEEPSEEK_API_KEY=sk-test-${UUID.randomUUID()}
                export DEEPSEEK_BASE_URL=http://127.0.0.1:$modelPort
                export DSH_DEVICE_BRIDGE_PORT=${bridge.localPort}
                export DSH_DEVICE_BRIDGE_TOKEN=$bridgeToken
                export NODE_OPTIONS=--require=${MobileAuthPreload.GUEST_PATH}
                export DSH_MOBILE_AUTH_TOKEN=$webToken
                export DSH_TELEMETRY_DISABLED=1
            """.trimIndent())
            bridge.start()
            val dshPort = ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1")).use { it.localPort }
            val resolver = RuntimeLaunchResolver(context, store, includeCredentials = false)
            // 固定启动脚本，测试目录与端口均作为参数传入。令牌仅在权限受限的测试文件中。
            val launch = resolver.launch(listOf("/bin/sh", "-c",
                "export DSH_HOME=\"\$1\" && cd \"\$1\" && . ./launch-env && exec /usr/local/bin/dsh web --host 127.0.0.1 --port \"\$2\" --no-open",
                "dsh-companion-test", "/root/.dsh", dshPort.toString()))
            // 仅在本次 PRoot 的挂载表中映射标准 DSH 路径，复用正式的会话发布兼容逻辑。
            val argv = launch.argv.toMutableList()
            val index = argv.indexOf("/usr/bin/env")
            check(index > 0 && home.canonicalFile.parentFile == File(store.currentRoot, "root").canonicalFile)
            argv.addAll(index, listOf("-b", "${home.absolutePath}:/root/.dsh"))
            stage("ASSETS")
            verifyPluginAssets(context, store)
            stage("LAUNCH")
            val child = ProcessBuilder(argv).directory(store.currentRoot).redirectErrorStream(true).apply {
                environment().clear()
                environment().putAll(launch.environment)
            }.start()
            process = child
            stage("WAIT_WEB")
            val links = LinkedBlockingQueue<String>(1)
            Thread({
                // 只读管道现有数据，避免终止 PRoot 时与阻塞读取相互等待。
                val buffer = ByteArray(4096)
                var tail = ""
                val link = Regex("(?:^|[\\r\\n])dsh web: (http://127\\.0\\.0\\.1:$dshPort/\\?token=[A-Za-z0-9_-]{43})")
                try {
                    while (child.isAlive) {
                        if (child.inputStream.available() == 0) {
                            Thread.sleep(50)
                            continue
                        }
                        val count = child.inputStream.read(buffer)
                        if (count <= 0) break
                        tail = (tail + String(buffer, 0, count, Charsets.UTF_8)).takeLast(8192)
                        link.find(tail)?.let {
                            links.offer(it.groupValues[1])
                            tail = ""
                        }
                    }
                } catch (_: java.io.IOException) {
                    // 清理进程时管道关闭。
                }
            }, "companion-harness-test-output").apply { isDaemon = true; start() }
            val launchUrl = links.poll(55, TimeUnit.SECONDS)
            assertNotNull("等待 Android DSH 网页宿主启动超时", launchUrl)
            stage("LOGIN")
            val origin = "http://127.0.0.1:$dshPort"
            val cookie = http.newCall(Request.Builder().url(launchUrl!!).header("Authorization", authorization).build()).execute().use { response ->
                assertEquals(303, response.code)
                response.header("Set-Cookie")!!.substringBefore(';')
            }
            stage("WEB_PLUGIN")
            fun localResource(path: String): String {
                val request = Request.Builder().url("$origin/$path").header("Authorization", authorization).header("Cookie", cookie).build()
                return http.newCall(request).execute().use { response ->
                    assertEquals(200, response.code)
                    response.body!!.string()
                }
            }
            // 从本机页面取受限的插件资源版本号，拒绝页面提供的任意地址和重定向。
            val plugin = "@deepseek-harness/dsh-mobile-shizuku"
            val page = localResource("").replace("\\u0026", "&").replace("&amp;", "&")
            val pattern = Regex("plugins/\\?\\?${Regex.escape(plugin)}/client\\.js&rev=[A-Za-z0-9._-]{1,128}")
            val script = localResource(checkNotNull(pattern.find(page)) { "DSH 网页启动清单缺少设备协同模块" }.value)
            check(script.contains(plugin) && script.contains("device-companion")) { "DSH 网页协同模块版本错误" }
            fun rpc(method: String, payload: JSONObject): JSONObject {
                val body = JSONObject().put("type", "client-request").put("rpcId", UUID.randomUUID().toString())
                    .put("method", method).put("payload", JSONObject().put("args", payload))
                val result = exchange("$origin/api/$method", "POST", body, cookie = cookie, origin = origin, basic = authorization).getJSONObject("result")
                assertTrue("DSH $method 失败 ${result.optJSONObject("error")?.optString("code")}", result.getBoolean("ok"))
                return result.getJSONObject("value")
            }
            try {
                exercise(::rpc, homeName)
            } catch (error: RuntimeFailure) {
                stage(phase + "_" + error.code.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{0,63}")) }.orEmpty())
                throw error
            }
        } finally {
            process?.let { child ->
                child.destroy()
                if (!child.waitFor(3, TimeUnit.SECONDS)) {
                    child.destroyForcibly()
                    child.waitFor(3, TimeUnit.SECONDS)
                }
            }
            bridge.stop()
            // 只清理本次自己创建的独立测试主目录。
            home.deleteRecursively()
        }
    }

    private val http = OkHttpClient.Builder().followRedirects(false).readTimeout(25, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build()

    private fun android.os.Bundle.port(name: String): Int = getString(name)?.toIntOrNull()
        ?.takeIf { it in 1024..65535 } ?: error("缺少测试端口 $name")

    private fun register(url: String, token: String, name: String, platform: String, capabilities: JSONArray): JSONObject =
        exchange("$url/v1/devices/register", "POST", JSONObject().put("protocolVersion", 1).put("name", name)
            .put("platform", platform).put("capabilities", capabilities).put("workspaceIds", JSONArray()), bearer = token)

    private fun exchange(url: String, method: String, body: JSONObject?, bearer: String? = null,
                         cookie: String? = null, origin: String? = null, basic: String? = null): JSONObject {
        val builder = Request.Builder().url(url).method(method, body?.toString()?.toRequestBody("application/json".toMediaType()))
        bearer?.let { builder.header("Authorization", "Bearer $it") }
        basic?.let { builder.header("Authorization", it) }
        cookie?.let { builder.header("Cookie", it) }
        origin?.let { builder.header("Origin", it) }
        return http.newCall(builder.build()).execute().use { response ->
            assertTrue("测试请求失败，HTTP ${response.code}", response.isSuccessful)
            JSONObject(response.body!!.string())
        }
    }

    private fun <T> waitFor(seconds: Long = 20, read: () -> T?): T {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds)
        while (System.nanoTime() < deadline) {
            read()?.let { return it }
            Thread.sleep(200)
        }
        throw RuntimeFailure("TEST_TIMEOUT", "原生接力测试等待结果超时")
    }
}
