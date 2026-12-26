package io.deepseekharness.mobile.virtualscreen

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Rect
import android.os.Build
import android.util.Rational

/** 纯 JVM 可测的宽高比数据（避免 `android.util.Rational` 在 mockable jar 中抛 stub 异常）。 */
data class PipAspectRatio(val numerator: Int, val denominator: Int)

/**
 * 系统画中画控制器：
 * - 严格把宽高比夹取到 Android 系统允许的 [1/2.39, 2.39] 区间；
 * - API 31+ 开启 `setAutoEnterEnabled` 与 `setSeamlessResizeEnabled`；
 * - API 26–30 通过 `onUserLeaveHint` 或显式点击进入 PiP。
 */
object VirtualScreenPipController {
    private const val MAX_RATIO_NUM = 239
    private const val MAX_RATIO_DEN = 100
    internal const val MAX_RATIO = MAX_RATIO_NUM.toFloat() / MAX_RATIO_DEN
    internal const val MIN_RATIO = 1f / MAX_RATIO

    fun isSupported(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    fun clampAspectRatio(width: Int, height: Int): PipAspectRatio {
        if (width <= 0 || height <= 0) return PipAspectRatio(16, 9)
        val ratio = width.toFloat() / height.toFloat()
        return when {
            ratio > MAX_RATIO -> PipAspectRatio(MAX_RATIO_NUM, MAX_RATIO_DEN)
            ratio < MIN_RATIO -> PipAspectRatio(MAX_RATIO_DEN, MAX_RATIO_NUM)
            else -> PipAspectRatio(width, height)
        }
    }

    fun updateParams(activity: Activity, autoEnter: Boolean, width: Int, height: Int, sourceRect: Rect? = null) {
        if (!isSupported(activity)) return
        runCatching { activity.setPictureInPictureParams(buildParams(width, height, autoEnter, sourceRect)) }
    }

    fun enterNow(activity: Activity, width: Int, height: Int, sourceRect: Rect? = null): Boolean {
        if (!isSupported(activity) || activity.isInPictureInPictureMode) return false
        return runCatching {
            activity.enterPictureInPictureMode(buildParams(width, height, autoEnter = false, sourceRect))
        }.getOrDefault(false)
    }

    fun enterOnUserLeaveHint(activity: Activity, shouldEnter: Boolean, width: Int, height: Int, sourceRect: Rect? = null): Boolean {
        if (!shouldEnter || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return false
        return enterNow(activity, width, height, sourceRect)
    }

    private fun buildParams(width: Int, height: Int, autoEnter: Boolean, sourceRect: Rect?): PictureInPictureParams {
        val ratio = clampAspectRatio(width, height)
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(ratio.numerator, ratio.denominator))
        sourceRect?.let { builder.setSourceRectHint(it) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(autoEnter)
            builder.setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }
}
