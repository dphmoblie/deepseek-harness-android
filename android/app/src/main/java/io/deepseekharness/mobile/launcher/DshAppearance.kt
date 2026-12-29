package io.deepseekharness.mobile.launcher

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import io.deepseekharness.mobile.HarnessThemeBridge
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/** 预置强调色板：与原版四套语义色（海洋蓝 / 薄荷绿 / 琥珀橙 / 玫瑰红）逐字对应。 */
internal enum class AccentPreset(
    val wire: String,
    val label: String,
    val lightHex: String,
    val lightSoftHex: String,
    val lightLineHex: String,
    val darkHex: String,
    val darkSoftHex: String,
    val darkLineHex: String,
) {
    OCEAN("ocean", "海洋蓝", "#2F5FD0", "#E9EFFF", "#C4D5FB", "#7AA3FF", "#1A2845", "#314B7D"),
    MINT("mint", "薄荷绿", "#087F73", "#E3F5F2", "#B7DED8", "#58D7C5", "#123732", "#28685E"),
    AMBER("amber", "琥珀橙", "#B45C0A", "#FFF0DF", "#EFC79C", "#FFB36D", "#3C2918", "#79552F"),
    ROSE("rose", "玫瑰红", "#B33A61", "#FBE8EE", "#EDBFD0", "#FF9FBE", "#3B202B", "#754257");

    companion object {
        fun fromWire(value: String?): AccentPreset = entries.firstOrNull { it.wire == value } ?: OCEAN
    }
}

internal enum class AccentSource(val wire: String, val label: String) {
    PRESET("default", "预置色板"),
    CUSTOM("custom", "自定义颜色"),
    ADAPTIVE("adaptive", "自适应背景色");

    companion object {
        fun fromWire(value: String?): AccentSource = entries.firstOrNull { it.wire == value } ?: PRESET
    }
}

internal enum class VisualEffectsMode(val wire: String, val label: String) {
    RICH("rich", "丰富动效"),
    MINIMAL("minimal", "极简省电");

    companion object {
        fun fromWire(value: String?): VisualEffectsMode = entries.firstOrNull { it.wire == value } ?: RICH
    }
}

internal enum class CardBorderEffect(val wire: String, val label: String) {
    FROST("frost", "静谧微霜"),
    BREATHE("breathe", "柔光呼吸"),
    SILK("silk", "渐隐流光");

    companion object {
        fun fromWire(value: String?): CardBorderEffect = entries.firstOrNull { it.wire == value } ?: BREATHE
    }
}

internal enum class CardBorderSpeed(val wire: String, val label: String, val breatheMs: Int, val silkMs: Int) {
    CALM("calm", "柔和慢速", 4200, 7800),
    NORMAL("normal", "标准节奏", 2800, 5400),
    LIVELY("lively", "轻快灵动", 1900, 3600);

    companion object {
        fun fromWire(value: String?): CardBorderSpeed = entries.firstOrNull { it.wire == value } ?: NORMAL
    }
}

internal enum class CardBorderScope(val wire: String, val label: String) {
    FOCUS("focus", "仅焦点卡片"),
    ALL("all", "所有卡片");

    companion object {
        fun fromWire(value: String?): CardBorderScope = entries.firstOrNull { it.wire == value } ?: FOCUS
    }
}

internal enum class GlassStyle(val wire: String, val label: String) {
    NONE("none", "关闭"),
    FROST("frost", "磨砂玻璃"),
    LIQUID("liquid", "液态玻璃");

    companion object {
        fun fromWire(value: String?): GlassStyle = entries.firstOrNull { it.wire == value } ?: LIQUID
    }
}

internal data class LauncherAppearance(
    val accentPreset: AccentPreset = AccentPreset.OCEAN,
    val accentSource: AccentSource = AccentSource.PRESET,
    val customAccentHex: String? = null,
    val adaptiveAccentHex: String? = null,
    val customTextHex: String? = null,
    val cardOpacity: Int = 68,
    val controlOpacity: Int = 86,
    val cardBlurDp: Int = 14,
    val glassStyle: GlassStyle = GlassStyle.LIQUID,
    val liquidRefraction: Int = 72,
    val cardColorHex: String? = null,
    val borderEffect: CardBorderEffect = CardBorderEffect.BREATHE,
    val borderColorHex: String? = null,
    val borderGlowIntensity: Int = 75,
    val borderSpeed: CardBorderSpeed = CardBorderSpeed.NORMAL,
    val borderWidthDp: Float = 1.5f,
    val borderSparkles: Boolean = true,
    val borderScope: CardBorderScope = CardBorderScope.FOCUS,
    val visualEffects: VisualEffectsMode = VisualEffectsMode.RICH,
    val backgroundUri: String? = null,
    val backgroundMime: String? = null,
) {
    val richEffects: Boolean get() = visualEffects == VisualEffectsMode.RICH
    val hasBackground: Boolean get() = !backgroundUri.isNullOrBlank() && !backgroundMime.isNullOrBlank()
    val isVideoBackground: Boolean get() = backgroundMime?.startsWith("video/") == true
    val effectiveBlurDp: Int get() = if (glassStyle == GlassStyle.NONE) 0 else cardBlurDp
    val isLiquidGlass: Boolean get() = glassStyle == GlassStyle.LIQUID && richEffects
    val isGlassActive: Boolean get() = glassStyle != GlassStyle.NONE && (cardBlurDp > 0 || cardOpacity < 100)

    /** 解析当前生效的强调色（仅预置/自定义/自适应三选一；非法值自动回落预置色）。 */
    fun effectiveAccentHex(dark: Boolean): String = when (accentSource) {
        AccentSource.CUSTOM -> DshColorMath.normalizeHex(customAccentHex)
        AccentSource.ADAPTIVE -> DshColorMath.normalizeHex(adaptiveAccentHex)
        AccentSource.PRESET -> null
    } ?: if (dark) accentPreset.darkHex else accentPreset.lightHex

    fun accentLabel(): String = when (accentSource) {
        AccentSource.CUSTOM -> if (DshColorMath.normalizeHex(customAccentHex) != null) "自定义颜色" else accentPreset.label
        AccentSource.ADAPTIVE -> if (DshColorMath.normalizeHex(adaptiveAccentHex) != null) "自适应背景色" else accentPreset.label
        AccentSource.PRESET -> accentPreset.label
    }

    fun sanitized(): LauncherAppearance = copy(
        customAccentHex = DshColorMath.normalizeHex(customAccentHex),
        adaptiveAccentHex = DshColorMath.normalizeHex(adaptiveAccentHex),
        customTextHex = DshColorMath.normalizeHex(customTextHex),
        cardOpacity = cardOpacity.coerceIn(30, 100),
        controlOpacity = controlOpacity.coerceIn(40, 100),
        cardBlurDp = cardBlurDp.coerceIn(0, 24),
        liquidRefraction = liquidRefraction.coerceIn(0, 100),
        cardColorHex = DshColorMath.normalizeHex(cardColorHex),
        borderColorHex = DshColorMath.normalizeHex(borderColorHex),
        borderGlowIntensity = borderGlowIntensity.coerceIn(20, 100),
        borderWidthDp = when {
            borderWidthDp <= 1.25f -> 1f
            borderWidthDp <= 1.75f -> 1.5f
            else -> 2f
        },
    )
}

/** 颜色计算纯函数：与 src/theme.ts、src/adaptiveAccent.ts 与 HarnessThemeBridge 保持同一 WCAG 口径。 */
internal object DshColorMath {
    private val HEX = Regex("^#[0-9A-Fa-f]{6}$")

    fun normalizeHex(value: String?): String? =
        value?.trim()?.takeIf { HEX.matches(it) }?.uppercase()

    fun parseRgb(hex: String): Int {
        val clean = normalizeHex(hex) ?: throw IllegalArgumentException("颜色须为 #RRGGBB")
        return clean.substring(1).toInt(16)
    }

    fun parseArgb(hex: String, alpha: Float = 1f): Int {
        val rgb = parseRgb(hex)
        val a = (alpha.coerceIn(0f, 1f) * 255f).roundToInt() and 0xFF
        return (a shl 24) or (rgb and 0xFFFFFF)
    }

    fun rgbToHex(r: Int, g: Int, b: Int): String =
        "#%02X%02X%02X".format(r.coerceIn(0, 255), g.coerceIn(0, 255), b.coerceIn(0, 255))

    /** WCAG 2.x 相对亮度（0..1）；阈值 0.179 与 AGENTS.md #16 及 src/theme.ts 完全一致。 */
    fun relativeLuminance(rgb: Int): Double {
        fun linear(channel: Int): Double {
            val s = (channel and 0xFF) / 255.0
            return if (s <= 0.04045) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * linear(rgb ushr 16) + 0.7152 * linear(rgb ushr 8) + 0.0722 * linear(rgb)
    }

    fun isLightSurface(rgb: Int): Boolean = relativeLuminance(rgb) > 0.179

    fun pickOnColorArgb(rgb: Int): Int = if (isLightSurface(rgb)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()

    fun mixArgb(first: Int, second: Int, ratio: Float): Int {
        val t = ratio.coerceIn(0f, 1f)
        fun mix(shift: Int): Int {
            val a = (first ushr shift) and 0xFF
            val b = (second ushr shift) and 0xFF
            return (a + (b - a) * t).roundToInt().coerceIn(0, 255)
        }
        return (mix(24) shl 24) or (mix(16) shl 16) or (mix(8) shl 8) or mix(0)
    }

    fun rgbToHsl(rgb: Int): FloatArray {
        val r = ((rgb ushr 16) and 0xFF) / 255f
        val g = ((rgb ushr 8) and 0xFF) / 255f
        val b = (rgb and 0xFF) / 255f
        val hi = max(r, max(g, b))
        val lo = min(r, min(g, b))
        val l = (hi + lo) / 2f
        if (hi == lo) return floatArrayOf(0f, 0f, l)
        val d = hi - lo
        val s = if (l > 0.5f) d / (2f - hi - lo) else d / (hi + lo)
        val h = when (hi) {
            r -> ((g - b) / d + if (g < b) 6f else 0f) / 6f
            g -> ((b - r) / d + 2f) / 6f
            else -> ((r - g) / d + 4f) / 6f
        }
        return floatArrayOf(h, s, l)
    }

    fun hslToHex(h: Float, s: Float, l: Float): String {
        val wrap = ((h % 1f) + 1f) % 1f
        if (s <= 0f) {
            val v = (l * 255f).roundToInt()
            return rgbToHex(v, v, v)
        }
        val q = if (l < 0.5f) l * (1f + s) else l + s - l * s
        val p = 2f * l - q
        fun channel(offset: Float): Int {
            var t = wrap + offset
            if (t < 0f) t += 1f
            if (t > 1f) t -= 1f
            val v = when {
                t < 1f / 6f -> p + (q - p) * 6f * t
                t < 0.5f -> q
                t < 2f / 3f -> p + (q - p) * (2f / 3f - t) * 6f
                else -> p
            }
            return (v * 255f).roundToInt()
        }
        return rgbToHex(channel(1f / 3f), channel(0f), channel(-1f / 3f))
    }

    /** 将提取或指定的主色收进可读区间，与 adaptiveAccent.ts 的 ACCENT_LIGHTNESS/SATURATION_RANGE 一致。 */
    fun clampAccentHex(hex: String): String {
        val hsl = rgbToHsl(parseRgb(hex))
        return hslToHex(hsl[0], hsl[1].coerceIn(0.42f, 0.88f), hsl[2].coerceIn(0.34f, 0.62f))
    }

    /** 与 adaptiveAccent.ts 同口径：32 级色桶统计，跳过透明、近黑近白与灰阶像素。 */
    fun deriveAccentFromArgbPixels(pixels: IntArray, step: Int = 4): String? {
        class Bucket(var count: Int = 0, var r: Long = 0, var g: Long = 0, var b: Long = 0)
        val buckets = HashMap<Int, Bucket>()
        val stride = step.coerceAtLeast(1)
        var i = 0
        while (i < pixels.size) {
            val px = pixels[i]
            i += stride
            val a = (px ushr 24) and 0xFF
            if (a < 128) continue
            val r = (px ushr 16) and 0xFF
            val g = (px ushr 8) and 0xFF
            val b = px and 0xFF
            val hsl = rgbToHsl(px)
            if (hsl[2] < 0.08f || hsl[2] > 0.94f || hsl[1] < 0.12f) continue
            val key = ((r shr 4) shl 8) or ((g shr 4) shl 4) or (b shr 4)
            val bucket = buckets.getOrPut(key) { Bucket() }
            bucket.count++
            bucket.r += r
            bucket.g += g
            bucket.b += b
        }
        var bestScore = -1.0
        var bestHex: String? = null
        for (bucket in buckets.values) {
            val hex = rgbToHex((bucket.r / bucket.count).toInt(), (bucket.g / bucket.count).toInt(), (bucket.b / bucket.count).toInt())
            val hsl = rgbToHsl(parseRgb(hex))
            val score = bucket.count * (0.4 + hsl[1] * 1.4)
            if (score > bestScore) {
                bestScore = score
                bestHex = hex
            }
        }
        return bestHex?.let(::clampAccentHex)
    }
}

/** 原生启动器外观持久化：独立于浏览器 localStorage，使用私有 SharedPreferences。 */
internal object LauncherAppearanceStore {
    private const val PREFS = "native_launcher_appearance"

    fun read(context: Context): LauncherAppearance {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val uri = prefs.getString("bg_uri", null)?.takeIf { HarnessThemeBridge.acceptsBackgroundUri(it) }
        val mime = prefs.getString("bg_mime", null)?.takeIf { HarnessThemeBridge.kindOf(it) != null }
        return LauncherAppearance(
            accentPreset = AccentPreset.fromWire(prefs.getString("accent_preset", null)),
            accentSource = AccentSource.fromWire(prefs.getString("accent_source", null)),
            customAccentHex = prefs.getString("custom_accent", null),
            adaptiveAccentHex = prefs.getString("adaptive_accent", null),
            customTextHex = prefs.getString("custom_text", null),
            cardOpacity = prefs.getInt("card_opacity", 68),
            controlOpacity = prefs.getInt("control_opacity", 86),
            cardBlurDp = prefs.getInt("card_blur", 14),
            glassStyle = GlassStyle.fromWire(prefs.getString("glass_style", null)),
            liquidRefraction = prefs.getInt("liquid_refraction", 72),
            cardColorHex = prefs.getString("card_color", null),
            borderEffect = CardBorderEffect.fromWire(prefs.getString("border_effect", null)),
            borderColorHex = prefs.getString("border_color", null),
            borderGlowIntensity = prefs.getInt("border_glow", 75),
            borderSpeed = CardBorderSpeed.fromWire(prefs.getString("border_speed", null)),
            borderWidthDp = prefs.getFloat("border_width", 1.5f),
            borderSparkles = prefs.getBoolean("border_sparkles", true),
            borderScope = CardBorderScope.fromWire(prefs.getString("border_scope", null)),
            visualEffects = VisualEffectsMode.fromWire(prefs.getString("visual_effects", null)),
            backgroundUri = if (uri != null && mime != null) uri else null,
            backgroundMime = if (uri != null && mime != null) mime else null,
        ).sanitized()
    }

    fun save(context: Context, value: LauncherAppearance): LauncherAppearance {
        val clean = value.sanitized()
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("accent_preset", clean.accentPreset.wire)
            .putString("accent_source", clean.accentSource.wire)
            .putString("custom_accent", clean.customAccentHex)
            .putString("adaptive_accent", clean.adaptiveAccentHex)
            .putString("custom_text", clean.customTextHex)
            .putInt("card_opacity", clean.cardOpacity)
            .putInt("control_opacity", clean.controlOpacity)
            .putInt("card_blur", clean.cardBlurDp)
            .putString("glass_style", clean.glassStyle.wire)
            .putInt("liquid_refraction", clean.liquidRefraction)
            .putString("card_color", clean.cardColorHex)
            .putString("border_effect", clean.borderEffect.wire)
            .putString("border_color", clean.borderColorHex)
            .putInt("border_glow", clean.borderGlowIntensity)
            .putString("border_speed", clean.borderSpeed.wire)
            .putFloat("border_width", clean.borderWidthDp)
            .putBoolean("border_sparkles", clean.borderSparkles)
            .putString("border_scope", clean.borderScope.wire)
            .putString("visual_effects", clean.visualEffects.wire)
            .putString("bg_uri", clean.backgroundUri)
            .putString("bg_mime", clean.backgroundMime)
            .apply()
        return clean
    }

    fun saveBackground(context: Context, uri: Uri): LauncherAppearance? {
        if (uri.scheme != "content" || !HarnessThemeBridge.acceptsBackgroundUri(uri.toString())) return null
        val resolver = context.applicationContext.contentResolver
        val mime = resolver.getType(uri) ?: return null
        if (HarnessThemeBridge.kindOf(mime) == null) return null
        runCatching { resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val current = read(context)
        return save(context, current.copy(backgroundUri = uri.toString(), backgroundMime = mime))
    }

    fun clearBackground(context: Context): LauncherAppearance {
        val current = read(context)
        current.backgroundUri?.let { raw ->
            runCatching {
                context.applicationContext.contentResolver.releasePersistableUriPermission(
                    Uri.parse(raw), Intent.FLAG_GRANT_READ_URI_PERMISSION,
                )
            }
        }
        val nextSource = if (current.accentSource == AccentSource.ADAPTIVE) AccentSource.PRESET else current.accentSource
        return save(context, current.copy(backgroundUri = null, backgroundMime = null, accentSource = nextSource))
    }

    fun reset(context: Context): LauncherAppearance {
        val cleared = clearBackground(context)
        return save(context, LauncherAppearance().copy(backgroundUri = cleared.backgroundUri, backgroundMime = cleared.backgroundMime))
    }

    /** 解码缩放后的背景位图（仅图片或视频首帧），用于背景显示与自适应取色。 */
    fun decodeSampledBitmap(context: Context, uriString: String, maxEdge: Int): Bitmap? = runCatching {
        val uri = Uri.parse(uriString)
        val resolver = context.applicationContext.contentResolver
        val mime = resolver.getType(uri).orEmpty()
        if (mime.startsWith("video/")) {
            val retriever = android.media.MediaMetadataRetriever()
            try {
                retriever.setDataSource(context.applicationContext, uri)
                val frame = retriever.getFrameAtTime(0L) ?: return@runCatching null
                val scale = min(1f, maxEdge.toFloat() / max(frame.width, frame.height).coerceAtLeast(1))
                if (scale < 1f) {
                    Bitmap.createScaledBitmap(frame, (frame.width * scale).roundToInt().coerceAtLeast(1),
                        (frame.height * scale).roundToInt().coerceAtLeast(1), true).also {
                        if (it !== frame) frame.recycle()
                    }
                } else frame
            } finally {
                runCatching { retriever.release() }
            }
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
            var sample = 1
            while (max(bounds.outWidth / sample, bounds.outHeight / sample) > maxEdge * 2) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
        }
    }.getOrNull()

    fun extractAdaptiveAccent(context: Context, appearance: LauncherAppearance): String? {
        val uri = appearance.backgroundUri ?: return null
        val bitmap = decodeSampledBitmap(context, uri, maxEdge = 96) ?: return null
        return try {
            val pixels = IntArray(bitmap.width * bitmap.height)
            bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
            DshColorMath.deriveAccentFromArgbPixels(pixels, step = 2)
        } finally {
            bitmap.recycle()
        }
    }
}
