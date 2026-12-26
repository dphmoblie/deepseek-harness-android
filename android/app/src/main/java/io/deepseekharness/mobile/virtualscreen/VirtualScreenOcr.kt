package io.deepseekharness.mobile.virtualscreen

import com.google.re2j.Pattern
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.roundToInt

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
    val alternatives: List<String> = emptyList(), val strictRegion: Boolean = false,
) {
    /** 旧录制区域只是排序提示；明确框选后才限制识别范围。右、下边界不含在内。 */
    fun searchRect(width: Int, height: Int): OcrRect? {
        val r = regionHint ?: return null
        if (!strictRegion || width <= 0 || height <= 0 || r.size != 4 || r.any { it !in 0.0..1.0 } || r[0] >= r[2] || r[1] >= r[3]) return null
        return OcrRect(floor(r[0] * width + 1e-8).toInt(), floor(r[1] * height + 1e-8).toInt(),
            ceil(r[2] * width - 1e-8).toInt(), ceil(r[3] * height - 1e-8).toInt()).takeIf { it.area > 0 }
    }
}
data class PickedOcrTarget(val target: WorkflowOcrTarget, val block: OcrTextBlock)
data class OcrTargetMatch(val block: OcrTextBlock, val resolvedX: Int, val resolvedY: Int)

object WorkflowOcrMatcher {
    private val invisible = Regex("[\u200B-\u200D\u2060\uFEFF]")
    private val whitespace = Regex("[\\s\\p{Z}]+")
    private val digits = Regex("\\p{Nd}{4}")
    private val readingOrder = compareBy<OcrTextBlock> { it.bounds.top }.thenBy { it.bounds.left }

    fun normalize(text: String) = text.replace(invisible, "").replace(whitespace, " ").trim()

    /** 局部文字容忍全角排版和汉字间的分词空格，不合并相邻数字，也不改写正则元字符。 */
    internal fun label(text: String): String {
        val clean = normalize(text)
        fun isHan(c: Char) = c in '\u3400'..'\u9fff'
        return buildString(clean.length) {
            for ((index, c) in clean.withIndex()) {
                if (c == ' ' && index > 0 && index < clean.lastIndex && isHan(clean[index - 1]) && isHan(clean[index + 1])) continue
                append(if (c in '\uff01'..'\uff5e') c - 0xfee0 else c)
            }
        }
    }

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
        val area = if (target.strictRegion) target.searchRect(width, height) ?: return null else null
        val options = listOf(target.text) + target.alternatives
        val matches = matching(options, target.matchMode, result, area).sortedWith(readingOrder)
        val fold = area != null && target.matchMode != "regex"
        val expected = options.map { if (fold) label(it) else normalize(it) }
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
                // 置信度只给同一选区的近似平局加权，不与模板阈值混用，也不改变按序号查找的顺序。
                val confidence = if (area == null) 0f else candidate.confidence?.coerceIn(0f, 1f) ?: 0f
                val actual = if (fold) label(candidate.text) else normalize(candidate.text)
                distance - (if (actual in expected) 0.10 else 0.0) - anchors * 0.12 - confidence * 0.01
            }
        } ?: return null
        val x = (block.bounds.centerX + target.offsetXRatio * width).roundToInt()
        val y = (block.bounds.centerY + target.offsetYRatio * height).roundToInt()
        // 越界偏移不能夹到屏幕边缘误点；单独指定的动作点由执行器在识别成功后处理。
        if (area != null && !area.contains(x, y)) return null
        return OcrTargetMatch(block, x.coerceIn(0, width - 1), y.coerceIn(0, height - 1))
    }

    fun matchesExpectation(expectedText: String, matchMode: String, result: OcrRecognitionResult): OcrTextBlock? =
        matching(listOf(expectedText), matchMode, result, null).minWithOrNull(readingOrder)

    // Android 的系统正则会把自定义字符序列转成对象字符串，既丢失原文又绕过逐字符预算。
    // 使用线性时间引擎，限制每个表达式和待匹配行的长度。不支持的语法不能退回回溯引擎。
    private fun pattern(text: String): Pattern? {
        if (text.length !in 1..200) return null
        return try {
            Pattern.compile(text).takeIf { it.programSize() <= 4096 }
        } catch (_: com.google.re2j.PatternSyntaxException) { null }
    }

    fun supportsPattern(text: String) = pattern(text) != null

    private fun matching(texts: List<String>, mode: String, result: OcrRecognitionResult, area: OcrRect?): List<OcrTextBlock> {
        if (!result.ok || texts.size !in 1..16) return emptyList()
        val fold = area != null && mode != "regex"
        val expected = texts.map { if (fold) label(it) else normalize(it) }
        if (expected.any { it.isEmpty() }) return emptyList()
        val patterns = if (mode == "regex") texts.map { pattern(it) ?: return emptyList() } else emptyList()
        return result.blocks.filter { block ->
            val box = block.bounds
            if (box.area <= 0 || block.confidence?.isFinite() == false || area != null &&
                (box.left < area.left || box.top < area.top || box.right > area.right || box.bottom > area.bottom)) return@filter false
            val normalized = if (fold) label(block.text.take(512)) else normalize(block.text).take(512)
            if (normalized.isEmpty()) return@filter false
            // 分词结果中的单个数字不能掩盖整行的多位数，例如把 10 的末位当成 0。
            if (area != null && !block.isLine && normalized.all(Char::isDigit) && result.blocks.any { line ->
                    line.isLine && line.bounds.contains(box.centerX, box.centerY) && line.text.count(Char::isDigit) > normalized.length
                }) return@filter false
            fun completeNumber(start: Int, end: Int): Boolean = area == null ||
                !(normalized[start].isDigit() && normalized.getOrNull(start - 1)?.isDigit() == true ||
                    normalized[end - 1].isDigit() && normalized.getOrNull(end)?.isDigit() == true)
            when (mode) {
                "exact" -> normalized in expected
                "contains" -> expected.any { word ->
                    var index = normalized.indexOf(word)
                    while (index >= 0) {
                        if (completeNumber(index, index + word.length)) return@any true
                        index = normalized.indexOf(word, index + 1)
                    }
                    false
                }
                "regex" -> patterns.any { expression ->
                    val matcher = expression.matcher(normalized)
                    // 零宽命中不是文字证据；不能把空分支当成任意按钮。
                    while (matcher.find()) {
                        if (matcher.end() > matcher.start() && completeNumber(matcher.start(), matcher.end())) return@any true
                    }
                    false
                }
                else -> false
            }
        }.distinctBy { normalize(it.text) to it.bounds }
    }
}
