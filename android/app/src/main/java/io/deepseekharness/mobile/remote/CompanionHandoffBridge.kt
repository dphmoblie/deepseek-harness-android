package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONArray
import org.json.JSONObject

/** 把设备桥已认证的会话接力请求翻译成固定网络操作。 */
internal class CompanionHandoffBridge(
    private val localDeviceId: () -> String?,
    private val request: (String, String, JSONObject?, String) -> JSONObject,
) {
    constructor(client: CompanionClient) : this({ client.status().deviceId }, client::request)

    fun execute(param: String): JSONObject {
        if (param.toByteArray(Charsets.UTF_8).size > MAX_REQUEST_BYTES) invalid()
        val input = try {
            JSONObject(param)
        } catch (_: Exception) {
            invalid()
        }
        val deviceId = localDeviceId() ?: throw RuntimeFailure("COMPANION_NOT_CONNECTED", "请先在应用中连接协同服务")
        try {
            return when (input.opt("action")) {
                "identity" -> {
                    onlyFields(input, "action")
                    JSONObject().put("device", JSONObject().put("id", deviceId))
                }
                "share" -> {
                    onlyFields(input, "action", "peerId")
                    val peerId = requireId(input, "peerId")
                    if (peerId == deviceId) invalid()
                    request(
                        "POST", "/v1/sessions",
                        JSONObject().put("title", "DSH 会话接力").put("deviceId", deviceId)
                            .put("memberDeviceIds", JSONArray().put(peerId)).put("handoff", true),
                        deviceId,
                    )
                }
                "revoke" -> {
                    onlyFields(input, "action", "sessionId")
                    val sessionId = requireId(input, "sessionId")
                    request("POST", "/v1/sessions/$sessionId/revoke", JSONObject(), deviceId)
                }
                "next" -> {
                    onlyFields(input, "action")
                    val response = request("GET", "/v1/devices/$deviceId/tasks/handoff", null, deviceId)
                    val tasks = response.optJSONArray("tasks") ?: invalidResponse()
                    JSONObject().put("tasks", JSONArray().also { accepted ->
                        for (index in 0 until minOf(tasks.length(), MAX_TASKS)) {
                            val task = tasks.optJSONObject(index) ?: continue
                            if (isHandoffTask(task, deviceId) && task.optString("status") == "queued") accepted.put(task)
                        }
                    })
                }
                "claim" -> {
                    onlyFields(input, "action", "taskId")
                    val taskId = requireId(input, "taskId")
                    requireHandoffTask(taskId, deviceId)
                    request("POST", "/v1/tasks/$taskId/claim", JSONObject().put("deviceId", deviceId), deviceId)
                }
                "complete" -> {
                    onlyFields(input, "action", "taskId", "completion")
                    val taskId = requireId(input, "taskId")
                    val operation = requireHandoffTask(taskId, deviceId)
                    val body = completion(input.optJSONObject("completion") ?: invalid(), operation)
                    request("POST", "/v1/tasks/$taskId/complete", body.put("deviceId", deviceId), deviceId)
                }
                else -> invalid()
            }
        } catch (failure: CompanionClient.Failure) {
            throw RuntimeFailure(failure.code, failure.message ?: "接力请求失败", failure)
        }
    }

    private fun requireHandoffTask(taskId: String, deviceId: String): String {
        // 从中转取得不可由访客替换的任务类型，再取得或提交任务回执。
        val task = request("GET", "/v1/tasks/$taskId", null, deviceId)
            .optJSONObject("task") ?: invalidResponse()
        if (task.optString("id") != taskId || !isHandoffTask(task, deviceId)) {
            throw RuntimeFailure("HANDOFF_TASK_DENIED", "只允许处理本机的会话接力任务")
        }
        return task.optString("operation")
    }

    private fun completion(input: JSONObject, operation: String): JSONObject {
        return when (input.opt("ok")) {
            false -> {
                onlyFields(input, "ok", "error")
                val error = input.optJSONObject("error") ?: invalid()
                onlyFields(error, "code", "message")
                val code = error.opt("code") as? String ?: invalid()
                if (!ERROR_CODE.matches(code)) invalid()
                JSONObject().put("ok", false).put("error",
                    JSONObject().put("code", code).put("message", "DSH 未能完成接力操作"))
            }
            true -> {
                onlyFields(input, "ok", "result")
                val result = input.optJSONObject("result") ?: invalid()
                val safe = if (operation == PROMPT) {
                    onlyFields(result, "accepted")
                    if (result.opt("accepted") != true) invalid()
                    JSONObject().put("accepted", true)
                } else {
                    snapshot(result)
                }
                JSONObject().put("ok", true).put("result", safe)
            }
            else -> invalid()
        }
    }

    private fun snapshot(input: JSONObject): JSONObject {
        onlyFields(input, "turnState", "messages")
        val state = input.opt("turnState") as? String ?: invalid()
        if (state !in TURN_STATES) invalid()
        val messages = input.optJSONArray("messages") ?: invalid()
        if (messages.length() > MAX_MESSAGES) invalid()
        var totalBytes = 0
        val safe = JSONArray()
        for (index in 0 until messages.length()) {
            val message = messages.optJSONObject(index) ?: invalid()
            onlyFields(message, "role", "text")
            val role = message.opt("role") as? String ?: invalid()
            val text = message.opt("text") as? String ?: invalid()
            val bytes = text.toByteArray(Charsets.UTF_8)
            if (role !in ROLES || bytes.size > MAX_MESSAGE_BYTES || text.contains('\u0000') ||
                String(bytes, Charsets.UTF_8) != text
            ) invalid()
            totalBytes += bytes.size
            if (totalBytes > MAX_SNAPSHOT_BYTES) invalid()
            safe.put(JSONObject().put("role", role).put("text", text))
        }
        return JSONObject().put("turnState", state).put("messages", safe)
    }

    private fun onlyFields(input: JSONObject, vararg keys: String) {
        if (input.keys().asSequence().any { it !in keys }) invalid()
    }

    private fun requireId(input: JSONObject, field: String): String =
        (input.opt(field) as? String)?.takeIf(ID::matches) ?: invalid()

    private fun invalid(): Nothing = throw RuntimeFailure("HANDOFF_INVALID", "会话接力参数无效")

    private fun invalidResponse(): Nothing = throw RuntimeFailure("COMPANION_INVALID_RESPONSE", "互联服务器返回的接力数据无效")

    companion object {
        const val COMMAND = "companionHandoff"
        const val PROMPT = "dsh.prompt"
        const val SNAPSHOT = "dsh.snapshot"
        private const val MAX_REQUEST_BYTES = 198_000
        private const val MAX_TASKS = 3
        private const val MAX_MESSAGES = 20
        private const val MAX_MESSAGE_BYTES = 4 * 1024
        private const val MAX_SNAPSHOT_BYTES = 64 * 1024
        private val OPERATION_NAMES = setOf(PROMPT, SNAPSHOT)
        private val TURN_STATES = setOf("idle", "running")
        private val ROLES = setOf("user", "assistant")
        private val ID = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
        private val ERROR_CODE = Regex("^HANDOFF_[A-Z0-9_]{1,55}$")

        fun isHandoffOperation(operation: String): Boolean = operation in OPERATION_NAMES

        private fun isHandoffTask(task: JSONObject, deviceId: String) =
            ID.matches(task.optString("id")) &&
                isHandoffOperation(task.optString("operation")) &&
                task.optString("targetDeviceId") == deviceId
    }
}
