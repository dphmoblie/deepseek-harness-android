package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.OcrTextBlock
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WorkflowGraphTest {
    private val pkg = "com.example.reader"
    private val image = "tpl_123456abcdef.png"
    private val guard = WorkflowStep("entry", "检查首页", "do_nothing", settleAfterMs = 0, timeoutMs = 500, retries = 0)
    private val exit = guard.copy(id = "exit", title = "结束任务", action = "stop_task")
    private fun flow(vararg steps: WorkflowStep) = AutomationWorkflow("read", "应用签到流程", pkg, steps.toList())
    private fun target(id: String, text: String) = guard.copy(id = id, action = "tap", locateMode = "ocr_only", ocrTarget = WorkflowOcrTarget(text))
    private val red = 0xff0000
    private val blue = 0x0000ff
    private val mask = 0x1ee11e
    private val template = WorkflowPixels(2, 2, intArrayOf(red, mask, blue, red))
    private val screen = WorkflowPixels(6, 4, IntArray(24).apply { this[9] = red; this[10] = blue; this[15] = blue; this[16] = red })

    @Test fun `总开关关闭和暂停均拒绝，单应用暂停优先于白名单检查`() {
        for (runtime in listOf(AutomationRuntime.OFF, AutomationRuntime.PAUSED)) {
            val failure = assertThrows(AutomationWorkflowException::class.java) { checkWorkflowMaster(runtime) }
            assertEquals("AUTOMATION_MASTER_DISABLED", failure.code)
            assertEquals("自动化总开关未处于运行中", failure.message)
        }
        checkWorkflowMaster(AutomationRuntime.RUNNING)
        val paused = assertThrows(AutomationWorkflowException::class.java) { checkWorkflowPackage(true) { error("不应读取授权") } }
        assertEquals("AUTOMATION_APP_PAUSED", paused.code)
        assertEquals("该应用的自动化已暂停", paused.message)
        val denied = assertThrows(AutomationWorkflowException::class.java) { checkWorkflowPackage(false) { false } }
        assertEquals("AUTOMATION_APP_NOT_ALLOWED", denied.code)
        checkWorkflowPackage(false) { true }
    }

    @Test fun `旧步骤缺省图字段仍按原结构读取，拒绝非法引用、越界和模板路径`() {
        val legacy = JSONObject("""{"schema":1,"id":"read","name":"应用签到流程","packageName":"com.example.reader",
            "steps":[{"id":"start","title":"等待","action":"wait","locateMode":"coordinate"}]}""")
        val original = AutomationWorkflow.fromJson(legacy)
        assertEquals("r1", original.revision)
        assertFalse(original.harnessCallable)
        assertTrue(original.steps.single().nextSteps.isEmpty())
        assertEquals(original, original.validated())
        val good = guard.copy(locateMode = "template_only", templateTarget = WorkflowTemplateTarget(listOf(image)),
            nextSteps = listOf(WorkflowNextEdge("exit")), targetOffset = WorkflowTargetOffset(1, -1))
        assertEquals(flow(good, exit), flow(good, exit).validated())
        for (invalid in listOf(good.copy(maxHits = 100), good.copy(waitFreezesMs = 5001), good.copy(onErrorStepId = "absent"),
            good.copy(templateTarget = WorkflowTemplateTarget(listOf("../image.png"))), good.copy(templateTarget = null),
            good.copy(templateTarget = WorkflowTemplateTarget(listOf(image), listOf(.2, .5, .1, .8))))) {
            assertThrows(AutomationWorkflowException::class.java) { flow(invalid, exit).validated() }
        }
        assertThrows(AutomationWorkflowException::class.java) { flow(good).validated() }
        assertThrows(AutomationWorkflowException::class.java) { flow(good, exit).copy(aiMaxSteps = 0).validated() }
    }

    @Test fun `绿幕忽略边界颜色，屏蔽全部像素和越界搜索均不命中`() {
        assertNull(WorkflowTemplateMatcher.find(screen, template, threshold = .99))
        val found = WorkflowTemplateMatcher.find(screen, template, listOf(.5, 0.0, 1.0, 1.0), .99, true)
        assertEquals(WorkflowTemplateMatch(4, 2, 1.0), found)
        assertNull(WorkflowTemplateMatcher.find(screen, template, listOf(0.0, 0.0, .5, 1.0), .99, true))
        assertNull(WorkflowTemplateMatcher.find(screen, WorkflowPixels(1, 1, intArrayOf(0x00ff00)), greenMask = true))
        assertFalse(WorkflowTemplateMatcher.stable(screen, template))
    }

    @Test fun `模板只读像素，独立点击点优先于相对偏移，连续稳定帧可提前结束等待`() {
        val host = Host()
        val tap = guard.copy(action = "tap", locateMode = "template_only", templateTarget = WorkflowTemplateTarget(listOf(image), greenMask = true),
            targetOffset = WorkflowTargetOffset(-1, 1), waitFreezesMs = 1000)
        val result = WorkflowExecutionEngine(host).run(flow(tap, tap.copy(id = "second", coordinates = WorkflowCoordinates(x = 2, y = 1))))
        assertEquals("completed", result.status)
        assertEquals(listOf("3:3", "2:1"), host.actions)
        assertEquals(0, host.ocrCount)
        assertEquals(200L, host.clock)
    }

    @Test fun `按优先级同帧判断，回跳重新扫描而不重发父动作，命中上限后结束`() {
        val host = Host().apply { texts.addAll(listOf("关闭", "关闭", "完成")) }
        val first = guard.copy(action = "back", nextSteps = listOf(WorkflowNextEdge("absent"), WorkflowNextEdge("close", true), WorkflowNextEdge("exit")))
        val close = target("close", "关闭").copy(maxHits = 2)
        val stop = exit.copy(locateMode = "ocr_only", ocrTarget = WorkflowOcrTarget("完成"))
        val result = WorkflowExecutionEngine(host).run(flow(first, target("absent", "取消"), close, stop, guard.copy(id = "unreachable", action = "back")))
        assertEquals("completed", result.status)
        assertEquals(listOf("返回", "2:2", "2:2"), host.actions)
        assertEquals(3, host.ocrCount)
    }

    @Test fun `自环严格受限，超时兜底不触发人工接手`() {
        val host = Host()
        val loop = guard.copy(action = "back", maxHits = 3, nextSteps = listOf(WorkflowNextEdge("entry")))
        assertEquals("completed", WorkflowExecutionEngine(host).run(flow(loop)).status)
        assertEquals(List(3) { "返回" }, host.actions)
        val missing = target("missing", "缺失").copy(onErrorStepId = "exit")
        assertEquals("completed", WorkflowExecutionEngine(host).run(flow(missing, loop, exit).copy(aiRecoveryMode = "manual")).status)
        assertEquals(3, host.actions.size)
    }

    @Test fun `自动接手按步复核，命中下游后恢复本地回放`() {
        val control = WorkflowExecutionControl()
        val host = Host()
        var actionSent = false
        var recovered: String? = null
        control.onRecovered = { recovered = it }
        host.onSleep = {
            control.recovery?.let { recovery ->
                assertEquals("missing", recovery.stepId)
                assertEquals(listOf("home"), recovery.anchorIds)
                assertFalse(actionSent)
                actionSent = true
                recovery.beginAction()
                assertNull(recovery.beginScan())
                recovery.endAction()
                assertThrows(AutomationWorkflowException::class.java) { recovery.beginAction() }
                host.texts.add("首页")
            }
        }
        val result = WorkflowExecutionEngine(host).run(flow(target("missing", "原入口"), target("home", "首页"))
            .copy(aiRecoveryMode = "auto", aiMaxSteps = 1, aiSavePatch = true), control)
        assertTrue(actionSent)
        assertEquals("missing", recovered)
        assertEquals("completed", result.status)
        assertEquals(listOf("2:2"), host.actions)
        assertNull(control.recovery)
    }

    @Test fun `手动接手需要确认，撤销时不消耗动作也不复活旧扫描`() {
        val control = WorkflowExecutionControl()
        val recovery = control.waitForAi("entry", listOf("exit"), flow(guard).copy(aiRecoveryMode = "manual", aiMaxSteps = 1))
        assertTrue(control.paused)
        control.resume()
        val generation = recovery.beginScan()!!
        recovery.beginAction()
        recovery.endAction()
        assertFalse(recovery.completeScan(generation, true))
        assertFalse(recovery.completeScan(recovery.beginScan()!!, false))
        assertThrows(AutomationWorkflowException::class.java) { recovery.beginAction() }
        control.stop()
        assertThrows(WorkflowCancelled::class.java) { control.checkpoint() }
    }

    @Test fun `同一应用队列只准备一次会话，入口命中时省略归位，跳过时强制归位`() {
        val first = flow(guard.copy(action = "back"))
        val second = flow(target("home", "首页")).copy(id = "second")
        val home = flow(guard.copy(id = "launch", action = "launch")).copy(id = "home", isHoming = true)
        val plan = WorkflowQueuePlan(listOf(first, second), AutomationAppQueueConfig(pkg), home)
        for (skip in listOf(true, false)) {
            val host = Host().apply { texts.addAll(listOf("首页", "首页")) }
            val control = WorkflowExecutionControl()
            val result = WorkflowQueueExecutor(host, control).execute(plan, outcome = { if (skip && it.stepId == "entry" && it.status == "running" && host.actions.isEmpty()) control.skip() })
            assertEquals("completed", result.status)
            assertEquals(1, host.prepared)
            assertEquals(if (skip) listOf("打开", "2:2") else listOf("返回", "2:2"), host.actions)
        }
    }

    @Test fun `失败策略区分终止和归位后继续`() {
        val first = flow(target("missing", "原入口"))
        val second = flow(guard.copy(action = "back")).copy(id = "next")
        val home = flow(guard.copy(id = "launch", action = "launch")).copy(id = "home", isHoming = true)
        val plan = WorkflowQueuePlan(listOf(first, second), AutomationAppQueueConfig(pkg), home)
        val host = Host()
        assertEquals("failed", WorkflowQueueExecutor(host, WorkflowExecutionControl()).execute(plan.copy(
            config = AutomationAppQueueConfig(pkg, onFailure = "stop_queue"))).status)
        assertTrue(host.actions.isEmpty())
        assertEquals("completed", WorkflowQueueExecutor(host, WorkflowExecutionControl()).execute(plan).status)
        assertEquals(listOf("打开", "返回"), host.actions)
    }

    @Test fun `等待期间弹窗守护节流并复用执行面`() {
        val host = Host().apply { repeat(6) { texts.add("关闭") } }
        val guardFlow = flow(target("close", "关闭")).copy(id = "popup", isWatchdog = true)
        val result = WorkflowExecutionEngine(host, watchdogs = listOf(guardFlow)).run(flow(guard.copy(waitBeforeMs = 3100)))
        assertEquals("completed", result.status)
        assertEquals(1, host.prepared)
        assertEquals(List(3) { "2:2" }, host.actions)
    }

    @Test fun `模板优先未命中时允许文字定位但不能直接盲点`() {
        val host = Host().apply { texts.add("首页") }
        val fallback = target("home", "首页").copy(locateMode = "template_first", coordinates = WorkflowCoordinates(x = 5, y = 3),
            templateTarget = WorkflowTemplateTarget(listOf(image), threshold = .99))
        assertEquals("completed", WorkflowExecutionEngine(host).run(flow(fallback)).status)
        assertEquals(listOf("2:2"), host.actions)
        assertEquals("failed", WorkflowExecutionEngine(host).run(flow(fallback.copy(ocrTarget = null))).status)
        assertEquals(1, host.actions.size)
    }

    @Test fun `队列暂停等待明确恢复，停止会唤醒暂停点且不再归位`() {
        val first = flow(target("missing", "未出现"))
        val second = flow(guard.copy(action = "back")).copy(id = "next")
        val plan = WorkflowQueuePlan(listOf(first, second), AutomationAppQueueConfig(pkg, onFailure = "pause_queue"))
        val control = WorkflowExecutionControl()
        val host = Host()
        val worker = java.util.concurrent.CompletableFuture.supplyAsync { WorkflowQueueExecutor(host, control).execute(plan) }
        try {
            val deadline = System.nanoTime() + 2_000_000_000L
            while (!control.paused && !worker.isDone && System.nanoTime() < deadline) Thread.sleep(5)
            assertTrue(control.paused)
            control.stop()
            assertEquals("cancelled", worker.get(2, java.util.concurrent.TimeUnit.SECONDS).status)
            assertTrue(host.actions.isEmpty())
        } finally { control.stop() }
    }

    @Test fun `只有明确选择独立位置才覆盖文字中心，返回动作先核对识别条件`() {
        val step = target("entry", "首页").copy(coordinates = WorkflowCoordinates(x = 5, y = 3), separateTarget = true)
        val host = Host().apply { texts.add("首页") }
        assertEquals("completed", WorkflowExecutionEngine(host).run(flow(step).validated()).status)
        assertEquals(listOf("5:3"), host.actions)
        assertEquals("failed", WorkflowExecutionEngine(host).run(flow(step.copy(action = "back"))).status)
        assertEquals(1, host.actions.size)
    }

    @Test fun `委托仅限已确认的指定会话与当前副屏且受步数限制`() {
        val draft = WorkflowDraftRelay.Draft("draft", pkg, "chat", "screen", "应用签到流程", 1, 1000)
        fun denied(id: String = "draft", session: String = "chat", screen: String = "screen") {
            assertThrows(AutomationWorkflowException::class.java) { draft.authorize(id, session, screen) }
        }
        denied()
        draft.status = "accepted"
        denied(id = "other")
        denied(session = "other")
        denied(screen = "other")
        draft.authorize("draft", "chat", "screen")
        draft.steps.add(guard)
        denied()
        assertFalse(draft.snapshot().has("goal"))
        assertFalse(draft.snapshot().has("sessionId"))
    }

    @Test fun `接手耗尽步数仍未命中时按时返回失败且释放授权`() {
        val control = WorkflowExecutionControl()
        val host = Host()
        host.onSleep = { control.recovery?.takeIf { it.used == 0 }?.let { it.beginAction(); it.endAction() } }
        val result = WorkflowExecutionEngine(host).run(flow(target("missing", "原入口"), target("home", "首页"))
            .copy(aiRecoveryMode = "auto", aiMaxSteps = 1), control)
        assertEquals("failed", result.status)
        assertNull(control.recovery)
        assertTrue(host.clock < 10000)
    }

    @Test fun `同包名副屏切换后不能再用旧帧发动作或委托代录`() {
        WorkflowCanvas.requireCanvasSession("screen-1", "screen-1")
        assertThrows(AutomationWorkflowException::class.java) { WorkflowCanvas.requireCanvasSession("screen-1", "screen-2") }
        assertThrows(AutomationWorkflowException::class.java) { WorkflowCanvas.requireCanvasSession("", "") }
    }

    @Test fun `接手模式和限步按节点覆盖且未获授权时覆盖不能越过总闸`() {
        val first = target("missing", "入口").copy(aiRecoveryMode = "auto", aiMaxSteps = 1)
        val workflow = flow(first, target("home", "首页")).validated()
        assertTrue(WorkflowSummary(workflow).hasAiRecovery)
        assertFalse(workflow.withoutAiRecovery().hasAiRecovery())
        assertFalse(flow(first.copy(aiRecoveryMode = "off")).copy(aiRecoveryMode = "auto").hasAiRecovery())
        assertThrows(AutomationWorkflowException::class.java) { flow(first.copy(aiMaxSteps = 11)).validated() }
        assertThrows(AutomationWorkflowException::class.java) { flow(first.copy(aiRecoveryMode = "unknown")).validated() }
        val control = WorkflowExecutionControl()
        val host = Host()
        var calls = 0
        host.onSleep = { control.recovery?.takeIf { it.used == 0 }?.let {
            assertEquals("auto", it.mode)
            assertEquals(1, it.limit)
            it.beginAction(); it.endAction(); calls++
        } }
        assertEquals("failed", WorkflowExecutionEngine(host).run(workflow, control).status)
        assertEquals(1, calls)
        assertEquals("failed", WorkflowExecutionEngine(host).run(workflow.withoutAiRecovery(), control).status)
        assertEquals(1, calls)
    }

    @Test fun `队列继承横屏规格，归位流或守护画面冲突不得先发动作`() {
        val legacy = flow(guard)
        val wide = legacy.copy(screenWidth = 1280, screenHeight = 720)
        val tall = legacy.copy(screenWidth = 726, screenHeight = 1600)
        val plan = WorkflowQueuePlan(listOf(legacy, wide))
        assertEquals(wide, plan.surfaceRequest())
        assertEquals(legacy, WorkflowQueuePlan(listOf(legacy)).surfaceRequest())
        assertEquals("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", WorkflowExecutionEngine(Host()).run(wide.copy(screenHeight = 0)).errorCode)
        val host = Host()
        for (conflict in listOf(plan.copy(homing = tall), plan.copy(watchdogs = listOf(tall)), plan.copy(items = listOf(wide, tall)))) {
            val problem = assertThrows(AutomationWorkflowException::class.java) {
                WorkflowQueueExecutor(host, WorkflowExecutionControl()).execute(conflict)
            }
            assertEquals("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", problem.code)
        }
        assertEquals(0, host.prepared)
    }

    @Test fun `同帧文字复核不通过时不能把相似数字图块当成完成`() {
        val area = listOf(0.0, 0.0, 1.0, 1.0)
        val terminal = exit.copy(locateMode = "template_and_ocr", templateTarget = WorkflowTemplateTarget(listOf(image), greenMask = true),
            ocrTarget = WorkflowOcrTarget("0", "exact", regionHint = area, strictRegion = true))
        val wrong = Host().apply { texts.addAll(listOf("3", "3", "3")) }
        assertEquals("AUTOMATION_WORKFLOW_TEMPLATE_OCR_MISMATCH", WorkflowExecutionEngine(wrong).run(flow(terminal)).errorCode)
        assertTrue(wrong.actions.isEmpty())
        val good = Host().apply { texts.add("0") }
        assertEquals("completed", WorkflowExecutionEngine(good).run(flow(terminal)).status)
        assertEquals(1, good.ocrCount)
        assertThrows(AutomationWorkflowException::class.java) { flow(terminal.copy(ocrTarget = null)).validated() }
    }

    @Test fun `严格文字框外不可退回坐标，失败分支可达且只有显式独立落点才可越框`() {
        val text = WorkflowOcrTarget("目录", regionHint = listOf(0.5, 0.0, 1.0, 1.0), strictRegion = true, alternatives = listOf("首页"))
        val step = target("start", "目录").copy(locateMode = "ocr_first", ocrTarget = text, coordinates = WorkflowCoordinates(x = 5, y = 3))
        val wrong = Host().apply { texts.addAll(listOf("目录", "首页")) }
        val failed = WorkflowExecutionEngine(wrong).run(flow(step))
        assertEquals("AUTOMATION_WORKFLOW_OCR_REGION_MISS", failed.errorCode)
        assertTrue(wrong.actions.isEmpty())
        val fallback = Host().apply { texts.addAll(listOf("首页", "目录")) }
        val branch = exit.copy(id = "miss", action = "back")
        assertEquals("completed", WorkflowExecutionEngine(fallback).run(flow(step.copy(onErrorStepId = branch.id), branch)).status)
        assertEquals(listOf("返回"), fallback.actions)
        val good = Host().apply { texts.add("首页") }
        val picked = step.copy(ocrTarget = text.copy(regionHint = listOf(0.0, 0.0, 0.5, 1.0)), separateTarget = true)
        assertEquals(picked, flow(picked).validated().steps.single())
        assertEquals("completed", WorkflowExecutionEngine(good).run(flow(guard.copy(nextSteps = listOf(WorkflowNextEdge(picked.id))), picked)).status)
        assertEquals(listOf("5:3"), good.actions)
    }

    @Test fun `拒绝无效区域及候选，不支持的旧正则允许读取但在第一个动作前拦截`() {
        val base = target("entry", "入口")
        val ocr = checkNotNull(base.ocrTarget)
        for (invalid in listOf(ocr.copy(strictRegion = true), ocr.copy(strictRegion = true, regionHint = listOf(0.0, 0.0, 0.0, 1.0)),
            ocr.copy(alternatives = List(16) { "目录" }), ocr.copy(alternatives = listOf("  ")), ocr.copy(alternatives = listOf("["), matchMode = "regex"))) {
            assertThrows(AutomationWorkflowException::class.java) { flow(base.copy(ocrTarget = invalid)).validated() }
        }
        val host = Host()
        val missing = exit.copy(locateMode = "ocr_only", ocrTarget = null)
        assertEquals("failed", WorkflowExecutionEngine(host).run(flow(missing)).status)
        val legacy = flow(guard.copy(id = "first", action = "back"), base.copy(ocrTarget = ocr.copy(text = "(?=目录)", matchMode = "regex"))).validated()
        assertEquals("AUTOMATION_WORKFLOW_PATTERN_UNSUPPORTED", WorkflowExecutionEngine(host).run(legacy).errorCode)
        assertTrue(host.actions.isEmpty())
        assertEquals(0, host.prepared)
    }

    @Test fun `图文复核只读两框交集，区域外同名值与引擎失效均不得执行`() {
        val area = listOf(0.0, 0.0, 1.0, 1.0)
        val right = listOf(0.5, 0.0, 1.0, 1.0)
        val step = target("click", "目录").copy(locateMode = "template_and_ocr",
            templateTarget = WorkflowTemplateTarget(listOf(image), roi = right, greenMask = true),
            ocrTarget = WorkflowOcrTarget("目录", regionHint = area, strictRegion = true))
        val outside = Host().apply { repeat(4) { texts.add("目录") } }
        assertEquals("AUTOMATION_WORKFLOW_TEMPLATE_OCR_MISMATCH", WorkflowExecutionEngine(outside).run(flow(step)).errorCode)
        assertTrue(outside.areas.isNotEmpty() && outside.areas.all { it == OcrRect(3, 0, 6, 4) })
        assertTrue(outside.actions.isEmpty())
        val busy = Host().apply { error = "AUTOMATION_WORKFLOW_OCR_UNAVAILABLE" }
        assertEquals(busy.error, WorkflowExecutionEngine(busy).run(flow(step)).errorCode)
        assertTrue(busy.actions.isEmpty())
    }

    @Test fun `严格模式拒绝所有隐式回退，识别后改变显示规格也不下发操作`() {
        val strict = WorkflowOcrTarget("目录", regionHint = listOf(0.0, 0.0, 0.5, 1.0), strictRegion = true)
        val step = target("click", "目录").copy(ocrTarget = strict, selector = WorkflowNodeSelector(text = "目录"),
            coordinates = WorkflowCoordinates(x = 5, y = 3))
        for (mode in listOf("a11y_first", "ocr_first", "ocr_only", "template_first")) {
            val host = Host()
            val entry = step.copy(locateMode = mode, templateTarget = WorkflowTemplateTarget(listOf(image), greenMask = true))
            assertEquals("AUTOMATION_WORKFLOW_OCR_REGION_MISS", WorkflowExecutionEngine(host).run(flow(entry)).errorCode)
            assertEquals(0, host.probed)
            assertTrue(host.actions.isEmpty())
        }
        val resized = Host().apply { texts.add("目录"); resizeAfterRead = true }
        assertEquals("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", WorkflowExecutionEngine(resized).run(flow(step)).errorCode)
        assertTrue(resized.actions.isEmpty())
    }

    @Test fun `应用队列支持每应用默认竖横屏尺寸，未设时省略且不覆盖已有工作流尺寸`() {
        val defaultCfg = AutomationAppQueueConfig(pkg, listOf("read"), listOf("read"))
        assertFalse(defaultCfg.toJson().has("preferredWidth"))
        assertFalse(defaultCfg.toJson().has("preferredHeight"))

        val portraitCfg = defaultCfg.copy(preferredWidth = 720, preferredHeight = 1280)
        val parsed = AutomationAppQueueConfig.fromJson(portraitCfg.toJson())
        assertEquals(720, parsed.preferredWidth)
        assertEquals(1280, parsed.preferredHeight)

        for ((pw, ph) in listOf(720 to 0, 200 to 800, 2560 to 2560)) {
            val badJson = defaultCfg.toJson().put("preferredWidth", pw).put("preferredHeight", ph)
            assertThrows(AutomationWorkflowException::class.java) { AutomationAppQueueConfig.fromJson(badJson) }
        }

        val unsizedFlow = flow(guard.copy(action = "back"))
        val planPortrait = WorkflowQueuePlan(listOf(unsizedFlow), portraitCfg, null)
        assertEquals(720 to 1280, planPortrait.surfaceRequest().let { it.screenWidth to it.screenHeight })

        val sizedFlow = unsizedFlow.copy(screenWidth = 1080, screenHeight = 2400)
        val planSized = WorkflowQueuePlan(listOf(sizedFlow), portraitCfg, null)
        assertEquals(1080 to 2400, planSized.surfaceRequest().let { it.screenWidth to it.screenHeight })

        val planDefault = WorkflowQueuePlan(listOf(unsizedFlow), defaultCfg, null)
        assertEquals(0 to 0, planDefault.surfaceRequest().let { it.screenWidth to it.screenHeight })
    }

    private inner class Host : WorkflowExecutionHost {
        val texts = ArrayDeque<String>()
        var prepared = 0
        var clock = 0L
        var ocrCount = 0
        var error: String? = null
        var probed = 0
        var resizeAfterRead = false
        val areas = mutableListOf<OcrRect>()
        override fun liveSurface(session: SurfaceSession) = if (resizeAfterRead && ocrCount > 0) session.copy(width = 4, height = 6) else session
        var onSleep: () -> Unit = {}
        val actions = mutableListOf<String>()
        override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession {
            prepared++
            return SurfaceSession("screen", 3, 6, 4)
        }
        override fun template(name: String) = template.takeIf { name == image }
        override fun sample(session: SurfaceSession, timeoutMs: Long) = object : WorkflowSample {
            override val pixels = screen
            override val ocr by lazy { captureOcr(session) }
            override fun ocrIn(area: OcrRect): OcrRecognitionResult {
                areas.add(area)
                return ocr
            }
            override fun probe(selector: WorkflowNodeSelector): A11yActionOutcome? {
                probed++
                return null
            }
        }
        override fun captureOcr(session: SurfaceSession): OcrRecognitionResult {
            ocrCount++
            val blocks = texts.removeFirstOrNull()?.let { listOf(OcrTextBlock(it, OcrRect(1, 1, 3, 3))) }.orEmpty()
            return OcrRecognitionResult(error == null, blocks, 6, 4, "测试", error)
        }
        override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
        override fun injectTap(session: SurfaceSession, x: Int, y: Int) = actions.add("$x:$y")
        override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = false
        override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = false
        override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = false
        override fun pressBack(session: SurfaceSession) = actions.add("返回")
        override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = actions.add("打开")
        override fun sleepInterruptible(ms: Long): Boolean { clock += ms; onSleep(); return clock < 30000 }
        override fun nowMs() = clock
    }
}
