package io.deepseekharness.mobile

import io.deepseekharness.mobile.SystemAssistant.Status
import org.junit.Assert.assertEquals
import org.junit.Test

class SystemAssistantTest {
    @Test
    fun `旧系统按完整包名匹配普通版与共存版，组件名支持缩写`() {
        val pkg = "example.assist"
        assertEquals(Status.DEFAULT, SystemAssistant.legacyStatus(null, "$pkg/.Entry", pkg))
        assertEquals(Status.DEFAULT, SystemAssistant.legacyStatus(null, "$pkg.test/$pkg.Entry", "$pkg.test"))
        assertEquals(Status.OTHER, SystemAssistant.legacyStatus(null, "$pkg.test/$pkg.Entry", pkg))
        assertEquals(Status.OTHER, SystemAssistant.legacyStatus(null, "", pkg))
    }

    @Test
    fun `读取失败不能冒充未设置，格式非法和超长时不信任结果`() {
        assertEquals(Status.UNAVAILABLE, SystemAssistant.legacyStatus(false, null, "example.app"))
        for (value in listOf(null, "example.app", "example.app/", "example.app/a/b", "example.app/.A\n", "example.app/" + "X".repeat(512))) {
            assertEquals(Status.UNKNOWN, SystemAssistant.legacyStatus(null, value, "example.app"))
        }
    }
}
