package io.deepseekharness.mobile.remote

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 互联请求的闭集校验、序列化和幂等语义。 */
class RemoteTaskProtocolTest {
    private fun request(
        requestId: String = "request-1",
        operation: RemoteOperation = RemoteOperation.READ_WORKSPACE_FILE,
        arguments: List<String> = listOf("report.txt"),
    ) = RemoteTaskRequest(
        requestId = requestId,
        taskId = "task-1",
        sessionId = "session-1",
        sourceDeviceId = "phone",
        targetDeviceId = "computer",
        operation = operation,
        workspaceId = "project-a",
        arguments = arguments,
        files = listOf(RemoteFileRef("phone", "project-a", "input.txt")),
    )

    @Test
    fun `请求可以序列化并恢复`() {
        val decoded = RemoteTaskRequest.fromJson(request().toJson())
        assertEquals(request(), decoded)
    }

    @Test
    fun `非法路径和任意 shell 操作不能进入协议`() {
        assertThrows<IllegalArgumentException> {
            RemoteFileRef("phone", "project-a", "../secret.txt")
        }
        assertThrows<IllegalStateException> {
            RemoteTaskRequest.fromJson(
                request(operation = RemoteOperation.DEVICE_INFO).toJson()
                    .put("operation", "shell"),
            )
        }
    }

    @Test
    fun validatesPathsUsingTheCrossPlatformUtf8Contract() {
        val boundary = "中".repeat(78) + "ab.txt"
        assertEquals(boundary, RemoteTaskProtocol.requireRelativePath(boundary))
        assertEquals("docs/📄.txt", RemoteTaskProtocol.requireRelativePath("docs/📄.txt"))
        for (path in listOf(
            "x$boundary", "docs/meeting: notes.md", "com¹.txt", "reports/CON/report.md",
            "docs./notes.md", "docs /notes.md", "docs/\uFEFFnotes.md", "\uD800.txt",
        )) {
            assertThrows<IllegalArgumentException> { RemoteTaskProtocol.requireRelativePath(path) }
        }
    }

    @Test
    fun `重复 requestId 返回原回执且不同摘要被拒绝`() {
        val registry = RemoteTaskRegistry()
        val first = request()
        assertNull(registry.begin(first, "digest-a"))
        val duplicate = registry.begin(first, "digest-a")
        assertEquals(RemoteTaskState.ACCEPTED, duplicate?.state)
        assertThrows<IllegalArgumentException> { registry.begin(first, "digest-b") }
    }

    @Test
    fun `设备能力拒绝未知版本`() {
        assertThrows<IllegalArgumentException> {
            RemoteCapability("computer", version = 2, operations = setOf(RemoteOperation.DEVICE_INFO))
        }
    }

    private inline fun <reified T : Throwable> assertThrows(block: () -> Unit) {
        try {
            block()
        } catch (error: Throwable) {
            if (error is T) return
            throw AssertionError("异常类型不符合预期：${error::class.java.name}", error)
        }
        throw AssertionError("预期抛出 ${T::class.java.name}")
    }
}
