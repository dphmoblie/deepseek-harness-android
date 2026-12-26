package io.deepseekharness.mobile.virtualscreen

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.util.DisplayMetrics
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.deepseekharness.mobile.accessibility.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** 只用本进程的私有副屏和合成文字，不启动业务应用、不向设备注入输入。 */
@RunWith(AndroidJUnit4::class)
class WorkflowOcrInstrumentedTest {
    @Test fun landscapeSessionDoesNotOverrideSavedPreferences() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val saved = VirtualScreenPreferences.read(app)
        val spec = checkNotNull(VirtualScreenStart.workflow(1280, 720, saved))
        val intent = Intent().putVirtualScreenStart(spec, adaptive = false, orientation = "landscape")
        assertEquals(spec, VirtualScreenSpec.decode(intent))
        assertFalse(intent.getBooleanExtra(VirtualScreenStart.EXTRA_ADAPTIVE, true))
        assertEquals("landscape", intent.getStringExtra(VirtualScreenStart.EXTRA_ORIENTATION))
        val manager = checkNotNull(app.getSystemService(DisplayManager::class.java))
        ImageReader.newInstance(spec.widthPx, spec.heightPx, PixelFormat.RGBA_8888, 2).use { sink ->
            val screen = checkNotNull(manager.createVirtualDisplay("工作流画布测试", spec.widthPx, spec.heightPx,
                spec.densityDpi, sink.surface, DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY))
            try {
                val metrics = DisplayMetrics()
                @Suppress("DEPRECATION")
                screen.display.getRealMetrics(metrics)
                assertEquals(1280, metrics.widthPixels)
                assertEquals(720, metrics.heightPixels)
                assertEquals(spec.densityDpi, metrics.densityDpi)
            } finally { screen.release() }
        }
        assertEquals(saved, VirtualScreenPreferences.read(app))
    }

    @Test fun androidChineseRegexAndAlternativesMatchTheSameBlock() {
        val label = OcrTextBlock("目录列表", OcrRect(280, 520, 460, 580))
        val result = OcrRecognitionResult(true, listOf(label), 1280, 720, "测试")
        for (mode in listOf("regex", "contains", "exact")) {
            assertEquals(label, WorkflowOcrMatcher.matchesExpectation(label.text, mode, result))
        }
        assertEquals(label, WorkflowOcrMatcher.matchesExpectation("目录列表|详情|设置", "regex", result))
        val target = WorkflowOcrTarget("其他内容", "regex", alternatives = listOf("^目录列表$", "设置"))
        assertEquals(label, WorkflowOcrMatcher.locateTarget(target, result)?.block)
    }

    @Test fun adjacentLabelsResolveToDifferentButtonsWithinTheSameCrop() {
        val frame = Bitmap.createBitmap(1280, 720, Bitmap.Config.ARGB_8888)
        try {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 40f }
            Canvas(frame).apply {
                drawColor(Color.WHITE)
                drawText("首页", 480f, 602f, paint)
                drawText("目录", 660f, 602f, paint)
            }
            val area = OcrRect(440, 540, 800, 630)
            val result = MlKitVirtualScreenOcrEngine.recognizeRegion(frame, area, 5000)
            assertTrue(result.ok)
            for (mode in listOf("exact", "contains", "regex")) {
                val target = WorkflowOcrTarget("首页", mode, strictRegion = true,
                    regionHint = listOf(440.0 / 1280, 540.0 / 720, 800.0 / 1280, 630.0 / 720))
                val left = checkNotNull(WorkflowOcrMatcher.locateTarget(target, result))
                val right = checkNotNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "设置", alternatives = listOf("目录")), result))
                assertTrue(left.resolvedX in 485..555 && right.resolvedX in 665..735)
                assertTrue(area.contains(left.resolvedX, left.resolvedY) && area.contains(right.resolvedX, right.resolvedY))
                assertNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "设置"), result))
            }
        } finally { frame.recycle() }
    }

    @Test fun readOnlyWorkflowRequiresBothImageAndTextFromTheSameFrame() {
        val frame = Bitmap.createBitmap(1280, 720, Bitmap.Config.ARGB_8888)
        val area = OcrRect(256, 493, 624, 628)
        val roi = listOf(256.0 / 1280, 493.0 / 720, 624.0 / 1280, 628.0 / 720)
        try {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 48f }
            Canvas(frame).apply {
                drawColor(Color.WHITE)
                drawText("首页设置", 980f, 195f, paint)
                drawText("目录列表", 300f, 570f, paint)
            }
            val icon = Bitmap.createBitmap(frame, area.left, area.top, area.width, area.height)
            val pixels = try { icon.workflowPixels() } finally { icon.recycle() }
            val host = ReadOnlyFrameHost(frame, pixels)
            host.sample(host.session, 5000).use { sample ->
                val first = sample.ocrIn(area)
                assertTrue(first.ok)
                assertSame(first, sample.ocrIn(area))
                assertNotNull(sample.pixels)
                assertEquals(1, host.frames)
            }
            val target = WorkflowOcrTarget("首页设置", "regex", regionHint = roi, strictRegion = true)
            val step = WorkflowStep("check", "只读检查", "stop_task", "template_and_ocr", ocrTarget = target,
                templateTarget = WorkflowTemplateTarget(listOf("tpl_123456abcdef.png")), retries = 0, timeoutMs = 2000, settleAfterMs = 0)
            val flow = AutomationWorkflow("check", "只读流程", "com.example.reader", listOf(step), screenWidth = 1280, screenHeight = 720)
            val fail = WorkflowExecutionEngine(host).run(flow)
            assertEquals("AUTOMATION_WORKFLOW_TEMPLATE_OCR_MISMATCH", fail.errorCode)
            val pass = step.copy(ocrTarget = target.copy(alternatives = listOf("^目录列表$")))
            assertEquals("completed", WorkflowExecutionEngine(host).run(flow.copy(steps = listOf(pass))).status)
        } finally { frame.recycle() }
    }

    @Test fun localRecognitionReturnsOriginalLandscapeCoordinatesAndIgnoresOutsideText() {
        val frame = Bitmap.createBitmap(1280, 720, Bitmap.Config.ARGB_8888)
        try {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 48f }
            Canvas(frame).apply {
                drawColor(Color.WHITE)
                drawText("首页设置", 980f, 195f, paint)
                drawText("目录列表", 300f, 570f, paint)
            }
            val area = OcrRect(256, 493, 624, 628)
            val result = MlKitVirtualScreenOcrEngine.recognizeRegion(frame, area, 5000)
            assertTrue(result.ok)
            assertEquals(1280, result.frameWidth)
            assertEquals(720, result.frameHeight)
            assertFalse(frame.isRecycled)
            assertNull(WorkflowOcrMatcher.matchesExpectation("首页", "contains", result))
            val target = WorkflowOcrTarget("首页设置", "exact", strictRegion = true,
                regionHint = listOf(256.0 / 1280, 493.0 / 720, 624.0 / 1280, 628.0 / 720), alternatives = listOf("目录列表"))
            val found = checkNotNull(WorkflowOcrMatcher.locateTarget(target, result))
            assertTrue(found.resolvedX in 375..425 && found.resolvedY in 530..574)
            assertEquals(found, WorkflowOcrMatcher.locateTarget(target.copy(matchMode = "regex", text = "目录列表|首页设置", alternatives = emptyList()), result))
            assertFalse(MlKitVirtualScreenOcrEngine.recognizeRegion(frame, area, 0).ok)
        } finally { frame.recycle() }
    }
}

/** 只替换取帧来源和时钟；使用生产版裁剪、缓存、模板匹配和执行器，任何输入请求均令测试失败。 */
internal class ReadOnlyFrameHost(private val frame: Bitmap, private val icon: WorkflowPixels? = null) : WorkflowExecutionHost {
    val session = SurfaceSession("screen", 2, frame.width, frame.height)
    var frames = 0
    private var clock = 0L
    override fun prepareSurface(workflow: AutomationWorkflow) = session
    override fun nowMs() = clock
    override fun sleepInterruptible(ms: Long): Boolean { clock += ms; return true }
    override fun sample(session: SurfaceSession, timeoutMs: Long) = WorkflowFrameSample(session, timeoutMs, {
        frames++
        frame.copy(Bitmap.Config.ARGB_8888, false)
    })
    override fun template(name: String) = icon
    private fun unexpected(): Nothing = throw AssertionError("只读回放禁止输入或整屏回退")
    override fun captureOcr(session: SurfaceSession) = unexpected()
    override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = unexpected()
    override fun injectTap(session: SurfaceSession, x: Int, y: Int) = unexpected()
    override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = unexpected()
    override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = unexpected()
    override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = unexpected()
    override fun pressBack(session: SurfaceSession) = unexpected()
    override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = unexpected()
}
