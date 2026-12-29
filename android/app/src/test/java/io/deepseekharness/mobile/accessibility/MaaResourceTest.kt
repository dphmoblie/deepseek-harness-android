package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.OcrTextBlock
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class MaaResourceTest {
    @Test fun decoratedTitleRetriesInsideOriginalRegionOnly() {
        val area = OcrRect(100, 100, 360, 210)
        val center = OcrRect(165, 100, 295, 210)
        val calls = mutableListOf<OcrRect>()
        val frame = object : WorkflowSample {
            override val ocr: OcrRecognitionResult get() = error("禁止整屏回退")
            override fun ocrIn(area: OcrRect): OcrRecognitionResult {
                calls += area
                val text = if (area == center) "活动列表" else "◇活E列表◇"
                return OcrRecognitionResult(true, listOf(OcrTextBlock(text, center, 0.9f)), 1280, 720, "test")
            }
        }
        val canvas = MaaCanvas(1280, 720, SurfaceSession("s1", 57, 1280, 720), "fit")
        val hit = MaaVision({ null }, {}).match("OCR", JSONObject("""{"expected":["活动列表"]}"""), frame, canvas, area) { null }
        assertEquals(listOf(area, OcrRect(165, 127, 295, 183), center), calls)
        assertEquals(center, hit?.box)
        assertEquals(area, hit?.roi)
    }

    @Test fun outlineKeepsEnclosedInkAndRejectsPlainBackground() {
        val pixels = IntArray(100) { -1 }
        for (y in 2..7) for (x in 2..7) if (x == 2 || x == 7 || y == 2 || y == 7) pixels[y * 10 + x] = 0
        assertTrue(io.deepseekharness.mobile.virtualscreen.outlineInk(pixels, 10, 10))
        assertEquals(16, pixels.count { it == android.graphics.Color.BLACK })
        assertFalse(io.deepseekharness.mobile.virtualscreen.outlineInk(IntArray(100) { -1 }, 10, 10))
    }

    @Test fun similarLongLabelOnlySelectsRetryRegion() {
        val area = OcrRect(100, 100, 410, 430)
        val row = OcrRect(120, 150, 280, 170)
        var corrected = false
        val frame = object : WorkflowSample {
            override val ocr: OcrRecognitionResult get() = error("禁止整屏回退")
            override fun ocrIn(area: OcrRect): OcrRecognitionResult {
                val text = if (corrected && area == OcrRect(110, 140, 290, 180)) "自动更新应用列表" else "|自动更薪应用列表"
                return OcrRecognitionResult(true, listOf(OcrTextBlock(text, row, 0.9f)), 1280, 720, "test")
            }
        }
        val canvas = MaaCanvas(1280, 720, SurfaceSession("s1", 57, 1280, 720), "fit")
        fun match() = MaaVision({ null }, {}).match("OCR", JSONObject("""{"expected":["自动更新应用列表"]}"""), frame, canvas, area) { null }
        assertNull(match())
        corrected = true
        assertEquals(row, match()?.box)
    }

    @get:Rule val folder = TemporaryFolder()
    private val store get() = MaaResourcePackageStore(folder.root)
    private fun zip(vararg entries: Pair<String,String>) = ByteArrayOutputStream().apply {
        ZipOutputStream(this).use { zip -> entries.forEach { (name, text) ->
            zip.putNextEntry(ZipEntry(name)); zip.write(text.toByteArray()); zip.closeEntry()
        } }
    }.toByteArray().inputStream()
    @Test fun rejectsUnsafeArchiveBeforePublication() {
        for (path in listOf("../escape", "/interface.json", "resource/tasks/../../private.json", "state.json", "resource/image/a.exe", "C:\\test")) {
            assertThrows(Exception::class.java) { store.importZip(zip(path to "{}")) }
        }
        assertEquals(0,store.list().length())
    }
    @Test fun nestedOptionsKeepOriginalAndValidateInputs() {
        val header = """{"interface_version":2,"name":"示例","import":["resource/tasks/t.json"]}"""
        val task = """{"task":[{"name":"任务","entry":"A","option":["开关"]}],"option":{"开关":{"type":"switch","default_case":"Yes","cases":[{"name":"Yes","option":["次数"]},{"name":"No"}]},"次数":{"type":"input","inputs":[{"name":"n","default":"3","verify":"^[1-9]$","pipeline_type":"int"}],"pipeline_override":{"A":{"max_hit":"{n}","expected":["第{n}次"]}}}}}"""
        val nodes = """{"A":{"recognition":{"type":"OCR","param":{"expected":["原始"]}},"next":"[JumpBack]B"},"B":{"action":{"type":"StartApp","param":{"package":"org.sample.app"}}}}"""
        val id = store.importZip(zip("interface.json" to header,"resource/tasks/t.json" to task,"resource/pipeline/t.json" to nodes)).getString("id")
        val parser = MaaPipelineParser(store.directory(id))
        val plan = parser.compile("任务")
        assertEquals(listOf("A","B"),plan.reachable()); assertEquals(3,plan.nodes.getValue("A").getInt("max_hit"))
        assertEquals(listOf("第3次"),plan.nodes.getValue("A").params("recognition").namesOf("expected"))
        assertEquals(listOf("原始"),parser.nodes.getValue("A").params("recognition").namesOf("expected"))
        val draft = store.state(id)
        assertEquals("org.sample.app",draft.getString("packageName"))
        draft.put("values",JSONObject("""{"任务":{"次数":{"n":"无效"}}}"""))
        assertThrows(Exception::class.java) { store.save(id,draft) }
        draft.obj("values").obj("任务").put("开关","No")
        store.save(id,draft); assertEquals(listOf("开关"),parser.compile("任务",store.state(id)).active)
        store.save(id,null); assertEquals(2,store.detail(id,null).getJSONArray("graph").length())
        store.delete(id); assertEquals(0,store.list().length())
    }
    @Test fun fullLocalBundleWhenProvided() {
        val file = System.getenv("DSH_MAA_TEST_ZIP")?.let(::File) ?: return
        val id = file.inputStream().use(store::importZip).getString("id")
        val parser = MaaPipelineParser(store.directory(id))
        var total = 0
        for (task in parser.tasks.keys) {
            val plan = parser.compile(task,store.state(id))
            val edges = plan.reachable()
            assertTrue(edges.isNotEmpty()); total += edges.size
            assertEquals(edges.size, plan.graph().length())
        }
        println("MAA_PACKAGE_OK tasks=${parser.tasks.size} nodes=${parser.nodes.size} visited=$total")
    }

    @Test fun nccRejectsFlatPatchAndMatchesBrightnessShiftedGreenMask() {
        val tw = 16; val th = 16
        val green = 0xFF00FF00.toInt(); val dark = 0xFF202020.toInt(); val bright = 0xFFEEEEEE.toInt()
        val tpl = IntArray(tw * th) { idx ->
            val x = idx % tw; val y = idx / tw
            when {
                x == y || x + y == tw - 1 -> bright
                x in 3..12 && y in 3..12 -> dark
                else -> green
            }
        }
        val fw = 64; val fh = 48
        val flatOnly = IntArray(fw * fh) { 0xFFD0D0D0.toInt() }
        assertNull(WorkflowTemplateMatcher.find(WorkflowPixels(fw, fh, flatOnly), WorkflowPixels(tw, th, tpl), threshold = 0.7, greenMask = true))
        val scene = IntArray(fw * fh) { 0xFFD0D0D0.toInt() }
        for (y in 0 until th) for (x in 0 until tw) {
            val c = tpl[y * tw + x]
            if (c != green) {
                val v = if (c == bright) 0xFFCCCCCC.toInt() else 0xFF101010.toInt()
                scene[(10 + y) * fw + (20 + x)] = v
            }
        }
        val hit = WorkflowTemplateMatcher.find(WorkflowPixels(fw, fh, scene), WorkflowPixels(tw, th, tpl), threshold = 0.7, greenMask = true)
        assertNotNull(hit)
        assertEquals(20 + tw / 2, hit!!.x)
        assertEquals(10 + th / 2, hit.y)
        assertTrue(hit.score >= 0.99)
    }

    @Test fun swipeActionUnwrapsNestedEndWaypoints() {
        val swiped = mutableListOf<List<Int>>()
        val emptyOcr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(false, emptyList(), 1280, 720, "test")
        val host = object : WorkflowExecutionHost {
            override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
            override fun captureOcr(session: SurfaceSession) = emptyOcr
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int) = true
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int): Boolean {
                swiped.add(listOf(startX, startY, endX, endY)); return true
            }
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long) = true
            override fun nowMs() = 0L
        }
        val nodes = linkedMapOf(
            "A" to JSONObject("""{"action":{"type":"Swipe","param":{"begin":[650,563,1,1],"end":[[650,355,1,1]]}},"focus":"任务完成：示例✅","post_delay":0,"pre_delay":0}"""),
        )
        val plan = MaaPlan("t", "A", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
        assertEquals("completed", res.status)
        assertEquals(listOf(listOf(650, 563, 650, 355)), swiped)
    }

    @Test fun stableHonorsFreezeThreshold() {
        val w = 64; val h = 64
        val a = WorkflowPixels(w, h, IntArray(w * h) { 0xFF101010.toInt() })
        val b = WorkflowPixels(w, h, IntArray(w * h) { idx -> if (idx % 10 == 0) 0xFFFFFFFF.toInt() else 0xFF101010.toInt() })
        assertTrue(WorkflowTemplateMatcher.stable(a, b, 0.8))
        assertFalse(WorkflowTemplateMatcher.stable(a, b, 0.98))
    }

    @Test fun jumpBackStagnationBreaksUnchangedLoop() {
        val still = WorkflowPixels(32, 32, IntArray(32 * 32) { 0xFF222222.toInt() })
        val emptyOcr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(false, emptyList(), 1280, 720, "test")
        var taps = 0
        val host = object : WorkflowExecutionHost {
            override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
            override fun captureOcr(session: SurfaceSession) = emptyOcr
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int): Boolean { taps++; return true }
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long) = true
            override fun nowMs() = 0L
            override fun sample(session: SurfaceSession, timeoutMs: Long) = object : WorkflowSample {
                override val ocr = emptyOcr
                override val pixels = still
            }
        }
        val nodes = linkedMapOf(
            "Entry" to JSONObject("""{"next":["[JumpBack]Loop","Done"]}"""),
            "Loop" to JSONObject("""{"max_hit":1,"next":["Parent"]}"""),
            "Parent" to JSONObject("""{"next":["[JumpBack]TapSame"],"on_error":["Escape"],"pre_delay":0,"post_delay":0}"""),
            "TapSame" to JSONObject("""{"action":{"type":"Click","param":{"target":[337,674,1,1]}},"pre_delay":0,"post_delay":0}"""),
            "Escape" to JSONObject("""{"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
            "Done" to JSONObject("""{"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
        )
        val plan = MaaPlan("t", "Entry", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
        assertEquals("failed", res.status)
        assertEquals("MAA_LOOP_DETECTED", res.errorCode)
        assertTrue("循环应在少量点击内被截断，实际 $taps", taps in 2..8)
    }

    private fun testHost(
        onTap: (Int, Int) -> Boolean = { _, _ -> true },
        onSleep: (Long) -> Unit = {},
        pixels: WorkflowPixels? = null,
    ) = object : WorkflowExecutionHost {
        private var clock = 0L
        override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
        override fun captureOcr(session: SurfaceSession) = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(false, emptyList(), 1280, 720, "test")
        override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
        override fun injectTap(session: SurfaceSession, x: Int, y: Int) = onTap(x, y)
        override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
        override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
        override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
        override fun pressBack(session: SurfaceSession) = true
        override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
        override fun sleepInterruptible(ms: Long): Boolean { clock += ms; onSleep(ms); return true }
        override fun nowMs() = clock
        override fun sample(session: SurfaceSession, timeoutMs: Long) = object : WorkflowSample {
            override val ocr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(false, emptyList(), 1280, 720, "test")
            override val pixels = pixels
        }
    }

    @Test fun fightSingleDoubleAndVisualModesRespectTapOrder() {
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val pixels = WorkflowPixels(1280, 720, IntArray(1280 * 720) { -1 })
        for ((mode, expected) in mapOf(
            1 to List(50) { 80 to 360 },
            2 to List(50) { if (it % 2 == 0) 80 to 360 else 180 to 260 },
            4 to List(16) { 45 to 56 },
        )) {
            val tapped = mutableListOf<Pair<Int, Int>>()
            val host = testHost(onTap = { x, y -> tapped.add(x to y) }, pixels = pixels)
            val nodes = linkedMapOf(
                "开大" to JSONObject("""{"action":{"type":"Custom","param":{"custom_action":"fight","custom_action_param":{"mode":$mode}}},"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0}"""),
                "识别到极刃血影大招" to JSONObject("""{"recognition":{"type":"ColorMatch","param":{"roi":[45,56,1,1],"lower":[255,255,255],"upper":[255,255,255]}}}"""),
            )
            val plan = MaaPlan("t", "开大", nodes, nodes, emptyMap(), emptyList())
            val result = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
            assertEquals("completed", result.status)
            assertEquals("模式 $mode", expected, tapped)
        }
    }

    @Test fun twoElementPointTargetAndFightModesMatchMr3a() {
        val tapped = mutableListOf<Pair<Int, Int>>()
        val host = testHost(onTap = { x, y -> tapped.add(x to y); true })
        val nodes = linkedMapOf(
            "转绳上_fa" to JSONObject("""{"action":{"type":"Click","param":{"target":[1090,620]}},"post_delay":0,"pre_delay":0,"next":["开大"]}"""),
            "开大" to JSONObject("""{"action":{"type":"Custom","param":{"custom_action":"fight","custom_action_param":{"mode":0}}},"post_delay":0,"pre_delay":0,"next":["开大_mode3"]}"""),
            "开大_mode3" to JSONObject("""{"action":{"type":"Custom","param":{"custom_action":"fight","custom_action_param":{"mode":3}}},"focus":"任务完成：示例✅","post_delay":0,"pre_delay":0}"""),
        )
        val plan = MaaPlan("t", "转绳上_fa", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
        assertEquals("completed", res.status)
        assertEquals(1 + 80 + 26, tapped.size)
        assertEquals(1090 to 620, tapped[0])
        assertEquals(80 to 360, tapped[1])
        assertEquals(180 to 260, tapped[2])
        assertEquals(80 to 360, tapped[81])
        assertEquals(210 to 350, tapped[82])
        assertEquals(210 to 350, tapped.last())
    }

    @Test fun explicitOnErrorRunsImmediatelyWithoutPolicyRetriesAndStopAppSkipsOtherChannels() {
        val slept = mutableListOf<Long>()
        val events = mutableListOf<String>()
        val host = testHost(onSleep = { slept.add(it) })
        val nodes = linkedMapOf(
            "Wait" to JSONObject("""{"timeout":300,"rate_limit":100,"next":["Never"],"on_error":["Fallback"],"pre_delay":0,"post_delay":0}"""),
            "Never" to JSONObject("""{"recognition":{"type":"OCR","param":{"expected":["不存在"]}}}"""),
            "Fallback" to JSONObject("""{"action":{"type":"StopApp","param":{"package":"com.example.other"}},"pre_delay":0,"post_delay":0,"next":["Done"]}"""),
            "Done" to JSONObject("""{"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
        )
        val plan = MaaPlan("t", "Wait", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"),
            JSONObject("""{"retries":3,"failure":"stop"}"""),
            report = { events.add(it.optString("event")) },
        ).run()
        assertEquals("completed", res.status)
        assertFalse(events.contains("RETRY"))
    }

    @Test fun mutatingActionUsesSettleDefaultPostDelayWhenOmitted() {
        val slept = mutableListOf<Long>()
        val host = testHost(onSleep = { slept.add(it) })
        val nodes = linkedMapOf(
            "Tap" to JSONObject("""{"action":{"type":"Click","param":{"target":[100,100,1,1]}},"focus":"任务完成：示例✅","pre_delay":0}"""),
        )
        val plan = MaaPlan("t", "Tap", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
        assertEquals("completed", res.status)
        assertTrue(slept.sum() >= 450L)
    }

    @Test fun rootDefaultOnErrorDoesNotSilentlyComplete() {
        val host = testHost()
        val nodes = linkedMapOf(
            "Entry" to JSONObject("""{"timeout":100,"rate_limit":50,"next":["Never"],"on_error":["Default_on_error"]}"""),
            "Never" to JSONObject("""{"recognition":{"type":"OCR","param":{"expected":["不存在"]}}}"""),
            "Default_on_error" to JSONObject("{}"),
        )
        val plan = MaaPlan("t", "Entry", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"),
            JSONObject("""{"retries":0,"failure":"stop"}"""),
        ).run()
        assertEquals("failed", res.status)
        assertEquals("MAA_TIMEOUT", res.errorCode)
    }

    @Test fun rootActionFailureWithDefaultOnErrorDoesNotSilentlyComplete() {
        val host = testHost(onTap = { _, _ -> false })
        val nodes = linkedMapOf(
            "Entry" to JSONObject("""{"action":{"type":"Click","param":{"target":[100,100,1,1]}},"pre_delay":0,"post_delay":0,"on_error":["Default_on_error"]}"""),
            "Default_on_error" to JSONObject("{}"),
        )
        val plan = MaaPlan("t", "Entry", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"),
            JSONObject("""{"retries":0,"failure":"stop"}"""),
        ).run()
        assertEquals("failed", res.status)
        assertEquals("MAA_ACTION_FAILED", res.errorCode)
    }

    @Test fun unavailableFrameDoesNotFallThroughToDirectHitOrInverseMatch() {
        var calls = 0
        val hits = mutableListOf<String>()
        val validPixels = WorkflowPixels(16, 16, IntArray(256) { 0xFF333333.toInt() })
        val okOcr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(
            true,
            listOf(io.deepseekharness.mobile.virtualscreen.OcrTextBlock("弹窗确定", io.deepseekharness.mobile.virtualscreen.OcrRect(1, 1, 8, 8), 0.9f)),
            1280,
            720,
            "test",
        )
        val failOcr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(false, emptyList(), 1280, 720, "test", "AUTOMATION_WORKFLOW_OCR_UNAVAILABLE")
        val host = object : WorkflowExecutionHost {
            private var clock = 0L
            override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
            override fun captureOcr(session: SurfaceSession) = failOcr
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int) = true
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long): Boolean { clock += ms; return true }
            override fun nowMs() = clock
            override fun sample(session: SurfaceSession, timeoutMs: Long) = object : WorkflowSample {
                private val valid = ++calls >= 2
                override val ocr = if (valid) okOcr else failOcr
                override val pixels = if (valid) validPixels else null
            }
        }
        val nodes = linkedMapOf(
            "Entry" to JSONObject("""{"timeout":500,"rate_limit":50,"next":["Modal","InvertedMiss","FallbackDirect"]}"""),
            "Modal" to JSONObject("""{"recognition":{"type":"OCR","param":{"expected":["弹窗确定"]}},"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
            "InvertedMiss" to JSONObject("""{"recognition":{"type":"OCR","param":{"expected":["不存在"]}},"inverse":true,"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
            "FallbackDirect" to JSONObject("""{"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
        )
        val plan = MaaPlan("t", "Entry", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject(),
            report = { if (it.optString("event") == "HIT") hits.add(it.optString("node")) },
        ).run()
        assertEquals("completed", res.status)
        assertEquals(listOf("Entry", "Modal"), hits)
        assertTrue(calls >= 2)
    }

    @Test fun ocrMatchesCjkTextWithInterCharSpacesAndTraditionalGlyphs() {
        val okOcr = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(
            true,
            listOf(
                io.deepseekharness.mobile.virtualscreen.OcrTextBlock("首次 購買 免費", io.deepseekharness.mobile.virtualscreen.OcrRect(500, 440, 700, 490), 0.9f),
            ),
            1280,
            720,
            "test",
        )
        val host = object : WorkflowExecutionHost {
            override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
            override fun captureOcr(session: SurfaceSession) = okOcr
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int) = true
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long) = true
            override fun nowMs() = 0L
            override fun sample(session: SurfaceSession, timeoutMs: Long) = object : WorkflowSample {
                override val ocr = okOcr
                override val pixels: WorkflowPixels? = null
            }
        }
        val nodes = linkedMapOf(
            "Entry" to JSONObject("""{"timeout":100,"rate_limit":50,"next":["FreeBuy"]}"""),
            "FreeBuy" to JSONObject("""{"recognition":{"type":"OCR","param":{"roi":[465,406,366,143],"expected":["首次购买免费"]}},"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
        )
        val plan = MaaPlan("t", "Entry", nodes, nodes, emptyMap(), emptyList())
        val session = SurfaceSession("s1", 57, 1280, 720)
        val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
        val res = MaaPipelineEngine(plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), JSONObject()).run()
        assertEquals("completed", res.status)
    }
}
