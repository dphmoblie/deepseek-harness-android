package io.deepseekharness.mobile.virtualscreen

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal interface VirtualScreenOcrEngine {
    fun recognize(bitmap: Bitmap, timeoutMs: Long = 5_000L): OcrRecognitionResult
}

internal object MlKitVirtualScreenOcrEngine : VirtualScreenOcrEngine {
    const val ENGINE = "mlkit_chinese"
    private val client by lazy { TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()) }
    private val occupied = AtomicBoolean()

    override fun recognize(bitmap: Bitmap, timeoutMs: Long): OcrRecognitionResult = runCatching {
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
                    addBlock(line.text, line.boundingBox, line.confidence, true)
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
