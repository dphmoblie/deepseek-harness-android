package io.deepseekharness.mobile.virtualscreen

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.view.View
import org.json.JSONArray
import org.json.JSONObject

/**
 * 副屏轻量可视化叠加层：实时绘制当前自动化 ROI 框、命中框与衰减点击涟漪。
 *
 * 刻意不拦截触摸、不参与无障碍树遍历；坐标全部为 0..1 归一化比例，跨分辨率零偏移。
 */
internal class VirtualScreenOverlayCanvas(context: Context) : View(context) {
    private data class Ripple(val normX: Float, val normY: Float, val createdAtMs: Long)

    private val density = resources.displayMetrics.density
    private var roiRect: RectF? = null
    private var hitRect: RectF? = null
    private val ripples = mutableListOf<Ripple>()

    private val roiPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
        color = 0xCC3B82F6.toInt()
        pathEffect = DashPathEffect(floatArrayOf(6f * density, 4f * density), 0f)
    }
    private val hitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        color = 0xEE22C55E.toInt()
    }
    private val hitFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = 0x2622C55E
    }
    private val rippleStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        color = 0xFF81C784.toInt()
    }

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun updateFromTelemetry(telemetry: JSONObject?) {
        if (telemetry == null) {
            roiRect = null
            hitRect = null
            invalidate()
            return
        }
        roiRect = parseNormalizedRect(telemetry.optJSONArray("roi"))
        hitRect = parseNormalizedRect(telemetry.optJSONArray("box"))
        telemetry.optJSONArray("click")?.takeIf { it.length() >= 2 }?.let { click ->
            val nx = click.optDouble(0).toFloat()
            val ny = click.optDouble(1).toFloat()
            if (nx.isFinite() && ny.isFinite() && nx in 0f..1f && ny in 0f..1f) {
                ripples.add(Ripple(nx, ny, SystemClock.elapsedRealtime()))
                if (ripples.size > 6) ripples.removeAt(0)
            }
        }
        invalidate()
    }

    fun clear() {
        roiRect = null
        hitRect = null
        ripples.clear()
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 1f || h <= 1f) return
        roiRect?.let { r ->
            canvas.drawRect(r.left * w, r.top * h, r.right * w, r.bottom * h, roiPaint)
        }
        hitRect?.let { r ->
            val left = r.left * w
            val top = r.top * h
            val right = r.right * w
            val bottom = r.bottom * h
            canvas.drawRect(left, top, right, bottom, hitFillPaint)
            canvas.drawRect(left, top, right, bottom, hitPaint)
        }
        if (ripples.isNotEmpty()) {
            val now = SystemClock.elapsedRealtime()
            val iter = ripples.iterator()
            while (iter.hasNext()) {
                val item = iter.next()
                val progress = ((now - item.createdAtMs) / RIPPLE_TTL_MS.toFloat()).coerceIn(0f, 1f)
                if (progress >= 1f) {
                    iter.remove()
                    continue
                }
                val alpha = ((1f - progress) * 230).toInt().coerceIn(0, 255)
                rippleStroke.alpha = alpha
                val radius = (8f + 22f * progress) * density
                canvas.drawCircle(item.normX * w, item.normY * h, radius, rippleStroke)
            }
            if (ripples.isNotEmpty()) postInvalidateOnAnimation()
        }
    }

    private fun parseNormalizedRect(arr: JSONArray?): RectF? {
        if (arr == null || arr.length() != 4) return null
        val l = arr.optDouble(0).toFloat()
        val t = arr.optDouble(1).toFloat()
        val r = arr.optDouble(2).toFloat()
        val b = arr.optDouble(3).toFloat()
        if (!l.isFinite() || !t.isFinite() || !r.isFinite() || !b.isFinite() || r <= l || b <= t) return null
        return RectF(l.coerceIn(0f, 1f), t.coerceIn(0f, 1f), r.coerceIn(0f, 1f), b.coerceIn(0f, 1f))
    }

    private companion object {
        const val RIPPLE_TTL_MS = 650L
    }
}
