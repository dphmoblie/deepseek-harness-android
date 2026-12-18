package io.deepseekharness.mobile.remote

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * 移动端互联任务的线协议模型。
 *
 * 互联层只负责把一个已经成形的任务送到目标设备。它不替代 Android 设备桥的
 * 权限判断，也不接受任意 Shell 文本。目标设备仍须把允许的操作映射到本机的
 * DeviceCommandRunner、工作区文件策略或其它已有入口。
 */
internal object RemoteTaskProtocol {
    const val VERSION = 1
    const val MAX_ID_LENGTH = 96
    const val MAX_WORKSPACE_ID_LENGTH = 128
    private const val MAX_RELATIVE_PATH_BYTES = 240
    const val MAX_ARGUMENTS = 16
    const val MAX_ARGUMENT_LENGTH = 1024
    const val MAX_PAYLOAD_BYTES = 32 * 1024

    private val ID = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")
    private val WORKSPACE_ID = Regex("^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
    private val INVALID_PATH_CHARACTERS = Regex("""[\\:<>"|?*\x00-\x1f\x7f]""")
    private val RESERVED_PATH_SEGMENT = Regex(
        "^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\\.|$)",
        RegexOption.IGNORE_CASE,
    )

    fun requireId(value: String, field: String): String {
        require(value.length in 1..MAX_ID_LENGTH && ID.matches(value)) {
            "$field 格式无效"
        }
        return value
    }

    fun requireWorkspaceId(value: String): String {
        require(value.length in 1..MAX_WORKSPACE_ID_LENGTH && WORKSPACE_ID.matches(value)) {
            "workspaceId 格式无效"
        }
        return value
    }

    fun requireRelativePath(value: String): String {
        require(isRelativePath(value)) { "相对路径包含非法片段或超出长度限制" }
        return value
    }

    /** 与协同服务的 v1 相对路径规则一致，允许两端通过同一名称读回已列出的文件。 */
    fun isRelativePath(value: String): Boolean =
        value.length in 1..MAX_RELATIVE_PATH_BYTES && !value.startsWith('~') &&
            !INVALID_PATH_CHARACTERS.containsMatchIn(value) &&
            Charsets.UTF_8.newEncoder().canEncode(value) && value.toByteArray(Charsets.UTF_8).size <= MAX_RELATIVE_PATH_BYTES &&
            value.split('/').none { segment ->
                segment.isEmpty() || segment.endsWith('.') || segment != segment.trim { it.isWhitespace() || it == '\uFEFF' } ||
                    RESERVED_PATH_SEGMENT.containsMatchIn(segment)
            }
}

/** 目标设备声明的能力。能力名来自固定注册表，不能由请求方自报。 */
internal data class RemoteCapability(
    val id: String,
    val version: Int = 1,
    val operations: Set<RemoteOperation>,
    val workspaceIds: Set<String> = emptySet(),
) {
    init {
        RemoteTaskProtocol.requireId(id, "设备 ID")
        require(version in 1..RemoteTaskProtocol.VERSION) { "能力版本不受支持" }
        workspaceIds.forEach(RemoteTaskProtocol::requireWorkspaceId)
    }
}

/** 能够跨设备发送的操作。任意 Shell 保留在设备本机桥中。 */
internal enum class RemoteOperation(val wireValue: String) {
    DEVICE_INFO("device.info"),
    FILES_LIST("files.list"),
    READ_WORKSPACE_FILE("files.read"),
    WRITE_WORKSPACE_FILE("files.write"),
    REPLACE_WORKSPACE_FILE("files.replace"),
    ;

    companion object {
        fun fromWire(value: String?): RemoteOperation? = entries.firstOrNull { it.wireValue == value }
    }
}

/** 会话中引用的文件。绝对路径和设备外路径不进入互联协议。 */
internal data class RemoteFileRef(
    val deviceId: String,
    val workspaceId: String,
    val relativePath: String,
    val sha256: String? = null,
) {
    init {
        RemoteTaskProtocol.requireId(deviceId, "文件设备 ID")
        RemoteTaskProtocol.requireWorkspaceId(workspaceId)
        RemoteTaskProtocol.requireRelativePath(relativePath)
        sha256?.let {
            require(it.matches(Regex("^[a-fA-F0-9]{64}$"))) { "sha256 格式无效" }
        }
    }
}

/** 互联任务请求。requestId 是幂等键，重试必须复用它。 */
internal data class RemoteTaskRequest(
    val requestId: String,
    val taskId: String,
    val sessionId: String,
    val sourceDeviceId: String,
    val targetDeviceId: String,
    val operation: RemoteOperation,
    val workspaceId: String? = null,
    val arguments: List<String> = emptyList(),
    val files: List<RemoteFileRef> = emptyList(),
) {
    init {
        RemoteTaskProtocol.requireId(requestId, "requestId")
        RemoteTaskProtocol.requireId(taskId, "taskId")
        RemoteTaskProtocol.requireId(sessionId, "sessionId")
        RemoteTaskProtocol.requireId(sourceDeviceId, "来源设备 ID")
        RemoteTaskProtocol.requireId(targetDeviceId, "目标设备 ID")
        workspaceId?.let(RemoteTaskProtocol::requireWorkspaceId)
        require(arguments.size <= RemoteTaskProtocol.MAX_ARGUMENTS) { "参数数量超限" }
        arguments.forEach { argument ->
            require(argument.length <= RemoteTaskProtocol.MAX_ARGUMENT_LENGTH) { "参数长度超限" }
            require(!argument.contains('\u0000')) { "参数包含非法字符" }
        }
        require(files.size <= RemoteTaskProtocol.MAX_ARGUMENTS) { "文件引用数量超限" }
        if (operation == RemoteOperation.READ_WORKSPACE_FILE || operation == RemoteOperation.WRITE_WORKSPACE_FILE ||
            operation == RemoteOperation.REPLACE_WORKSPACE_FILE
        ) {
            require(workspaceId != null) { "工作区文件操作必须带 workspaceId" }
        }
    }

    fun toJson(): JSONObject = JSONObject()
        .put("protocolVersion", RemoteTaskProtocol.VERSION)
        .put("type", "task.request")
        .put("requestId", requestId)
        .put("taskId", taskId)
        .put("sessionId", sessionId)
        .put("sourceDeviceId", sourceDeviceId)
        .put("targetDeviceId", targetDeviceId)
        .put("operation", operation.wireValue)
        .also { json ->
            workspaceId?.let { json.put("workspaceId", it) }
            json.put("arguments", JSONArray(arguments))
            json.put("files", JSONArray(files.map { file ->
                JSONObject()
                    .put("deviceId", file.deviceId)
                    .put("workspaceId", file.workspaceId)
                    .put("relativePath", file.relativePath)
                    .also { file.sha256?.let { digest -> it.put("sha256", digest) } }
            }))
        }

    companion object {
        fun fromJson(input: JSONObject): RemoteTaskRequest {
            require(input.optInt("protocolVersion", -1) == RemoteTaskProtocol.VERSION) { "互联协议版本不匹配" }
            require(input.optString("type") == "task.request") { "消息类型无效" }
            val operation = RemoteOperation.fromWire(input.optString("operation"))
                ?: error("操作不在互联白名单中")
            val arguments = input.optJSONArray("arguments")?.let { array ->
                List(array.length()) { index -> array.optString(index) }
            } ?: emptyList()
            val files = input.optJSONArray("files")?.let { array ->
                List(array.length()) { index ->
                    val file = array.optJSONObject(index) ?: error("文件引用格式无效")
                    RemoteFileRef(
                        deviceId = file.optString("deviceId"),
                        workspaceId = file.optString("workspaceId"),
                        relativePath = file.optString("relativePath"),
                        sha256 = file.optString("sha256").takeIf { it.isNotEmpty() },
                    )
                }
            } ?: emptyList()
            return RemoteTaskRequest(
                requestId = input.optString("requestId"),
                taskId = input.optString("taskId"),
                sessionId = input.optString("sessionId"),
                sourceDeviceId = input.optString("sourceDeviceId"),
                targetDeviceId = input.optString("targetDeviceId"),
                operation = operation,
                workspaceId = input.optString("workspaceId").takeIf { it.isNotEmpty() },
                arguments = arguments,
                files = files,
            )
        }
    }
}

internal enum class RemoteTaskState(val wireValue: String) {
    ACCEPTED("accepted"),
    RUNNING("running"),
    SUCCEEDED("succeeded"),
    FAILED("failed"),
    UNKNOWN("unknown"),
}

/** 任务回执不包含终端正文或绝对路径，只返回受控状态和错误码。 */
internal data class RemoteTaskReceipt(
    val requestId: String,
    val taskId: String,
    val state: RemoteTaskState,
    val errorCode: String? = null,
    val resultReference: String? = null,
) {
    init {
        RemoteTaskProtocol.requireId(requestId, "requestId")
        RemoteTaskProtocol.requireId(taskId, "taskId")
        errorCode?.let { require(it.matches(Regex("^[A-Z][A-Z0-9_]{0,63}$"))) { "错误码格式无效" } }
        resultReference?.let { RemoteTaskProtocol.requireId(it, "结果引用") }
    }
}

/**
 * 目标设备的任务幂等登记。
 *
 * 只登记请求摘要和最终回执，不自动重放未知状态的外部副作用。相同 requestId
 * 对应不同请求时拒绝，避免网络重试把另一条任务伪装成旧任务。
 */
internal class RemoteTaskRegistry {
    private data class Entry(val fingerprint: String, @Volatile var receipt: RemoteTaskReceipt)
    private val entries = ConcurrentHashMap<String, Entry>()

    fun begin(request: RemoteTaskRequest, fingerprint: String): RemoteTaskReceipt? {
        require(fingerprint.length in 1..128) { "请求摘要格式无效" }
        val accepted = RemoteTaskReceipt(request.requestId, request.taskId, RemoteTaskState.ACCEPTED)
        val previous = entries.putIfAbsent(request.requestId, Entry(fingerprint, accepted))
        if (previous == null) return null
        require(previous.fingerprint == fingerprint) { "requestId 已用于另一条任务" }
        return previous.receipt
    }

    fun update(requestId: String, fingerprint: String, receipt: RemoteTaskReceipt) {
        val entry = entries[requestId] ?: error("任务尚未登记")
        require(entry.fingerprint == fingerprint) { "任务摘要不匹配" }
        require(receipt.requestId == requestId) { "回执 requestId 不匹配" }
        entry.receipt = receipt
    }

    fun get(requestId: String): RemoteTaskReceipt? = entries[requestId]?.receipt
}
