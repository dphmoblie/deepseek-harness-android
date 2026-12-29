package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.runtime.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class LauncherPolicyTest {
    private val supportedLanguages = listOf("zh-CN", "zh-TW", "en", "ja", "ko")

    @Test
    fun `无效或缺失语言进入语言步骤`() {
        assertEquals(supportedLanguages.toSet(), AppLanguage.SUPPORTED.toSet())
        listOf<String?>(null, "", "fr", "zh-cn", "ZH-CN").forEach { language ->
            assertEquals(EntryStep.LANGUAGE, LauncherConsent.decide(language, 3, 3, true))
        }
    }

    @Test
    fun `支持语言在同意并完成介绍后进入主页`() {
        supportedLanguages.forEach { language ->
            assertEquals(EntryStep.HOME, LauncherConsent.decide(language, 3, 3, true))
        }
    }

    @Test
    fun `语言检查优先于条款和介绍`() {
        assertEquals(EntryStep.LANGUAGE, LauncherConsent.decide("fr", 0, "bad", "bad"))
    }

    @Test
    fun `同意类型无效时强制重确认`() {
        listOf<Any?>("3", 3L, 3.0, true, null).forEach { agreed ->
            assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 3, agreed, true))
        }
    }

    @Test
    fun `条款版本不符或无效时强制重确认`() {
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 4, 3, true))
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 3, 4, true))
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 3, null, true))
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 0, 0, true))
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", -1, -1, true))
    }

    @Test
    fun `条款未确认优先于介绍步骤`() {
        assertEquals(EntryStep.TERMS, LauncherConsent.decide("zh-CN", 3, 2, false))
    }

    @Test
    fun `介绍未完成或类型无效时进入介绍`() {
        listOf<Any?>(null, false, "true", 1).forEach { introduced ->
            assertEquals(EntryStep.INTRO, LauncherConsent.decide("zh-CN", 3, 3, introduced))
        }
        assertEquals(EntryStep.HOME, LauncherConsent.decide("zh-CN", 3, 3, true))
    }

    @Test
    fun `未就绪时不触发且就绪后只触发一次`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        assertFalse(decision.shouldStart(launcherState(status = null, config = enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(phase = RuntimePhase.PREPARING), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(runnerAvailable = false), enabled)))
        assertTrue(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled)))
    }

    @Test
    fun `更新中不触发且更新完成后只触发一次`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        assertFalse(decision.shouldStart(launcherState(snapshot(updateAvailable = true), enabled)))
        assertTrue(decision.shouldStart(launcherState(snapshot(updateAvailable = false), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(updateAvailable = false), enabled)))
    }

    @Test
    fun `忙碌时不触发且空闲后只触发一次`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled, task = "restore")))
        assertTrue(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled)))
    }

    @Test
    fun `已运行消费开关且停止后不再次触发`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        assertFalse(decision.shouldStart(launcherState(snapshot(RuntimePhase.RUNNING), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(RuntimePhase.READY), enabled)))
    }

    @Test
    fun `无凭据时不触发且凭据恢复后可触发`() {
        val decision = PrewarmDecision()
        assertFalse(decision.shouldStart(launcherState(snapshot(), settings(prewarm = true))))
        val recovered = settings(prewarm = true, configured = setOf(ModelProvider.DEEPSEEK))
        assertTrue(decision.shouldStart(launcherState(snapshot(), recovered)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), recovered)))
    }

    @Test
    fun `任一凭据来源均可触发预启动`() {
        val sources = listOf(
            settings(prewarm = true, account = true),
            settings(prewarm = true, configured = setOf(ModelProvider.OPENAI)),
            settings(prewarm = true, harnessConfigured = setOf(ModelProvider.ANTHROPIC)),
            settings(prewarm = true, custom = setOf("custom-a")),
            settings(prewarm = true, harnessCustom = setOf("custom-b")),
        )
        sources.forEach { configured ->
            val decision = PrewarmDecision()
            assertTrue(decision.shouldStart(launcherState(snapshot(), configured)))
            assertFalse(decision.shouldStart(launcherState(snapshot(), configured)))
        }
    }

    @Test
    fun `启用后条件满足只触发一次`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        assertTrue(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled)))
    }

    @Test
    fun `开关关闭再开启可复位并再次触发`() {
        val decision = PrewarmDecision()
        val enabled = settings(prewarm = true, account = true)
        val disabled = settings(prewarm = false, account = true)
        assertTrue(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), disabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), config = null)))
        assertTrue(decision.shouldStart(launcherState(snapshot(), enabled)))
        assertFalse(decision.shouldStart(launcherState(snapshot(), enabled)))
    }

    @Test
    fun `插入新供应商追加并拒绝无效插入`() {
        val first = provider("first")
        val second = provider("second")
        val inserted = ProviderEdit(previous = null, next = second, clearKey = false).applyTo(listOf(first))
        assertEquals(listOf(first, second), inserted)
        assertEquals(listOf(second), ProviderEdit(null, second, false).applyTo(emptyList()))
        expectIllegalArgument {
            ProviderEdit(previous = null, next = provider("first"), clearKey = false).applyTo(listOf(first))
        }
        expectIllegalArgument {
            ProviderEdit(previous = null, next = second, clearKey = true).applyTo(listOf(first))
        }
        expectIllegalArgument {
            ProviderEdit(previous = null, next = null, clearKey = false).applyTo(listOf(first))
        }
    }

    @Test
    fun `编辑替换目标并保留其他项`() {
        val first = provider("first")
        val second = provider("second")
        val third = provider("third")
        val updated = provider("second", "更新名称")
        val edited = ProviderEdit(previous = second, next = updated, clearKey = false)
            .applyTo(listOf(first, second, third))
        assertEquals(listOf(first, updated, third), edited)
        val cleared = provider("second", "再次更新")
        val result = ProviderEdit(previous = updated, next = cleared, clearKey = true).applyTo(edited)
        assertEquals(listOf(first, cleared, third), result)
    }

    @Test
    fun `删除目标并保留其余项顺序`() {
        val first = provider("first")
        val second = provider("second")
        val third = provider("third")
        val result = ProviderEdit(previous = second, next = null, clearKey = true)
            .applyTo(listOf(first, second, third))
        assertEquals(listOf(first, third), result)
    }

    @Test
    fun `过期编辑和删除被拒绝且其他项不丢失`() {
        val current = provider("first")
        val other = provider("second")
        val items = listOf(current, other)
        val stale = provider("first", "过期名称")
        expectRuntimeFailure {
            ProviderEdit(previous = stale, next = provider("first", "新名称"), clearKey = false).applyTo(items)
        }
        expectRuntimeFailure {
            ProviderEdit(previous = stale, next = null, clearKey = true).applyTo(items)
        }
        expectRuntimeFailure {
            ProviderEdit(previous = provider("missing"), next = null, clearKey = true).applyTo(items)
        }
        assertEquals(listOf(provider("first"), provider("second")), items)
    }

    @Test
    fun `编辑拒绝更换供应商编号`() {
        val first = provider("first")
        val other = provider("second")
        expectIllegalArgument {
            ProviderEdit(previous = first, next = provider("renamed"), clearKey = false)
                .applyTo(listOf(first, other))
        }
    }

    @Test
    fun `预启动关闭后即使后续同步失败也复位`() {
        val decision = PrewarmDecision()
        val active = settings(prewarm = true, account = true)
        decision.observe(active, true)
        assertFalse(decision.shouldStart(launcherState(snapshot(), active)))
        decision.observe(active.copy(prewarmHarness = false), false)
        assertTrue(decision.shouldStart(launcherState(snapshot(), active)))
    }

    private fun snapshot(
        phase: RuntimePhase = RuntimePhase.READY,
        updateAvailable: Boolean = false,
        runnerAvailable: Boolean = true,
    ) = RuntimeStateSnapshot(
        phase = phase,
        architecture = "test",
        installedVersion = "1",
        updateAvailable = updateAvailable,
        downloadedBytes = 0,
        totalBytes = 1,
        runnerAvailable = runnerAvailable,
        harnessUrl = null,
        errorCode = null,
    )

    private fun settings(
        prewarm: Boolean = false,
        account: Boolean = false,
        configured: Set<ModelProvider> = emptySet(),
        harnessConfigured: Set<ModelProvider> = emptySet(),
        custom: Set<String> = emptySet(),
        harnessCustom: Set<String> = emptySet(),
    ) = RuntimeSettings(
        manifestUrl = "https://example.invalid/manifest.json",
        manifestSha256 = "test-sha256",
        keepScreenAwake = false,
        terminalFontSize = 12,
        configuredModelProviders = configured,
        harnessConfiguredModelProviders = harnessConfigured,
        deepSeekAccountConfigured = account,
        configuredCustomModelProviders = custom,
        harnessConfiguredCustomModelProviders = harnessCustom,
        prewarmHarness = prewarm,
    )

    private fun launcherState(
        status: RuntimeStateSnapshot? = snapshot(),
        config: RuntimeSettings? = settings(prewarm = true, account = true),
        task: String? = null,
    ) = LauncherState(status = status, settings = config, task = task)

    private fun provider(id: String, name: String = id) = CustomModelProvider(
        id = id,
        name = name,
        api = CustomProviderApi.OPENAI_COMPLETIONS,
        baseUrl = "https://example.invalid",
        models = listOf(
            CustomProviderModel(
                id = "$id-model",
                name = "测试模型",
                contextWindow = 4096,
                maxTokens = 1024,
            ),
        ),
    )

    private fun expectRuntimeFailure(block: () -> Unit) {
        try {
            block()
            fail("预期抛出 RuntimeFailure")
        } catch (expected: RuntimeFailure) {
            // 通过
        }
    }

    private fun expectIllegalArgument(block: () -> Unit) {
        try {
            block()
            fail("预期抛出 IllegalArgumentException")
        } catch (expected: IllegalArgumentException) {
            // 通过
        }
    }
}
