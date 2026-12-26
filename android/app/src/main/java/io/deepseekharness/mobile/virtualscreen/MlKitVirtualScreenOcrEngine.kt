package io.deepseekharness.mobile.virtualscreen

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal interface VirtualScreenOcrEngine {
    fun recognize(bitmap: Bitmap, timeoutMs: Long = 5_000L, local: Boolean = false): OcrRecognitionResult
}

internal object MlKitVirtualScreenOcrEngine : VirtualScreenOcrEngine {
    const val ENGINE = "mlkit_chinese"
    private val client by lazy { TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()) }
    private val occupied = AtomicBoolean()

    override fun recognize(bitmap: Bitmap, timeoutMs: Long, local: Boolean): OcrRecognitionResult = runCatching {
        if (!occupied.compareAndSet(false, true)) return unavailable()
        var owned: Bitmap? = null
        var task: com.google.android.gms.tasks.Task<com.google.mlkit.vision.text.Text>? = null
        try {
            val copy = checkNotNull(bitmap.copy(Bitmap.Config.ARGB_8888, false))
            owned = copy
            val pending = client.process(InputImage.fromBitmap(copy, 0))
            task = pending
            val result = Tasks.await(pending, timeoutMs.coerceIn(1, 5_000L), TimeUnit.MILLISECONDS)
            val blocks = buildList {
                fun addBlock(text: String, box: android.graphics.Rect?, confidence: Float?, isLine: Boolean) {
                    if (box != null && text.isNotBlank()) add(OcrTextBlock(text, OcrRect(box.left, box.top, box.right, box.bottom), confidence, isLine))
                }
                for (block in result.textBlocks) for (line in block.lines) {
                    val box = line.boundingBox
                    if (local && box != null) {
                        val row = OcrTextBlock(line.text, OcrRect(box.left, box.top, box.right, box.bottom), line.confidence)
                        val label = OcrLabelLayout.wideLabel(row)
                        if (label != null) {
                            val symbols = line.elements.flatMap { it.symbols }.mapNotNull { symbol ->
                                val b = symbol.boundingBox ?: return@mapNotNull null
                                if (symbol.text.isBlank()) return@mapNotNull null
                                OcrTextBlock(symbol.text, OcrRect(b.left, b.top, b.right, b.bottom))
                            }
                            addAll(OcrLabelLayout.split(row, label, symbols, copy::hasLabelGap))
                            continue
                        }
                    }
                    addBlock(line.text, box, line.confidence, true)
                    for (element in line.elements) addBlock(element.text, element.boundingBox, element.confidence, false)
                }
            }
            OcrRecognitionResult(true, blocks.distinctBy { it.text to it.bounds }, bitmap.width, bitmap.height, ENGINE)
        } finally {
            val pending = task
            if (pending == null || pending.isComplete) {
                owned?.recycle()
                occupied.set(false)
            } else {
                pending.addOnCompleteListener({ command -> command.run() }) {
                    owned?.recycle()
                    occupied.set(false)
                }
            }
        }
    }.getOrElse { unavailable() }

    private fun unavailable() = OcrRecognitionResult(false, emptyList(), 0, 0, ENGINE, "AUTOMATION_WORKFLOW_OCR_UNAVAILABLE")
}

/** 在字高中间三分之二查找连续低对比度列，限制每次读取的像素数；无须再次运行识别器。 */
private fun Bitmap.hasLabelGap(box: OcrRect): Boolean {
    if (box.left < 0 || box.top < 0 || box.right > width || box.bottom > height || box.area !in 1L..262_144L) return false
    val inset = box.height / 6
    val rows = box.height - 2 * inset
    val pixels = IntArray(rows * box.width)
    getPixels(pixels, 0, box.width, box.left, box.top + inset, box.width, rows)
    var gap = 0
    for (x in 0 until box.width) {
        var low = 255
        var high = 0
        for (y in 0 until rows) {
            val color = pixels[y * box.width + x]
            val light = (77 * (color ushr 16 and 255) + 150 * (color ushr 8 and 255) + 29 * (color and 255)) ushr 8
            low = minOf(low, light)
            high = maxOf(high, light)
            if (high - low > 80) break
        }
        gap = if (high - low <= 80) gap + 1 else 0
        if (gap >= box.height * 0.4) return true
    }
    return false
}

/** 从边缘填掉连通的浅色背景，保留深色描边内的亮笔画。队列由选区面积限制，每个像素至多入队一次。 */
internal fun outlineInk(pixels: IntArray, width: Int, height: Int): Boolean {
    require(width in 8..512 && height in 8..180 && pixels.size == width * height)
    val queue = IntArray(pixels.size)
    var head = 0
    var tail = 0
    for (i in pixels.indices) {
        val c = pixels[i]
        val luma = (77 * (c ushr 16 and 255) + 150 * (c ushr 8 and 255) + 29 * (c and 255)) ushr 8
        pixels[i] = if (luma >= 135) 1 else 0
    }
    fun visit(i: Int) {
        if (pixels[i] != 1) return
        pixels[i] = 0
        queue[tail++] = i
    }
    for (x in 0 until width) { visit(x); visit(pixels.size - width + x) }
    for (y in 0 until height) { visit(y * width); visit(y * width + width - 1) }
    while (head < tail) {
        val i = queue[head++]
        if (i % width > 0) visit(i - 1)
        if (i % width < width - 1) visit(i + 1)
        if (i >= width) visit(i - width)
        if (i < pixels.size - width) visit(i + width)
    }
    val ink = pixels.sum()
    for (i in pixels.indices) pixels[i] = if (pixels[i] == 1) android.graphics.Color.BLACK else android.graphics.Color.WHITE
    return ink in pixels.size / 100 + 1..pixels.size / 3
}

/** 只向识别器提供选区像素。放大小字后把边框还原至副屏坐标，不向外暴露局部坐标或截图。 */
internal fun VirtualScreenOcrEngine.recognizeRegion(frame: Bitmap, area: OcrRect, timeoutMs: Long, outlined: Boolean = false): OcrRecognitionResult {
    fun unavailable() = OcrRecognitionResult(false, emptyList(), frame.width, frame.height,
        MlKitVirtualScreenOcrEngine.ENGINE, "AUTOMATION_WORKFLOW_OCR_UNAVAILABLE")
    if (timeoutMs <= 0 || area.left < 0 || area.top < 0 || area.right > frame.width || area.bottom > frame.height ||
        area.width < 8 || area.height < 8) return unavailable()
    val started = android.os.SystemClock.elapsedRealtime()
    val crop = if (outlined) {
        if (area.width > 512 || area.height > 180) return unavailable()
        val pixels = IntArray(area.width * area.height)
        frame.getPixels(pixels, 0, area.width, area.left, area.top, area.width, area.height)
        if (!outlineInk(pixels, area.width, area.height)) return OcrRecognitionResult(true, emptyList(), frame.width, frame.height, MlKitVirtualScreenOcrEngine.ENGINE)
        Bitmap.createBitmap(pixels, area.width, area.height, Bitmap.Config.ARGB_8888)
    } else Bitmap.createBitmap(frame, area.left, area.top, area.width, area.height)
    try {
        val short = minOf(area.width, area.height)
        val scale = when {
            outlined -> 3
            short < 32 && area.area <= 65_536 -> 4
            short < 80 && area.area <= 262_144 -> 2
            else -> 1
        }
        val image = if (scale == 1) crop else Bitmap.createScaledBitmap(crop, area.width * scale, area.height * scale, true)
        try {
            val remaining = timeoutMs - (android.os.SystemClock.elapsedRealtime() - started)
            if (remaining <= 0 || image.width < 32 || image.height < 32) return unavailable()
            val result = recognize(image, remaining, local = true)
            if (!result.ok) return result
            val blocks = result.blocks.mapNotNull { block ->
                val b = block.bounds
                val bounds = OcrRect(area.left + b.left.coerceIn(0, image.width) / scale,
                    area.top + b.top.coerceIn(0, image.height) / scale,
                    area.left + (b.right.coerceIn(0, image.width) + scale - 1) / scale,
                    area.top + (b.bottom.coerceIn(0, image.height) + scale - 1) / scale)
                if (bounds.area == 0L) null else block.copy(bounds = bounds)
            }
            return result.copy(blocks = blocks, frameWidth = frame.width, frameHeight = frame.height)
        } finally { if (image !== crop) image.recycle() }
    } finally { if (crop !== frame) crop.recycle() }
}
