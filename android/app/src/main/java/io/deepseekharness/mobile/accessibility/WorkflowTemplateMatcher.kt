package io.deepseekharness.mobile.accessibility

import java.util.PriorityQueue
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

data class WorkflowPixels(val width: Int, val height: Int, val pixels: IntArray) {
    init {
        require(width > 0 && height > 0 && width.toLong() * height == pixels.size.toLong())
    }
}

data class WorkflowTemplateMatch(val x: Int, val y: Int, val score: Double)

/** 不依赖系统图形库的像素核心。粗搜降采样模板而非跳过屏幕位置，保留单像素偏移。 */
object WorkflowTemplateMatcher {
    private data class Candidate(val origin: Int, val error: Long)
    private fun green(color: Int) = (color ushr 16 and 255) <= 30 && (color ushr 8 and 255) >= 225 && (color and 255) <= 30
    private fun distance(a: Int, b: Int) = abs((a ushr 16 and 255) - (b ushr 16 and 255)) +
        abs((a ushr 8 and 255) - (b ushr 8 and 255)) + abs((a and 255) - (b and 255))

    fun find(frame: WorkflowPixels, template: WorkflowPixels, roi: List<Double>? = null, threshold: Double = 0.82,
             greenMask: Boolean = false, checkpoint: () -> Unit = {}): WorkflowTemplateMatch? {
        val w = frame.width
        val h = frame.height
        val tw = template.width
        val th = template.height
        if (threshold !in 0.5..0.99 || tw > w || th > h) return null
        val area = roi ?: listOf(0.0, 0.0, 1.0, 1.0)
        if (area.size != 4 || area.any { it !in 0.0..1.0 } || area[0] >= area[2] || area[1] >= area[3]) return null
        val left = floor(area[0] * w).toInt()
        val top = floor(area[1] * h).toInt()
        val right = ceil(area[2] * w).toInt() - tw
        val bottom = ceil(area[3] * h).toInt() - th
        if (right < left || bottom < top) return null
        val pixels = template.pixels
        val visible = if (greenMask) pixels.count { !green(it) } else pixels.size
        if (visible == 0) return null
        val count = minOf(32, visible)
        val offsets = IntArray(count)
        val colors = IntArray(count)
        var n = 0
        var seen = 0
        for (i in pixels.indices) {
            if (greenMask && green(pixels[i])) continue
            if (seen++ == (n.toLong() * visible / count).toInt()) {
                offsets[n] = i / tw * w + i % tw
                colors[n++] = pixels[i]
                if (n == count) break
            }
        }
        val best = PriorityQueue<Candidate>(compareByDescending { it.error })
        val screen = frame.pixels
        for (y in top..bottom) {
            if (y % 16 == 0) checkpoint()
            for (origin in y * w + left..y * w + right) {
                val cutoff = if (best.size < 24) Long.MAX_VALUE else best.peek()!!.error
                var sum = 0L
                for (k in 0 until count) {
                    sum += distance(colors[k], screen[origin + offsets[k]])
                    if (sum >= cutoff) break
                }
                if (sum < cutoff) {
                    if (best.size == 24) best.poll()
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
                if (error == 0L) return result
                limit = error - 1.0
            }
        }
        return result
    }

    fun stable(a: WorkflowPixels, b: WorkflowPixels): Boolean {
        if (a.width != b.width || a.height != b.height) return false
        var changed = 0
        var sampled = 0
        for (i in a.pixels.indices step maxOf(1, a.pixels.size / 4096)) {
            if (distance(a.pixels[i], b.pixels[i]) > 48) changed++
            sampled++
        }
        return changed * 100 < sampled * 2
    }
}
