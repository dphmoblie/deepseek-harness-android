package io.deepseekharness.mobile.virtualscreen

import kotlin.math.hypot
import kotlin.math.roundToInt
import java.util.regex.Pattern

data class OcrRect(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width get() = (right - left).coerceAtLeast(0)
    val height get() = (bottom - top).coerceAtLeast(0)
    val centerX get() = left + width / 2
    val centerY get() = top + height / 2
    val area get() = width.toLong() * height
    fun contains(x: Int, y: Int) = x in left until right && y in top until bottom
    fun distanceTo(x: Int, y: Int) = hypot(
        maxOf(left.toDouble() - x, x.toDouble() - right, 0.0),
        maxOf(top.toDouble() - y, y.toDouble() - bottom, 0.0),
    )
}

data class OcrTextBlock(val text: String, val bounds: OcrRect, val confidence: Float? = null, val isLine: Boolean = true)
data class OcrRecognitionResult(
    val ok: Boolean, val blocks: List<OcrTextBlock>, val frameWidth: Int, val frameHeight: Int,
    val engine: String, val error: String? = null,
)
data class WorkflowOcrTarget(
    val text: String, val matchMode: String = "contains", val occurrence: Int = 0,
    val preferNearest: Boolean = true, val regionHint: List<Double>? = null,
    val offsetXRatio: Double = 0.0, val offsetYRatio: Double = 0.0,
    val contextAnchors: List<String> = emptyList(),
)
data class PickedOcrTarget(val target: WorkflowOcrTarget, val block: OcrTextBlock)
data class OcrTargetMatch(val block: OcrTextBlock, val resolvedX: Int, val resolvedY: Int)

object WorkflowOcrMatcher {
    private val invisible = Regex("[\u200B-\u200D\u2060\uFEFF]")
    private val whitespace = Regex("[\\s\\p{Z}]+")
    private val digits = Regex("\\p{Nd}{4}")
    private val readingOrder = compareBy<OcrTextBlock> { it.bounds.top }.thenBy { it.bounds.left }

    fun normalize(text: String) = text.replace(invisible, "").replace(whitespace, " ").trim()

    fun pickTargetForPoint(x: Int, y: Int, result: OcrRecognitionResult): PickedOcrTarget? {
        val width = result.frameWidth
        val height = result.frameHeight
        if (!result.ok || width <= 0 || height <= 0) return null
        val candidates = result.blocks.filter { it.bounds.area > 0 && normalize(it.text).isNotEmpty() }
        val inside = candidates.filter { it.bounds.contains(x, y) }.minByOrNull { it.bounds.area }
        val block = inside ?: candidates.minByOrNull { it.bounds.distanceTo(x, y) }
            ?.takeIf { it.bounds.distanceTo(x, y) <= minOf(width, height) * 0.14 } ?: return null
        val rect = block.bounds
        val text = normalize(block.text).take(200)
        val anchors = candidates.asSequence().filter { it != block }
            .sortedBy { it.bounds.distanceTo(rect.centerX, rect.centerY) }
            .map { normalize(it.text) }.filter { it != text && it.length in 1..24 }
            .distinct().take(4).toList()
        val region = listOf(rect.left.toDouble() / width - 0.04, rect.top.toDouble() / height - 0.04,
            rect.right.toDouble() / width + 0.04, rect.bottom.toDouble() / height + 0.04).map { it.coerceIn(0.0, 1.0) }
        return PickedOcrTarget(WorkflowOcrTarget(
            text = text, matchMode = if (text.length <= 12 && !digits.containsMatchIn(text)) "exact" else "contains",
            regionHint = region, offsetXRatio = if (inside != null) 0.0 else ((x - rect.centerX).toDouble() / width).coerceIn(-0.5, 0.5),
            offsetYRatio = if (inside != null) 0.0 else ((y - rect.centerY).toDouble() / height).coerceIn(-0.5, 0.5),
            contextAnchors = anchors,
        ), block)
    }

    fun locateTarget(target: WorkflowOcrTarget, result: OcrRecognitionResult): OcrTargetMatch? {
        val width = result.frameWidth
        val height = result.frameHeight
        if (!result.ok || width <= 0 || height <= 0) return null
        val matches = matching(target.text, target.matchMode, result).sortedWith(readingOrder)
        val expected = normalize(target.text)
        val region = target.regionHint?.takeIf { it.size == 4 }
        val block = if (!target.preferNearest && target.occurrence >= 0) matches.getOrNull(target.occurrence) else {
            matches.minByOrNull { candidate ->
                val rect = candidate.bounds
                val distance = region?.let {
                    hypot(rect.centerX.toDouble() / width - (it[0] + it[2]) / 2,
                        rect.centerY.toDouble() / height - (it[1] + it[3]) / 2)
                } ?: 0.0
                val anchors = target.contextAnchors.count { anchor ->
                    result.blocks.any { other -> other != candidate && normalize(other.text) == normalize(anchor) &&
                        other.bounds.distanceTo(rect.centerX, rect.centerY) <= minOf(width, height) * 0.25 }
                }
                distance - (if (normalize(candidate.text) == expected) 0.10 else 0.0) - anchors * 0.12
            }
        } ?: return null
        return OcrTargetMatch(block,
            (block.bounds.centerX + target.offsetXRatio * width).roundToInt().coerceIn(0, width - 1),
            (block.bounds.centerY + target.offsetYRatio * height).roundToInt().coerceIn(0, height - 1))
    }

    fun matchesExpectation(expectedText: String, matchMode: String, result: OcrRecognitionResult): OcrTextBlock? =
        matching(expectedText, matchMode, result).minWithOrNull(readingOrder)

    private fun matching(text: String, mode: String, result: OcrRecognitionResult): List<OcrTextBlock> {
        val expected = normalize(text)
        if (!result.ok || expected.isEmpty()) return emptyList()
        val regex = if (mode == "regex") runCatching { Regex(text) }.getOrNull() ?: return emptyList() else null
        return result.blocks.filter { block ->
            val normalized = normalize(block.text).take(512)
            when (mode) {
                "exact" -> normalized == expected
                "contains" -> normalized.contains(expected)
                "regex" -> regex != null && boundedMatch(regex.toPattern(), normalized)
                else -> false
            }
        }.distinctBy { normalize(it.text) to it.bounds }
    }

    private fun boundedMatch(pattern: Pattern, text: String): Boolean {
        var remaining = 20_000
        val input = object : CharSequence {
            override val length = text.length
            override fun get(index: Int): Char {
                if (--remaining < 0) throw MatchBudgetExceeded()
                return text[index]
            }
            override fun subSequence(startIndex: Int, endIndex: Int): CharSequence = text.subSequence(startIndex, endIndex)
        }
        return try { pattern.matcher(input).find() } catch (_: MatchBudgetExceeded) { false } catch (_: StackOverflowError) { false }
    }

    private class MatchBudgetExceeded : RuntimeException(null, null, false, false)
}
