package io.deepseekharness.mobile.accessibility

import java.util.PriorityQueue
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.sqrt

data class WorkflowPixels(val width: Int, val height: Int, val pixels: IntArray) {
    init {
        require(width > 0 && height > 0 && width.toLong() * height == pixels.size.toLong())
    }
}

data class WorkflowTemplateMatch(val x: Int, val y: Int, val score: Double)

/** 不依赖系统图形库的像素核心。粗搜降采样模板而非跳过屏幕位置，保留单像素偏移。 */
object WorkflowTemplateMatcher {
    /** 单任务限额缓存，原图不复制，不跨包复用同名图块。 */
    class ScaledCache(private val limit: Int = 2_000_000) {
        private val images = LinkedHashMap<String, WorkflowPixels>(16, 0.75f, true)
        private var used = 0
        fun get(name: String, scale: Double, load: () -> WorkflowPixels?): WorkflowPixels? {
            require(scale.isFinite() && scale > 0.0)
            val key = "$scale:$name"
            images[key]?.let { return it }
            val src = load() ?: return null
            val w = Math.round(src.width * scale).toInt().coerceAtLeast(1)
            val h = Math.round(src.height * scale).toInt().coerceAtLeast(1)
            if (w.toLong() * h > 2_073_600) return null
            val image = if (w == src.width && h == src.height) src else WorkflowPixels(w, h, IntArray(w * h) { i ->
                src.pixels[(i / w * src.height / h) * src.width + (i % w * src.width / w)]
            })
            images[key] = image
            used += image.pixels.size
            while (used > limit) used -= images.remove(images.keys.first())!!.pixels.size
            return image
        }
    }

    private data class Candidate(val origin: Int, val error: Long)
    private fun green(color: Int) = (color ushr 16 and 255) <= 30 && (color ushr 8 and 255) >= 225 && (color and 255) <= 30
    private fun distance(a: Int, b: Int) = abs((a ushr 16 and 255) - (b ushr 16 and 255)) +
        abs((a ushr 8 and 255) - (b ushr 8 and 255)) + abs((a and 255) - (b and 255))

    fun find(frame: WorkflowPixels, template: WorkflowPixels, roi: List<Double>? = null, threshold: Double = 0.7,
             greenMask: Boolean = false, matches: MutableList<WorkflowTemplateMatch>? = null, checkpoint: () -> Unit = {}): WorkflowTemplateMatch? {
        val w = frame.width
        val h = frame.height
        val tw = template.width
        val th = template.height
        if (threshold !in 0.0..1.0 || tw > w || th > h) return null
        val area = roi ?: listOf(0.0, 0.0, 1.0, 1.0)
        if (area.size != 4 || area.any { it !in 0.0..1.0 } || area[0] >= area[2] || area[1] >= area[3]) return null
        val left = floor(area[0] * w).toInt()
        val top = floor(area[1] * h).toInt()
        val right = ceil(area[2] * w).toInt() - tw
        val bottom = ceil(area[3] * h).toInt() - th
        if (right < left || bottom < top) return null
        val pixels = template.pixels
        var visible = 0
        var sumR = 0L; var sumG = 0L; var sumB = 0L
        for (i in pixels.indices) {
            val c = pixels[i]
            if (greenMask && green(c)) continue
            visible++
            sumR += c ushr 16 and 255
            sumG += c ushr 8 and 255
            sumB += c and 255
        }
        if (visible == 0) return null
        val meanR = sumR.toDouble() / visible
        val meanG = sumG.toDouble() / visible
        val meanB = sumB.toDouble() / visible
        var varT = 0.0
        for (i in pixels.indices) {
            val c = pixels[i]
            if (greenMask && green(c)) continue
            val dr = (c ushr 16 and 255) - meanR
            val dg = (c ushr 8 and 255) - meanG
            val db = (c and 255) - meanB
            varT += dr * dr + dg * dg + db * db
        }
        val normT = sqrt(varT)
        // 近纯色剪影模板（如绿底纯白齿轮「设置1.png」）方差极小，NCC 无法区分形状与背景，回退 L1 相似度。
        val useNcc = varT >= 100.0 * visible * 3.0
        val count = minOf(64, visible)
        val offsets = IntArray(count)
        val colors = IntArray(count)
        val sDtR = DoubleArray(count)
        val sDtG = DoubleArray(count)
        val sDtB = DoubleArray(count)
        var sSumR = 0.0; var sSumG = 0.0; var sSumB = 0.0
        var n = 0
        var seen = 0
        for (i in pixels.indices) {
            val c = pixels[i]
            if (greenMask && green(c)) continue
            if (seen++ == (n.toLong() * visible / count).toInt()) {
                offsets[n] = i / tw * w + i % tw
                colors[n] = c
                val r = (c ushr 16 and 255).toDouble()
                val g = (c ushr 8 and 255).toDouble()
                val b = (c and 255).toDouble()
                sDtR[n] = r; sDtG[n] = g; sDtB[n] = b
                sSumR += r; sSumG += g; sSumB += b
                n++
                if (n == count) break
            }
        }
        val sMeanR = sSumR / n; val sMeanG = sSumG / n; val sMeanB = sSumB / n
        var sVarT = 0.0
        for (k in 0 until n) {
            sDtR[k] -= sMeanR; sDtG[k] -= sMeanG; sDtB[k] -= sMeanB
            sVarT += sDtR[k] * sDtR[k] + sDtG[k] * sDtG[k] + sDtB[k] * sDtB[k]
        }
        val sNormT = sqrt(sVarT)
        val screen = frame.pixels
        val candidateCap = 48
        if (useNcc && sNormT > 1e-6) {
            data class Scored(val origin: Int, val score: Double)
            val best = PriorityQueue<Scored>(compareBy { it.score })
            for (y in top..bottom) {
                if (y % 16 == 0) checkpoint()
                for (origin in y * w + left..y * w + right) {
                    var num = 0.0
                    var iR = 0L; var iG = 0L; var iB = 0L
                    var iRR = 0L; var iGG = 0L; var iBB = 0L
                    for (k in 0 until n) {
                        val sc = screen[origin + offsets[k]]
                        val r = sc ushr 16 and 255; val g = sc ushr 8 and 255; val b = sc and 255
                        num += r * sDtR[k] + g * sDtG[k] + b * sDtB[k]
                        iR += r; iG += g; iB += b
                        iRR += r * r; iGG += g * g; iBB += b * b
                    }
                    val varI = (iRR - iR.toDouble() * iR / n) + (iGG - iG.toDouble() * iG / n) + (iBB - iB.toDouble() * iB / n)
                    val score = if (varI <= 1e-6) 0.0 else num / (sqrt(varI) * sNormT)
                    val cutoff = if (best.size < candidateCap) -2.0 else best.peek()!!.score
                    if (score > cutoff) {
                        if (best.size == candidateCap) best.poll()
                        best.add(Scored(origin, score))
                    }
                }
            }
            var result: WorkflowTemplateMatch? = null
            var bestScore = threshold
            for ((origin) in best.sortedByDescending { it.score }) {
                var num = 0.0
                var iR = 0L; var iG = 0L; var iB = 0L
                var iRR = 0L; var iGG = 0L; var iBB = 0L
                for (y in 0 until th) {
                    if (y % 64 == 0) checkpoint()
                    val tRow = y * tw
                    val sRow = origin + y * w
                    for (x in 0 until tw) {
                        val c = pixels[tRow + x]
                        if (greenMask && green(c)) continue
                        val sc = screen[sRow + x]
                        val r = sc ushr 16 and 255; val g = sc ushr 8 and 255; val b = sc and 255
                        num += r * ((c ushr 16 and 255) - meanR) +
                            g * ((c ushr 8 and 255) - meanG) +
                            b * ((c and 255) - meanB)
                        iR += r; iG += g; iB += b
                        iRR += r * r; iGG += g * g; iBB += b * b
                    }
                }
                val varI = (iRR - iR.toDouble() * iR / visible) +
                    (iGG - iG.toDouble() * iG / visible) +
                    (iBB - iB.toDouble() * iB / visible)
                val score = if (varI <= 1e-6) 0.0 else (num / (sqrt(varI) * normT)).coerceIn(-1.0, 1.0)
                if (score >= bestScore) {
                    val hit = WorkflowTemplateMatch(origin % w + tw / 2, origin / w + th / 2, score)
                    if (matches != null) { matches.add(hit); continue }
                    result = hit
                    if (score >= 0.999) return result
                    bestScore = score + 1e-9
                }
            }
            return result
        }
        val best = PriorityQueue<Candidate>(compareByDescending { it.error })
        for (y in top..bottom) {
            if (y % 16 == 0) checkpoint()
            for (origin in y * w + left..y * w + right) {
                val cutoff = if (best.size < candidateCap) Long.MAX_VALUE else best.peek()!!.error
                var sum = 0L
                for (k in 0 until n) {
                    sum += distance(colors[k], screen[origin + offsets[k]])
                    if (sum >= cutoff) break
                }
                if (sum < cutoff) {
                    if (best.size == candidateCap) best.poll()
                    best.add(Candidate(origin, sum))
                }
            }
        }
        // 原分辨率复核；分母只统计非遮罩像素。大图分行检查取消信号。
        var result: WorkflowTemplateMatch? = null
        val scale = visible * 765.0
        var limit = (1 - threshold) * scale
        for ((origin) in best.sortedBy { it.error }) {
            var error = 0L
            rows@ for (y in 0 until th) {
                if (y % 64 == 0) checkpoint()
                for (x in 0 until tw) {
                    val color = pixels[y * tw + x]
                    if (greenMask && green(color)) continue
                    error += distance(color, screen[origin + y * w + x])
                    if (error > limit) break@rows
                }
            }
            if (error <= limit) {
                result = WorkflowTemplateMatch(origin % w + tw / 2, origin / w + th / 2, 1 - error / scale)
                if (matches != null) { matches.add(result); continue }
                if (error == 0L) return result
                limit = error - 1.0
            }
        }
        return result
    }

    fun stable(a: WorkflowPixels, b: WorkflowPixels, threshold: Double = 0.95): Boolean {
        if (a.width != b.width || a.height != b.height) return false
        val required = threshold.takeIf { it.isFinite() }?.coerceIn(0.0, 1.0) ?: 0.95
        var changed = 0
        var sampled = 0
        for (i in a.pixels.indices step maxOf(1, a.pixels.size / 4096)) {
            if (distance(a.pixels[i], b.pixels[i]) > 48) changed++
            sampled++
        }
        return sampled > 0 && (sampled - changed).toDouble() / sampled >= required
    }
}
