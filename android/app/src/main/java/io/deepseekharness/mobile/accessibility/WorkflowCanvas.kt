package io.deepseekharness.mobile.accessibility

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.math.ceil
import kotlin.math.floor

internal fun Bitmap.workflowPixels(): WorkflowPixels {
    if (width.toLong() * height > 12_000_000) workflowInvalid("画面过大")
    return WorkflowPixels(width, height, IntArray(width * height).also { getPixels(it, 0, width, 0, 0, width, height) })
}

internal object WorkflowCanvas {
    private const val PREFIX = "data:image/png;base64,"
    private const val MAX_URL = 24 * 1024 * 1024
    private fun png(bitmap: Bitmap): ByteArray = ByteArrayOutputStream().use { output ->
        if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) workflowInvalid("图片编码")
        output.toByteArray()
    }
    private fun url(data: ByteArray): String {
        if (data.size > (MAX_URL - PREFIX.length) / 4 * 3) workflowInvalid("图片大小")
        return PREFIX + Base64.encodeToString(data, Base64.NO_WRAP)
    }
    private fun decode(value: String): Bitmap {
        if (!value.startsWith(PREFIX) || value.length > MAX_URL) workflowInvalid("静态帧")
        val data = runCatching { Base64.decode(value.substring(PREFIX.length), Base64.NO_WRAP) }.getOrNull() ?: workflowInvalid("图片编码")
        val info = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, info)
        if (info.outMimeType != "image/png" || info.outWidth !in 1..8192 || info.outHeight !in 1..8192 ||
            info.outWidth.toLong() * info.outHeight > 12_000_000) workflowInvalid("静态帧尺寸或格式")
        return BitmapFactory.decodeByteArray(data, 0, data.size) ?: workflowInvalid("静态帧")
    }

    private fun packageName(fields: WorkflowFields) = fields.string("packageName", 1, 255)
        .takeIf { AccessibilityAutomationPolicy.validPackage(it) } ?: workflowInvalid("应用包名")

    private fun screen(pkg: String, start: Boolean = false, step: WorkflowStep = WorkflowStep("frame", "采样画面", "wait")) =
        AutomationWorkflow("canvas", "副屏画布", pkg, listOf(step), autoLoadOnStart = start)

    private fun frame(host: AndroidWorkflowHost, session: SurfaceSession, pkg: String): JSONObject {
        val bitmap = host.bitmap(session, 2000) ?: workflowInvalid("副屏画面未就绪")
        return try {
            val timestamp = System.currentTimeMillis()
            workflowJson("sessionId" to session.sessionId, "packageName" to pkg, "width" to bitmap.width, "height" to bitmap.height,
                "imageDataUrl" to url(png(bitmap)), "timestampMs" to timestamp)
        } finally { bitmap.recycle() }
    }

    /** 预览只允许读取当前工作流或待审补丁正在引用的图块，外部设备工具不提供此操作。 */
    fun preview(app: Context, input: JSONObject): JSONObject {
        val f = WorkflowFields(input, "模板预览", "workflowId", "templateName")
        val name = f.string("templateName", 20, 20).takeIf(templateNamePattern::matches) ?: f.fail("templateName")
        val flow = AutomationWorkflowStore.get(AutomationWorkflowPreferences.from(app), f.identifier("workflowId"))
            ?: AutomationWorkflowStore.missing()
        if (name !in flow.imageNames()) f.fail("templateName")
        val bytes = WorkflowFiles(app.filesDir).readImage(name) ?: f.fail("templateName")
        return workflowJson("imageDataUrl" to url(bytes))
    }

    private fun AutomationWorkflow.withCanvas(fields: WorkflowFields): AutomationWorkflow {
        val width = fields.int("screenWidth", 0..Int.MAX_VALUE, 0)
        val height = fields.int("screenHeight", 0..Int.MAX_VALUE, 0)
        if ((width == 0) != (height == 0)) fields.fail("screenWidth")
        return copy(screenWidth = width, screenHeight = height)
    }

    fun capture(app: Context, input: JSONObject): JSONObject {
        val fields = WorkflowFields(input, "采样", "packageName", "startIfNeeded", "screenWidth", "screenHeight")
        val pkg = packageName(fields)
        val start = fields.boolean("startIfNeeded", false)
        return AutomationWorkflowRunner.canvasAction(app, pkg) { control ->
            val host = AndroidWorkflowHost(app, false, control, existingOnly = !start)
            frame(host, host.prepareSurface(screen(pkg, start).withCanvas(fields)), pkg)
        }
    }

    fun step(app: Context, input: JSONObject): JSONObject {
        val fields = WorkflowFields(input, "画布单步", "packageName", "sessionId", "step", "captureNextFrame", "screenWidth", "screenHeight")
        val expectedSession = fields.identifier("sessionId")
        val pkg = packageName(fields)
        val capture = fields.boolean("captureNextFrame", true)
        val raw = AutomationWorkflowCodec.step(fields.obj("step") ?: fields.fail("step"))
        if (!raw.enabled) fields.fail("step")
        // 单步只执行本节点，不追逐草稿中的分支，也不在动作失败后自动重发。
        val flow = screen(pkg, step = raw.copy(nextSteps = emptyList(), onErrorStepId = null, optional = false,
            onFailure = "stop", retries = 0, aiRecoveryMode = null)).withCanvas(fields).validated()
        return AutomationWorkflowRunner.canvasAction(app, pkg) { control ->
            val host = AndroidWorkflowHost(app, false, control, existingOnly = true)
            val session = host.prepareSurface(flow)
            // 不允许把旧静态帧上的动作投到同包名的新副屏。
            requireCanvasSession(expectedSession, session.sessionId)
            val result = WorkflowExecutionEngine(host, session).run(flow, control)
            if (result.status != "completed") throw AutomationWorkflowException(result.errorCode ?: "AUTOMATION_WORKFLOW_CANCELLED",
                result.errorMessage ?: "画布动作已取消")
            if (capture) frame(host, session, pkg) else workflowJson("performed" to true)
        }
    }

    internal fun requireCanvasSession(expected: String, actual: String?) {
        if (expected != actual || !workflowIdPattern.matches(expected)) workflowInvalid("副屏会话已切换，请刷新画面")
    }

    private fun rect(values: List<Double>, w: Int, h: Int): Rect {
        val normalized = values.all { it <= 1.0 }
        val x = if (normalized) w.toDouble() else 1.0
        val y = if (normalized) h.toDouble() else 1.0
        return Rect(floor(values[0] * x).toInt(), floor(values[1] * y).toInt(),
            ceil(values[2] * x).toInt(), ceil(values[3] * y).toInt()).also {
            if (it.isEmpty || it.right > w || it.bottom > h) workflowInvalid("裁剪或遮罩区域")
        }
    }

    fun crop(app: Context, input: JSONObject): JSONObject {
        val fields = WorkflowFields(input, "裁剪", "packageName", "imageDataUrl", "cropRect", "greenMaskRects", "verifyMatch")
        val area = fields.rectangle("cropRect", 8192.0) ?: fields.fail("cropRect")
        val masks = fields.array("greenMaskRects", 0..64)?.let { list ->
            List(list.length()) { i -> WorkflowFields(workflowJson("rect" to list.opt(i)), "遮罩", "rect")
                .rectangle("rect", 8192.0) ?: fields.fail("greenMaskRects") }
        }.orEmpty()
        val verify = fields.boolean("verifyMatch", false)
        val pkg = if (input.has("packageName")) packageName(fields) else null
        val source = if (input.has("imageDataUrl")) decode(fields.string("imageDataUrl", 1, MAX_URL)) else {
            if (pkg == null) fields.fail("packageName")
            requireWorkflowAccess(app, pkg)
            val host = AndroidWorkflowHost(app, false, WorkflowExecutionControl(), existingOnly = true)
            host.bitmap(host.prepareSurface(screen(pkg)), 2000) ?: workflowInvalid("副屏画面未就绪")
        }
        try {
            val bounds = rect(area, source.width, source.height)
            val w = bounds.width()
            val h = bounds.height()
            if (w > 2048 || h > 2048 || w * h > 1_048_576) workflowInvalid("模板尺寸")
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            try {
                val canvas = Canvas(bitmap)
                canvas.drawBitmap(source, bounds, Rect(0, 0, w, h), null)
                val paint = Paint().apply { color = Color.GREEN }
                // 遮罩以裁剪后小图的左上角为原点，支持归一化或像素边界。
                masks.forEach { canvas.drawRect(rect(it, w, h), paint) }
                val green = masks.isNotEmpty()
                val verified = verify && WorkflowTemplateMatcher.find(source.workflowPixels(), bitmap.workflowPixels(),
                    greenMask = green) != null
                val bytes = png(bitmap)
                val name = WorkflowFiles(app.filesDir).saveImage(bytes)
                return WorkflowTemplateImage(name, w, h, green).toJson().put("previewDataUrl", url(bytes)).put("verified", verified)
            } finally { bitmap.recycle() }
        } finally { source.recycle() }
    }
}
