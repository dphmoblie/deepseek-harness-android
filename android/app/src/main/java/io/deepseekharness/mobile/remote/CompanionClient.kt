package io.deepseekharness.mobile.remote

import android.content.Context
import io.deepseekharness.mobile.runtime.RuntimeCredentialCipher
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import javax.net.ssl.SSLException
import java.util.concurrent.TimeUnit

/**
 * 双端协同服务的 Android 出站客户端。
 *
 * DSH Web 和设备桥继续只监听回环。本类只主动连接互联服务，并且把设备令牌放在
 * Android Keystore 加密的应用私有偏好中。业务调用通过 [request] 进入固定的 v1
 * 资源集合，不能借这个入口发送任意 URL 或 Shell。
 */
internal class CompanionClient(context: Context) {
    data class Status(
        val connected: Boolean,
        val baseUrl: String? = null,
        val deviceId: String? = null,
        val deviceName: String? = null,
        val leaseMs: Long? = null,
        val errorCode: String? = null,
        val harnessWorkspaceEnabled: Boolean = false,
        val harnessWorkspaceWriteEnabled: Boolean = false,
    ) {
        fun toJson(): JSONObject = JSONObject()
            .put("connected", connected)
            .put("harnessWorkspaceEnabled", harnessWorkspaceEnabled)
            .put("harnessWorkspaceWriteEnabled", harnessWorkspaceWriteEnabled)
            .also { json ->
                baseUrl?.let { json.put("baseUrl", it) }
                deviceId?.let { json.put("deviceId", it) }
                deviceName?.let { json.put("deviceName", it) }
                leaseMs?.let { json.put("leaseMs", it) }
                errorCode?.let { json.put("errorCode", it) }
            }
    }

    class Failure(val code: String, message: String, cause: Throwable? = null) : IOException(message, cause)

    private val appContext = context.applicationContext
    internal val gateway = CompanionGateway(appContext, CompanionDeviceIdentity())
    private val prefs = appContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
    private val cipher = RuntimeCredentialCipher()
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(40, TimeUnit.SECONDS)
        .build()

    private data class Identity(val baseUrl: HttpUrl, val deviceId: String, val token: String)

    private val stateLock = Any()
    @Volatile private var closed = false
    @Volatile private var identity: Identity? = loadIdentity()
    @Volatile private var status = loadStatus()

    fun status(): Status = status

    fun setHarnessWorkspaceEnabled(enabled: Boolean) {
        synchronized(stateLock) {
            requireOpen()
            prefs.edit().putBoolean(KEY_HARNESS_WORKSPACE, enabled).also { if (!enabled) it.remove(KEY_HARNESS_WORKSPACE_WRITE) }.apply()
            status = status.copy(harnessWorkspaceEnabled = enabled, harnessWorkspaceWriteEnabled = enabled && status.harnessWorkspaceWriteEnabled)
        }
    }

    fun setHarnessWorkspaceWriteEnabled(enabled: Boolean) {
        synchronized(stateLock) {
            requireOpen()
            if (enabled && (!status.harnessWorkspaceEnabled || identity == null)) {
                throw Failure("WORKSPACE_MISMATCH", "请先开启手机工作区共享")
            }
            prefs.edit().putBoolean(KEY_HARNESS_WORKSPACE_WRITE, enabled).apply()
            status = status.copy(harnessWorkspaceWriteEnabled = enabled)
        }
    }

    /** 刷新设备能力和工作区租约，避免运行时版本或工作区切换后服务端仍使用旧快照。 */
    internal fun heartbeat(expectedDeviceId: String, capabilities: JSONArray, workspaceIds: JSONArray): JSONObject {
        val current = requireIdentity()
        if (current.deviceId != expectedDeviceId) throw Failure("COMPANION_NOT_CONNECTED", "互联设备已更换")
        return heartbeat(current, status.deviceName ?: "Android 手机", capabilities, workspaceIds)
    }

    private fun heartbeat(current: Identity, name: String, capabilities: JSONArray, workspaceIds: JSONArray): JSONObject {
        val response = send(current, "POST", "/v1/devices/${current.deviceId}/heartbeat", JSONObject()
            .put("deviceId", current.deviceId)
            .put("name", name)
            .put("capabilities", capabilities)
            .put("workspaceIds", workspaceIds))
        val device = response.optJSONObject("device")
        if (device?.optString("id") != current.deviceId) {
            updateStatus(current, "COMPANION_INVALID_RESPONSE")
            throw Failure("COMPANION_INVALID_RESPONSE", "互联服务返回了不同的设备身份")
        }
        synchronized(stateLock) {
            if (closed || identity !== current) throw Failure("COMPANION_NOT_CONNECTED", "互联设备已更换")
            status = status.copy(connected = true, errorCode = null)
        }
        return response
    }

    @Synchronized
    fun connect(
        baseUrl: String,
        registrationToken: String,
        name: String,
        capabilities: JSONArray,
        workspaceIds: JSONArray = JSONArray(),
    ) {
        requireOpen()
        val url = requireBaseUrl(baseUrl)
        require(name.trim().length in 1..MAX_NAME_LENGTH) { "设备名称长度无效" }
        require(capabilities.length() <= MAX_CAPABILITIES) { "设备能力数量超限" }

        val previous = identity
        if (previous?.baseUrl == url) {
            try {
                heartbeat(previous, name.trim(), capabilities, workspaceIds)
                return
            } catch (failure: Failure) {
                // 暂时离线或服务器故障时继续保留设备身份，避免重建设备。
                if (failure.code != "UNAUTHENTICATED" && failure.code != "COMPANION_HTTP_401") throw failure
            }
        }
        if (!REGISTRATION_TOKEN.matches(registrationToken)) {
            throw Failure("COMPANION_TOKEN_INVALID", "请输入有效的协同登记凭据")
        }
        val body = JSONObject()
            .put("protocolVersion", RemoteTaskProtocol.VERSION)
            .put("name", name.trim())
            .put("platform", "android")
            .put("capabilities", capabilities)
            .put("workspaceIds", JSONArray().apply {
                if ((0 until workspaceIds.length()).any { workspaceIds.optString(it) == CompanionWorker.ANDROID_PRIVATE_WORKSPACE_ID }) {
                    put(CompanionWorker.ANDROID_PRIVATE_WORKSPACE_ID)
                }
            })
        val response = executeRequest(
            method = "POST",
            url = url.newBuilder().addPathSegments("v1/devices/register").build(),
            token = registrationToken,
            body = body,
        )
        val device = response.optJSONObject("device") ?: throw Failure("COMPANION_INVALID_RESPONSE", "互联服务未返回设备信息")
        val deviceId = device.optString("id").takeIf(DEVICE_ID::matches)
            ?: throw Failure("COMPANION_INVALID_RESPONSE", "互联服务未返回设备 ID")
        val deviceToken = response.optString("deviceToken").takeIf(DEVICE_TOKEN::matches)
            ?: throw Failure("COMPANION_INVALID_RESPONSE", "互联服务未返回设备凭据")
        if (response.optInt("protocolVersion") != RemoteTaskProtocol.VERSION) {
            throw Failure("INCOMPATIBLE_PROTOCOL", "互联协议版本不兼容")
        }

        val stored = try {
            cipher.encrypt(deviceToken.toByteArray(Charsets.UTF_8))
        } catch (error: Exception) {
            throw Failure("COMPANION_STORAGE_FAILED", "无法安全保存协同设备凭据", error)
        }
        synchronized(stateLock) {
            requireOpen()
            val endpoint = url.toString().removeSuffix("/")
            val deviceName = device.optString("name", name.trim()).take(MAX_NAME_LENGTH)
            val leaseMs = response.optLong("leaseMs").takeIf { it > 0L }
            // 新端点或新身份会重新使用默认的隔离目录设置。
            prefs.edit()
                .putString(KEY_BASE_URL, endpoint)
                .putString(KEY_DEVICE_ID, deviceId)
                .putString(KEY_DEVICE_NAME, deviceName)
                .putString(KEY_DEVICE_TOKEN, stored)
                .putLong(KEY_LEASE_MS, leaseMs ?: 0L)
                .remove(KEY_HARNESS_WORKSPACE)
                .remove(KEY_HARNESS_WORKSPACE_WRITE)
                .apply()
            identity = Identity(url, deviceId, deviceToken)
            status = Status(connected = true, baseUrl = endpoint, deviceId = deviceId, deviceName = deviceName, leaseMs = leaseMs)
        }
    }

    @Synchronized
    fun disconnect() {
        synchronized(stateLock) {
            requireOpen()
            prefs.edit().clear().apply()
            identity = null
            status = Status(connected = false)
        }
        client.dispatcher.cancelAll()
    }

    /** WebView 只访问用户操作；领取、回执和心跳都留在原生执行器内。 */
    fun requestFromUi(method: String, path: String, body: JSONObject? = null): JSONObject {
        val normalized = method.trim().uppercase()
        val allowed = when (normalized) {
            "GET" -> path == "/v1/devices" || path == "/v1/sessions" ||
                UI_READ_PATH.matches(path) || SESSION_TASK_PAGE_PATH.matches(path)
            "POST" -> path == "/v1/sessions" || path == "/v1/tasks" || UI_WRITE_PATH.matches(path)
            else -> false
        }
        if (!allowed) throw Failure("COMPANION_REQUEST_INVALID", "互联资源不在应用界面允许的范围内")
        return request(normalized, path, body)
    }

    fun request(method: String, path: String, body: JSONObject? = null, expectedDeviceId: String? = null): JSONObject {
        val normalizedMethod = method.trim().uppercase()
        require(normalizedMethod in SUPPORTED_METHODS) { "互联请求方法不受支持" }
        val normalizedPath = requirePath(normalizedMethod, path)
        val current = requireIdentity()
        if (expectedDeviceId != null && current.deviceId != expectedDeviceId) {
            throw Failure("COMPANION_NOT_CONNECTED", "互联设备已更换")
        }
        return send(current, normalizedMethod, normalizedPath, body)
    }

    fun close() {
        synchronized(stateLock) { closed = true }
        gateway.close()
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
    }

    private fun requireOpen() {
        if (closed) throw Failure("COMPANION_NOT_CONNECTED", "互联连接已关闭")
    }

    private fun requireIdentity(): Identity {
        requireOpen()
        return identity ?: throw Failure("COMPANION_NOT_CONNECTED", "尚未连接互联设备")
    }

    private fun send(current: Identity, method: String, path: String, body: JSONObject?): JSONObject {
        val url = current.baseUrl.newBuilder()
            .addEncodedPathSegments(path.substringBefore('?').removePrefix("/"))
            .encodedQuery(path.substringAfter('?', "").ifEmpty { null })
            .build()
        val response = try {
            executeRequest(method, url, current.token, body)
        } catch (failure: Failure) {
            when (failure.code) {
                "COMPANION_NETWORK_UNAVAILABLE", "COMPANION_TLS_FAILED", "UNAUTHENTICATED", "COMPANION_HTTP_401" ->
                    updateStatus(current, failure.code)
            }
            throw failure
        }
        synchronized(stateLock) {
            if (closed || identity !== current) throw Failure("COMPANION_NOT_CONNECTED", "互联设备已更换")
        }
        return response
    }

    private fun updateStatus(current: Identity, code: String) {
        synchronized(stateLock) {
            if (!closed && identity === current) status = status.copy(connected = false, errorCode = code)
        }
    }

    private fun executeRequest(method: String, url: HttpUrl, token: String, body: JSONObject?): JSONObject {
        val builder = Request.Builder().url(url).header("Authorization", "Bearer $token")
        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post((body ?: JSONObject()).toString().toRequestBody(JSON_MEDIA_TYPE))
            else -> error("未实现的互联请求方法")
        }
        try {
            return client.newCall(builder.build()).execute().use { response ->
                val responseBody = readResponseBody(response)
                val json = try {
                    JSONObject(responseBody.ifEmpty { "{}" })
                } catch (error: Exception) {
                    throw Failure("COMPANION_INVALID_RESPONSE", "互联服务响应格式无效", error)
                }
                if (!response.isSuccessful) {
                    val error = json.optJSONObject("error")
                    val code = if (response.code == 401) "UNAUTHENTICATED" else
                        error?.optString("code")?.takeIf { value -> value.matches(ERROR_CODE) }
                            ?: "COMPANION_HTTP_${response.code}"
                    throw Failure(code, "互联服务请求失败")
                }
                json
            }
        } catch (failure: Failure) {
            throw failure
        } catch (error: SSLException) {
            throw Failure("COMPANION_TLS_FAILED", "无法建立协同服务的 HTTPS 连接", error)
        } catch (error: IOException) {
            throw Failure("COMPANION_NETWORK_UNAVAILABLE", "互联服务不可达", error)
        }
    }

    private fun storedToken(): String? = prefs.getString(KEY_DEVICE_TOKEN, null)?.let {
        runCatching { String(cipher.decrypt(it), Charsets.UTF_8) }.getOrNull()
    }

    /** 在解析 JSON 前按字节上限读取，避免把远端任意大响应交给 JSONObject。 */
    private fun readResponseBody(response: okhttp3.Response): String {
        val body = response.body ?: return ""
        val bytes = body.byteStream().use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8 * 1024)
            var total = 0
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                if (total > MAX_RESPONSE_BYTES) throw Failure("COMPANION_RESPONSE_TOO_LARGE", "互联服务响应过大")
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
        return String(bytes, Charsets.UTF_8)
    }

    private fun loadIdentity(): Identity? = runCatching {
        val baseUrl = requireBaseUrl(prefs.getString(KEY_BASE_URL, null) ?: return@runCatching null)
        val deviceId = prefs.getString(KEY_DEVICE_ID, null)?.takeIf(DEVICE_ID::matches) ?: return@runCatching null
        val token = storedToken()?.takeIf(DEVICE_TOKEN::matches) ?: return@runCatching null
        Identity(baseUrl, deviceId, token)
    }.getOrNull()

    private fun loadStatus(): Status {
        val current = identity ?: return Status(connected = false)
        return Status(
            connected = false,
            baseUrl = current.baseUrl.toString().removeSuffix("/"),
            deviceId = current.deviceId,
            deviceName = prefs.getString(KEY_DEVICE_NAME, null),
            leaseMs = prefs.getLong(KEY_LEASE_MS, 0L).takeIf { it > 0L },
            harnessWorkspaceEnabled = prefs.getBoolean(KEY_HARNESS_WORKSPACE, false),
            harnessWorkspaceWriteEnabled = prefs.getBoolean(KEY_HARNESS_WORKSPACE, false) && prefs.getBoolean(KEY_HARNESS_WORKSPACE_WRITE, false),
        )
    }

    private fun requireBaseUrl(value: String): HttpUrl {
        val parsed = value.trim().toHttpUrlOrNull() ?: throw Failure("COMPANION_URL_INVALID", "互联地址格式无效")
        val host = parsed.host
        val loopback = host == "127.0.0.1" || host == "localhost" || host == "::1"
        if (parsed.scheme != "https" && !(parsed.scheme == "http" && loopback)) {
            throw Failure("COMPANION_URL_INVALID", "互联连接必须使用 HTTPS，回环测试可使用 HTTP")
        }
        if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty() || parsed.query != null ||
            parsed.fragment != null || parsed.encodedPath != "/"
        ) {
            throw Failure("COMPANION_URL_INVALID", "互联地址只接受服务源地址")
        }
        return parsed
    }

    private fun requirePath(method: String, value: String): String {
        require(value.length in 1..MAX_PATH_LENGTH && value.startsWith("/v1/")) { "互联路径格式无效" }
        require(!value.contains("..") && !value.contains('\\') && !value.contains('#')) {
            "互联路径包含非法片段"
        }
        if (method == "GET" && SESSION_TASK_PAGE_PATH.matches(value)) return value
        val allowed = value == "/v1/devices" || value == "/v1/sessions" || value == "/v1/tasks" ||
            value.matches(Regex("^/v1/devices/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}/(heartbeat|tasks/(next|handoff))$")) ||
            value.matches(Regex("^/v1/(devices|sessions)/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")) ||
            value.matches(Regex("^/v1/tasks/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")) ||
            value.matches(Regex("^/v1/sessions/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}/(members|revoke)$")) ||
            value.matches(Regex("^/v1/tasks/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}/(claim|progress|complete|cancel)$"))
        require(allowed) { "互联资源不在 Android 白名单中" }
        return value
    }

    private companion object {
        const val PREFERENCES = "dsh-companion-v1"
        const val KEY_BASE_URL = "baseUrl"
        const val KEY_DEVICE_ID = "deviceId"
        const val KEY_DEVICE_NAME = "deviceName"
        const val KEY_DEVICE_TOKEN = "deviceToken"
        const val KEY_LEASE_MS = "leaseMs"
        const val KEY_HARNESS_WORKSPACE = "harnessWorkspaceEnabled"
        const val KEY_HARNESS_WORKSPACE_WRITE = "harnessWorkspaceWriteEnabled"
        const val MAX_NAME_LENGTH = 80
        const val MAX_CAPABILITIES = 64
        const val MAX_RESPONSE_BYTES = 2 * 1024 * 1024
        const val MAX_PATH_LENGTH = 256
        val SUPPORTED_METHODS = setOf("GET", "POST")
        val DEVICE_ID = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
        val DEVICE_TOKEN = Regex("^[A-Za-z0-9_-]{43}$")
        val REGISTRATION_TOKEN = Regex("^[\\x21-\\x7e]{16,256}$")
        val UI_READ_PATH = Regex("^/v1/(sessions|tasks)/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
        val SESSION_TASK_PAGE_PATH = Regex(
            "^/v1/sessions/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\\?limit=([1-9][0-9]?|100)(&before=[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$",
        )
        val UI_WRITE_PATH = Regex("^/v1/(sessions/[A-Za-z0-9][A-Za-z0-9._-]{0,63}/members|tasks/[A-Za-z0-9][A-Za-z0-9._-]{0,63}/cancel)$")
        val ERROR_CODE = Regex("^[A-Z][A-Z0-9_]{0,63}$")
        val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
