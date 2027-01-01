package io.deepseekharness.mobile.accessibility

import android.icu.text.Transliterator
import android.os.Build
import com.google.re2j.Pattern
import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrMatcher
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

internal class MaaCanvas(val width: Int, val height: Int, val session: SurfaceSession, val mode: String) {
    val w = session.width
    val h = session.height
    private val fit = minOf(w.toDouble() / width, h.toDouble() / height)
    val sx = if (mode == "normalized") w.toDouble() / width else fit
    val sy = if (mode == "normalized") h.toDouble() / height else fit
    private val dx = (w - width * sx) / 2
    private val dy = (h - height * sy) / 2
    val full = OcrRect(0, 0, w, h)
    init {
        require(width > 0 && height > 0 && w > 0 && h > 0)
        if (mode == "strict" && (width != w || height != h)) throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "请确认副屏画布或选择弹性适配")
    }
    fun telemetry() = workflowJson("referenceWidth" to width, "referenceHeight" to height, "actualWidth" to w, "actualHeight" to h,
        "scaleMode" to mode, "scaleX" to sx, "scaleY" to sy)
    fun normalized(r: OcrRect) = listOf(r.left.toDouble()/w, r.top.toDouble()/h, r.right.toDouble()/w, r.bottom.toDouble()/h)
    fun rect(raw: Any?, offset: JSONArray?, previous: Map<String, OcrRect>, fallback: OcrRect?, point: Boolean = false): OcrRect? {
        val base = when (raw) {
            is String -> previous[raw] ?: return null
            is JSONArray -> {
                if (raw.length() == 2 && point) {
                    val x = raw.getInt(0); val y = raw.getInt(1)
                    OcrRect((x*sx+dx).roundToInt(), (y*sy+dy).roundToInt(), ((x+1.0)*sx+dx).roundToInt(), ((y+1.0)*sy+dy).roundToInt())
                } else {
                    if (raw.length() != 4) return null
                    val x = raw.getInt(0); val y = raw.getInt(1)
                    val rw = raw.getInt(2); val rh = raw.getInt(3)
                    if (x == 0 && y == 0 && rw == 0 && rh == 0 && !point) full else
                        OcrRect((x*sx+dx).roundToInt(), (y*sy+dy).roundToInt(), ((x.toDouble()+rw)*sx+dx).roundToInt(), ((y.toDouble()+rh)*sy+dy).roundToInt())
                }
            }
            null, true, JSONObject.NULL -> fallback ?: return null
            else -> return null
        }
        fun delta(i: Int) = ((offset?.optInt(i) ?: 0) * if (i % 2 == 0) sx else sy).roundToInt()
        val x = base.left + delta(0); val y = base.top + delta(1)
        val right = x + base.width + delta(2); val bottom = y + base.height + delta(3)
        if (point && (x !in 0 until w || y !in 0 until h || right < x || bottom < y)) return null
        return OcrRect(maxOf(0,x), maxOf(0,y), minOf(w, if (point) maxOf(x+1,right) else right), minOf(h, if (point) maxOf(y+1,bottom) else bottom)).takeIf { it.area > 0 }
    }
}

internal data class MaaHit(val box: OcrRect, val score: Double = 1.0, val text: String = "", val roi: OcrRect = box,
    val filtered: List<OcrRect> = listOf(box))

internal class MaaVision(
    private val load: (String) -> WorkflowPixels?,
    private val checkpoint: () -> Unit,
    private val onUnavailable: () -> Unit = {},
    private val onOcrMiss: (List<String>, List<String>) -> Unit = { _, _ -> },
) {
    private val cache = WorkflowTemplateMatcher.ScaledCache()
    private val patterns = mutableMapOf<String, Pattern>()
    private val transliterator by lazy {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching { Transliterator.getInstance("Traditional-Simplified") }.getOrNull()
        } else null
    }
    private fun toSimplified(text: String): String {
        // 旧版系统不解析 Android 10 才提供的转换方法，直接进入下方字形回退表。
        val converted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            transliterator?.let { runCatching { it.transliterate(text) }.getOrNull() } ?: text
        } else text
        // JVM 单测或旧版 Android 回退表，覆盖游戏字体高频混出的繁体字形（如 ML Kit 把「费」识作「費」）。
        return buildString(converted.length) {
            for (c in converted) append(TRAD_FALLBACK[c] ?: c)
        }
    }
    private fun pattern(value: String): Pattern {
        require(value.length <= 1024)
        return patterns.getOrPut(value) { Pattern.compile(value) }
    }
    fun match(type: String, p: JSONObject, frame: WorkflowSample, canvas: MaaCanvas, area: OcrRect,
              sub: (Any) -> MaaHit?): MaaHit? {
        val hits = when (type) {
            "DirectHit" -> listOf(MaaHit(area))
            "And", "Or" -> {
                val entries = p.opt(if (type == "And") "all_of" else "any_of").many()
                if (type == "Or") return entries.firstNotNullOfOrNull(sub)
                val all = entries.map { sub(it) ?: return null }
                return all.getOrNull(p.optInt("box_index", 0))
            }
            "OCR" -> {
                val result = frame.ocrIn(area)
                if (!result.ok) { onUnavailable(); return null }
                val expected = p.namesOf("expected")
                // MaaFramework 的 OCR 置信度阈值默认 0.3；数组形式按 expected 顺序逐项对应。
                val thresholds = p.opt("threshold").many().mapNotNull { (it as? Number)?.toDouble() }
                fun thresholdAt(index: Int): Double = when {
                    thresholds.isEmpty() -> 0.3
                    thresholds.size == 1 -> thresholds[0]
                    else -> thresholds.getOrNull(index) ?: thresholds.last()
                }
                val replacements = p.opt("replace").many().let { if (it.firstOrNull() is String) listOf(JSONArray(it)) else it }
                fun matchesIn(sample: io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult, region: OcrRect) = sample.blocks.mapNotNull { block ->
                    val b = block.bounds
                    if (!region.contains(b.centerX, b.centerY)) return@mapNotNull null
                    val confidence = block.confidence?.toDouble() ?: 1.0
                    if (expected.isEmpty() && confidence < thresholdAt(0)) return@mapNotNull null
                    val replaced = replacements.fold(block.text) { text, pair ->
                        pair as JSONArray
                        pattern(pair.getString(0)).matcher(text).replaceAll(pair.getString(1)).take(2048)
                    }
                    // 复用局部标签归一化，去掉汉字间分词空格与全角排版，并将 ML Kit 混出的繁体字形统一转简体。
                    val text = toSimplified(WorkflowOcrMatcher.label(replaced))
                    val matched = expected.isEmpty() || expected.withIndex().any { (index, term) ->
                        confidence >= thresholdAt(index) && when (p.optString("match")) {
                            "exact" -> toSimplified(WorkflowOcrMatcher.label(term)) == text
                            "contains" -> toSimplified(WorkflowOcrMatcher.label(term)) in text
                            else -> pattern(term).matcher(text).find()
                        }
                    }
                    if (matched) MaaHit(b, confidence, text) else null
                }
                var matched = matchesIn(result, area)
                // 相似长标签只用于定位复核区域，不能直接判命中。限定纯汉字和单个错字，不放宽正则或精确匹配。
                if (matched.isEmpty() && area.height >= 80 && area != canvas.full) {
                    val labels = expected.filter { it.length in 6..24 && it.all { c -> c in '一'..'鿿' } }.take(16)
                    if (labels.isNotEmpty()) {
                        val row = result.blocks.firstOrNull { block ->
                            val b = block.bounds
                            val text = toSimplified(WorkflowOcrMatcher.label(block.text)).trim { it !in '一'..'鿿' }
                            b.height in 10..45 && b.width in 48..768 && area.contains(b.centerX, b.centerY) &&
                                labels.any { label -> label.length == text.length && label.indices.count { label[it] != text[it] } == 1 }
                        }?.bounds
                        if (row != null) {
                            // 改变留白使识别器分别尝试小字放大和原始尺度；复核结果必须仍在原行内。
                            for (pad in listOf(row.height / 2, 3, 40).distinct()) {
                                checkpoint()
                                val region = OcrRect(maxOf(area.left, row.left - pad), maxOf(area.top, row.top - pad),
                                    minOf(area.right, row.right + pad), minOf(area.bottom, row.bottom + pad))
                                val retry = frame.ocrIn(region)
                                if (!retry.ok) { onUnavailable(); return null }
                                matched = matchesIn(retry, row)
                                if (matched.isNotEmpty()) break
                            }
                        }
                    }
                }
                // 两侧装饰可能与标题连成一行。只在原选区内最多重试两种尺度，仍按原规则匹配。
                if (matched.isEmpty() && expected.isNotEmpty() && area.height in 80..180 &&
                    area.width in 2 * area.height..4 * area.height && area != canvas.full) {
                    val inset = area.width / 4
                    val vertical = area.height / 4
                    val center = OcrRect(area.left + inset, area.top, area.right - inset, area.bottom)
                    val tight = OcrRect(center.left, area.top + vertical, center.right, area.bottom - vertical)
                    for (region in listOf(tight, center)) {
                        checkpoint()
                        val retry = frame.ocrIn(region)
                        if (!retry.ok) { onUnavailable(); return null }
                        matched = matchesIn(retry, region)
                        if (matched.isNotEmpty()) break
                    }
                    if (matched.isEmpty()) {
                        checkpoint()
                        frame.outlinedOcrIn(tight)?.let { retry ->
                            if (!retry.ok) { onUnavailable(); return null }
                            matched = matchesIn(retry, tight)
                        }
                    }
                }
                if (matched.isEmpty() && expected.isNotEmpty() && result.blocks.isNotEmpty()) {
                    onOcrMiss(expected, result.blocks.filter { area.contains(it.bounds.centerX, it.bounds.centerY) }.map { it.text }.distinct().take(6))
                }
                matched
            }
            "TemplateMatch" -> {
                val pixels = frame.pixels ?: run { onUnavailable(); return null }
                val thresholds = p.opt("threshold").many()
                p.namesOf("template").flatMapIndexed { index, name ->
                    val template = cache.get(name, minOf(canvas.sx, canvas.sy)) { load(name) } ?: return@flatMapIndexed emptyList()
                    val matches = mutableListOf<WorkflowTemplateMatch>()
                    val threshold = (thresholds.getOrNull(index) ?: thresholds.firstOrNull()) as? Number
                    WorkflowTemplateMatcher.find(pixels, template, canvas.normalized(area), threshold?.toDouble() ?: .7,
                        p.optBoolean("green_mask"), matches, checkpoint)
                    val unique = mutableListOf<MaaHit>()
                    for (hit in matches.sortedByDescending { it.score }) {
                        if (unique.any { it.box.contains(hit.x, hit.y) }) continue
                        val x = hit.x - template.width/2; val y = hit.y - template.height/2
                        unique.add(MaaHit(OcrRect(x, y, x+template.width, y+template.height), hit.score))
                    }
                    unique
                }
            }
            "ColorMatch" -> colors(p, frame.pixels ?: run { onUnavailable(); return null }, area)
            else -> return null
        }
        val ordered = when (p.optString("order_by", if (type == "TemplateMatch") "Score" else "Horizontal")) {
            "Score" -> hits.sortedByDescending { it.score }
            "Vertical" -> hits.sortedBy { it.box.top }
            "Random" -> hits.shuffled()
            "Area" -> hits.sortedByDescending { it.box.area }
            else -> hits.sortedBy { it.box.left }
        }
        val index = p.optInt("index", 0)
        return ordered.getOrNull(if (index < 0) ordered.size + index else index)?.copy(roi = area, filtered = ordered.map { it.box })
    }
    private fun colors(p: JSONObject, image: WorkflowPixels, area: OcrRect): List<MaaHit> {
        fun bands(key: String): List<IntArray> {
            val a = p.getJSONArray(key)
            return (if (a.opt(0) is JSONArray) a.many() else listOf(a)).map { row -> (row as JSONArray).let { IntArray(it.length(), it::getInt) } }
        }
        val lower = bands("lower"); val upper = bands("upper")
        val method = p.optString("method")
        val gray = method == "6" || method == "GRAY"
        val hsv = method == "40" || method == "HSV"
        require(lower.size == upper.size && (lower + upper).all { it.size == (if (gray) 1 else 3) })
        val count = p.optInt("count", 1).coerceAtLeast(1)
        var n = 0; var left = area.right; var top = area.bottom; var right = 0; var bottom = 0
        val channels = IntArray(3)
        for (y in area.top until area.bottom) {
            if (y % 32 == 0) checkpoint()
            for (x in area.left until area.right) {
                val color = image.pixels[y*image.width+x]
                val r = color ushr 16 and 255; val g = color ushr 8 and 255; val b = color and 255
                if (gray) channels[0] = (299*r + 587*g + 114*b + 500)/1000
                else if (hsv) {
                    val max = maxOf(r,g,b); val diff = max - minOf(r,g,b)
                    channels[0] = if (diff == 0) 0 else (180 + when(max) {
                        r -> 30*(g-b)/diff
                        g -> 60+30*(b-r)/diff
                        else -> 120+30*(r-g)/diff
                    }) % 180
                    channels[1] = if (max == 0) 0 else diff*255/max; channels[2] = max
                } else { channels[0] = r; channels[1] = g; channels[2] = b }
                if (lower.indices.any { i -> lower[i].indices.all { c -> channels[c] in lower[i][c]..upper[i][c] } }) {
                    n++; left = minOf(left,x); top = minOf(top,y); right = maxOf(right,x+1); bottom = maxOf(bottom,y+1)
                }
            }
        }
        return if (n >= count) listOf(MaaHit(OcrRect(left,top,right,bottom))) else emptyList()
    }

    private companion object {
        val TRAD_FALLBACK = mapOf(
            '費' to '费', '務' to '务', '領' to '领', '喚' to '唤', '買' to '买', '購' to '购',
            '創' to '创', '隊' to '队', '發' to '发', '確' to '确', '認' to '认', '獎' to '奖',
            '勵' to '励', '點' to '点', '擊' to '击', '關' to '关', '閉' to '闭', '開' to '开',
            '啟' to '启', '請' to '请', '設' to '设', '選' to '选', '擇' to '择', '試' to '试',
            '煉' to '炼', '續' to '续', '賞' to '赏', '懸' to '悬', '組' to '组', '戰' to '战',
            '鬥' to '斗', '進' to '进', '還' to '还', '頁' to '页', '無' to '无', '與' to '与',
            '標' to '标', '題' to '题', '個' to '个', '們' to '们', '這' to '这', '時' to '时',
            '間' to '间', '後' to '后', '將' to '将', '應' to '应', '對' to '对', '實' to '实',
            '現' to '现', '動' to '动', '結' to '结', '數' to '数', '據' to '据', '機' to '机',
            '會' to '会', '網' to '网', '絡' to '络', '錯' to '错', '誤' to '误', '過' to '过',
        )
    }
}
