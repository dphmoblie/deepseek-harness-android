package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class RuntimeValidationTest {
    @Test
    fun acceptsEmptySourceForBundledRuntime() {
        val source = RuntimeValidation.source("", "")
        assertEquals(true, source.isBundled)
        assertEquals(null, source.manifestUrl)
        assertEquals(null, source.manifestSha256)
    }

    @Test
    fun normalizesDigestAndHttpsSource() {
        val source = RuntimeValidation.source(
            "https://downloads.example.invalid/runtime.json",
            "A".repeat(64),
        )
        assertEquals("a".repeat(64), source.manifestSha256)
        assertEquals("https", source.manifestUrl?.scheme)
    }

    @Test
    fun rejectsCredentialsFragmentsAndPrivateLiteralHosts() {
        listOf(
            "https://user@example.invalid/runtime.json",
            "https://example.invalid/runtime.json#fragment",
            "https://127.0.0.1/runtime.json",
            "https://${ipv4Literal(192, 168, 1, 1)}/runtime.json",
            "https://localhost/runtime.json",
        ).forEach { value ->
            assertThrows(RuntimeFailure::class.java) {
                RuntimeValidation.source(value, "a".repeat(64))
            }
        }
    }

    @Test
    fun rejectsInvalidSettingsBounds() {
        assertThrows(RuntimeFailure::class.java) {
            RuntimeValidation.settings(
                "https://downloads.example.invalid/runtime.json",
                "a".repeat(64),
                keepScreenAwake = false,
                terminalFontSize = 25,
            )
        }
    }

    @Test
    fun rejectsPartiallyConfiguredSource() {
        assertThrows(RuntimeFailure::class.java) {
            RuntimeValidation.source("https://downloads.example.invalid/runtime.json", "")
        }
        assertThrows(RuntimeFailure::class.java) {
            RuntimeValidation.source("", "a".repeat(64))
        }
    }

    @Test
    fun defaultsBackgroundKeepAliveToDisabled() {
        // 旧配置与旧前端都不传该字段：默认关闭，不改变既有行为。
        val legacy = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
        )
        assertEquals(false, legacy.keepRuntimeInBackground)
        assertFalse(legacy.keepRuntimeInBackground)

        val enabled = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
            keepRuntimeInBackground = true,
        )
        assertTrue(enabled.keepRuntimeInBackground)
        // 数据类默认值同样为 false，避免漏传时被当成开启。
        assertFalse(
            RuntimeSettings(
                manifestUrl = "",
                manifestSha256 = "",
                keepScreenAwake = false,
                terminalFontSize = 14,
            ).keepRuntimeInBackground,
        )
    }

    @Test
    fun defaultsOverlayBallToDisabled() {
        // 旧配置与旧前端都不传该字段：默认关闭，老版本升级上来的用户不会突然多出一个悬浮球。
        val legacy = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
        )
        assertEquals(false, legacy.overlayBallEnabled)
        assertFalse(legacy.overlayBallEnabled)

        val enabled = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
            overlayBallEnabled = true,
        )
        assertTrue(enabled.overlayBallEnabled)
        // 数据类默认值同样为 false，避免漏传时被当成开启。
        assertFalse(
            RuntimeSettings(
                manifestUrl = "",
                manifestSha256 = "",
                keepScreenAwake = false,
                terminalFontSize = 14,
            ).overlayBallEnabled,
        )
    }

    @Test
    fun defaultsPrewarmHarnessToDisabled() {
        // 旧配置与旧前端都不传该字段：默认关闭，升级不会替用户打开一个常驻占用资源的预启动。
        val legacy = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
        )
        assertEquals(false, legacy.prewarmHarness)
        assertFalse(legacy.prewarmHarness)

        val enabled = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
            prewarmHarness = true,
        )
        assertTrue(enabled.prewarmHarness)
        // 预启动是独立开关：只开它不应顺带打开另外两个同类布尔设置。
        assertFalse(enabled.keepRuntimeInBackground)
        assertFalse(enabled.overlayBallEnabled)
        // 数据类默认值同样为 false，避免漏传时被当成开启。
        assertFalse(
            RuntimeSettings(
                manifestUrl = "",
                manifestSha256 = "",
                keepScreenAwake = false,
                terminalFontSize = 14,
            ).prewarmHarness,
        )
    }

    @Test
    fun defaultsPageNetworkAccessToAppOnly() {
        // 旧配置与旧前端都不传该字段：默认只连本机，升级后页面的网络出口不变。
        val legacy = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
        )
        assertEquals(PageNetworkAccess.APP, legacy.pageNetworkAccess)
        // 数据类默认值同样只连本机，避免漏传时被当成放开。
        assertEquals(
            PageNetworkAccess.APP,
            RuntimeSettings(
                manifestUrl = "",
                manifestSha256 = "",
                keepScreenAwake = false,
                terminalFontSize = 14,
            ).pageNetworkAccess,
        )

        val all = RuntimeValidation.settings(
            "https://downloads.example.invalid/runtime.json",
            "a".repeat(64),
            keepScreenAwake = true,
            terminalFontSize = 14,
            pageNetworkAccess = PageNetworkAccess.ALL,
        )
        assertEquals(PageNetworkAccess.ALL, all.pageNetworkAccess)
        // 档位与另外三个布尔设置互不影响。
        assertFalse(all.prewarmHarness)
        assertFalse(all.overlayBallEnabled)
    }

    @Test
    fun parsesOnlyKnownPageNetworkAccessWireValues() {
        assertEquals(PageNetworkAccess.APP, PageNetworkAccess.parse("app"))
        assertEquals(PageNetworkAccess.HTTP, PageNetworkAccess.parse("http"))
        assertEquals(PageNetworkAccess.HTTPS, PageNetworkAccess.parse("https"))
        assertEquals(PageNetworkAccess.ALL, PageNetworkAccess.parse("all"))
        assertNull(PageNetworkAccess.parse("lan"))
        for (mode in PageNetworkAccess.entries) {
            assertEquals(mode, PageNetworkAccess.fromStored(mode.wireValue))
        }
        // 缺键或存了脏值都按最严档处理：读不出来只能收紧，不能放宽。
        assertEquals(PageNetworkAccess.APP, PageNetworkAccess.fromStored(null))
        assertEquals(PageNetworkAccess.APP, PageNetworkAccess.fromStored("lan"))
        assertEquals(PageNetworkAccess.APP, PageNetworkAccess.fromStored("HTTPS"))
    }

    @Test
    fun acceptsKnownArchiveCompressionFormats() {
        assertEquals(RootfsCompression.GZIP, RootfsCompression.parse("gzip"))
        assertThrows(RuntimeFailure::class.java) {
            RootfsCompression.parse("xz")
        }
    }

    @Test
    fun rejectsEveryNonPublicAddressClass() {
        listOf(
            ipv4Address(0, 0, 0, 0),
            ipv4Address(10, 0, 0, 1),
            ipv4Address(100, 64, 0, 1),
            ipv4Address(127, 0, 0, 1),
            ipv4Address(169, 254, 1, 1),
            ipv4Address(172, 16, 0, 1),
            ipv4Address(192, 168, 1, 1),
            ipv4Address(198, 18, 0, 1),
            ipv4Address(224, 0, 0, 1),
            InetAddress.getByName("::"),
            InetAddress.getByName("::1"),
            InetAddress.getByName("fc00::1"),
            InetAddress.getByName("fd00::1"),
            InetAddress.getByName("fe80::1"),
            InetAddress.getByName("ff02::1"),
        ).forEach { literal ->
            assertThrows(RuntimeFailure::class.java) {
                RuntimeValidation.requirePublicAddresses(listOf(literal))
            }
        }
    }

    @Test
    fun acceptsPublicIpv4AndIpv6Addresses() {
        RuntimeValidation.requirePublicAddresses(
            listOf(
                InetAddress.getByName("1.1.1.1"),
                InetAddress.getByName("2606:4700:4700::1111"),
            ),
        )
    }

    @Test
    fun rejectsMixedPublicAndPrivateDnsAnswer() {
        assertThrows(RuntimeFailure::class.java) {
            RuntimeValidation.requirePublicAddresses(
                listOf(
                    InetAddress.getByName("1.1.1.1"),
                    InetAddress.getByName("127.0.0.1"),
                ),
            )
        }
    }

    private fun ipv4Literal(vararg octets: Int): String = octets.joinToString(".")

    private fun ipv4Address(vararg octets: Int): InetAddress = InetAddress.getByAddress(
        octets.map { it.toByte() }.toByteArray(),
    )
}
