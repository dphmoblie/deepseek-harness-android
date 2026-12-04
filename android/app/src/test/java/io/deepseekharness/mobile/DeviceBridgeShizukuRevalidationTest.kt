package io.deepseekharness.mobile

import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.shizuku.DeviceCommand
import io.deepseekharness.mobile.shizuku.DeviceCommandRunner
import io.deepseekharness.mobile.shizuku.HighRiskCategory
import io.deepseekharness.mobile.shizuku.HighRiskPermissions
import io.deepseekharness.mobile.shizuku.RootCommandGuard
import io.deepseekharness.mobile.virtualscreen.VirtualScreenShellPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class DeviceBridgeShizukuRevalidationTest {
    private val script = "value=\$(echo ready); echo \"\$value\""
    private val allowed = HighRiskPermissions(
        enabled = true,
        categories = mapOf(HighRiskCategory.DYNAMIC_SHELL_EVAL to true),
    )

    @Test
    fun `等待会话期间关闭总开关或细分权限后不下发脚本并释放会话与槽位`() {
        for (revoked in listOf(HighRiskPermissions.ALL_DISABLED, HighRiskPermissions(enabled = true))) {
            val permissions = AtomicReference(allowed)
            val writes = AtomicInteger()
            val closes = AtomicInteger()
            val sessionCreating = CountDownLatch(1)
            val finishCreating = CountDownLatch(1)
            val executor = Executors.newSingleThreadExecutor()
            val bridge = bridge(permissions::get, writes)
            try {
                RootCommandGuard.verifyShizukuPermitted(script, permissions.get())
                val result = executor.submit<String> {
                    failureCode {
                        bridge.runShizukuOneShot(
                            DeviceCommand.SHELL,
                            script,
                            createSession = {
                                sessionCreating.countDown()
                                check(finishCreating.await(5, TimeUnit.SECONDS))
                                "fake-session"
                            },
                            closeSession = { closes.incrementAndGet() },
                        )
                    }
                }
                assertTrue(sessionCreating.await(5, TimeUnit.SECONDS))
                permissions.set(revoked)
                finishCreating.countDown()
                assertEquals("ROOT_SECURITY_VIOLATION", result.get(5, TimeUnit.SECONDS))
                assertEquals(0, writes.get())
                assertEquals(1, closes.get())

                permissions.set(allowed)
                repeat(3) {
                    assertEquals("TEST_RUNNER_REACHED", failureCode {
                        bridge.runShizukuOneShot(
                            DeviceCommand.SHELL,
                            script,
                            createSession = { "fake-session" },
                            closeSession = { closes.incrementAndGet() },
                        )
                    })
                }
                assertEquals(3, writes.get())
                assertEquals(4, closes.get())
            } finally {
                finishCreating.countDown()
                executor.shutdownNow()
                bridge.stop()
            }
        }
    }

    @Test
    fun `到达延迟写入器后撤销命令权限仍不产生写入`() {
        for (revoked in listOf(HighRiskPermissions.ALL_DISABLED, HighRiskPermissions(enabled = true))) {
            val permissions = AtomicReference(allowed)
            val writes = AtomicInteger()
            var writerReached = false
            var closed = false
            val bridge = bridge(permissions::get, writes, beforePrepare = {
                writerReached = true
                permissions.set(revoked)
            })
            try {
                assertEquals("ROOT_SECURITY_VIOLATION", failureCode {
                    bridge.runShizukuOneShot(
                        DeviceCommand.SHELL,
                        script,
                        createSession = { "fake-session" },
                        closeSession = { closed = true },
                    )
                })
                assertTrue(writerReached)
                assertEquals(0, writes.get())
                assertTrue(closed)
            } finally {
                bridge.stop()
            }
        }
    }

    @Test
    fun `延迟写入前撤销文件权限会恢复投递区与大小限制`() {
        val filesAllowed = HighRiskPermissions(
            enabled = true,
            categories = mapOf(HighRiskCategory.DEVICE_FILE_UNRESTRICTED to true),
        )
        val mediumContent = Base64.getEncoder().encodeToString(ByteArray(129 * 1024))
        for (revoked in listOf(HighRiskPermissions.ALL_DISABLED, HighRiskPermissions(enabled = true))) {
            val permissions = AtomicReference(filesAllowed)
            val writes = AtomicInteger()
            var writerReached = false
            val closes = AtomicInteger()
            val bridge = bridge(permissions::get, writes, beforePrepare = {
                writerReached = true
                permissions.set(revoked)
            })
            try {
                for ((command, param) in listOf(
                    DeviceCommand.FILE_LIST to """{"root":"device","path":""}""",
                    DeviceCommand.FILE_UPLOAD to """{"root":"outbox","path":"medium.bin","contentBase64":"$mediumContent"}""",
                )) {
                    permissions.set(filesAllowed)
                    writerReached = false
                    assertEquals("DEVICE_FILE_INVALID", failureCode {
                        bridge.runShizukuOneShot(
                            command,
                            param,
                            createSession = { "fake-session" },
                            closeSession = { closes.incrementAndGet() },
                        )
                    })
                    assertTrue(writerReached)
                }
                assertEquals(0, writes.get())
                assertEquals(2, closes.get())

                // 撤权只收回额外范围，普通投递区小文件仍可交给假写入器。
                assertEquals("TEST_RUNNER_REACHED", failureCode {
                    bridge.runShizukuOneShot(
                        DeviceCommand.FILE_UPLOAD,
                        """{"root":"outbox","path":"small.txt","contentBase64":"b2s="}""",
                        createSession = { "fake-session" },
                        closeSession = { closes.incrementAndGet() },
                    )
                })
                assertEquals(1, writes.get())
                assertEquals(3, closes.get())
            } finally {
                bridge.stop()
            }
        }
    }

    @Test
    fun `会话创建后关闭 AI Shell 会拒绝 Shell 与后台任务`() {
        for (command in listOf(DeviceCommand.SHELL, DeviceCommand.BACKGROUND_TASKS)) {
            var shellEnabled = true
            val writes = AtomicInteger()
            val bridge = bridge({ allowed }, writes, { shellEnabled })
            var closed = false
            try {
                assertEquals("DEVICE_SHELL_DISABLED", failureCode {
                    bridge.runShizukuOneShot(
                        command,
                        "echo ready",
                        createSession = { shellEnabled = false; "fake-session" },
                        closeSession = { closed = true },
                    )
                })
                assertEquals(0, writes.get())
                assertTrue(closed)
            } finally {
                bridge.stop()
            }
        }
    }

    @Test
    fun `副屏会话创建后撤销主屏权限会拒绝下发`() {
        var permissions = HighRiskPermissions(
            enabled = true,
            categories = mapOf(HighRiskCategory.VIRTUAL_SCREEN_UNRESTRICTED to true),
        )
        val writes = AtomicInteger()
        val bridge = bridge({ permissions }, writes)
        var closed = false
        try {
            assertEquals(VirtualScreenShellPolicy.DISPLAY_INVALID_CODE, failureCode {
                bridge.runShizukuOneShot(
                    DeviceCommand.SHELL,
                    VirtualScreenShellPolicy.command("echo ready", 0),
                    script = "echo ready",
                    virtualScreenDisplayId = 0,
                    createSession = { permissions = HighRiskPermissions.ALL_DISABLED; "fake-session" },
                    closeSession = { closed = true },
                )
            })
            assertEquals(0, writes.get())
            assertTrue(closed)
        } finally {
            bridge.stop()
        }
    }

    @Test
    fun `晚校验使用原始脚本而执行器收到合成脚本`() {
        val original = "echo ready"
        val synthesized = "display_id=\$(echo 38); $original"
        var written = ""
        val runner = DeviceCommandRunner { _, prepareData ->
            written = String(prepareData(), Charsets.US_ASCII)
            throw RuntimeFailure("TEST_RUNNER_REACHED", "测试写入器只记录文本，不执行命令")
        }
        val bridge = DeviceBridgeServer(null, runner, "T".repeat(43), shellEnabled = { true })
        try {
            assertEquals("TEST_RUNNER_REACHED", failureCode {
                bridge.runShizukuOneShot(
                    DeviceCommand.SHELL,
                    synthesized,
                    script = original,
                    virtualScreenDisplayId = 38,
                    createSession = { "fake-session" },
                    closeSession = {},
                )
            })
            assertTrue(written.contains(Base64.getEncoder().encodeToString(synthesized.toByteArray(Charsets.UTF_8))))
        } finally {
            bridge.stop()
        }
    }

    private fun bridge(
        permissions: () -> HighRiskPermissions,
        writes: AtomicInteger,
        shellEnabled: () -> Boolean = { true },
        beforePrepare: () -> Unit = {},
    ) = DeviceBridgeServer(
        shizuku = null,
        runner = DeviceCommandRunner { _, prepareData ->
            beforePrepare()
            prepareData()
            writes.incrementAndGet()
            throw RuntimeFailure("TEST_RUNNER_REACHED", "测试写入器不执行命令")
        },
        token = "T".repeat(43),
        shellEnabled = shellEnabled,
        highRiskPermissionsProvider = permissions,
    )

    private fun failureCode(block: () -> Unit): String {
        try {
            block()
            fail("应返回受控失败")
        } catch (failure: RuntimeFailure) {
            return failure.code
        }
        error("unreachable")
    }
}
