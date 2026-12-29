package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.accessibility.MainScreenTaskPhase
import org.junit.Assert.*
import org.junit.Test

class DshAppearanceTest {
    @Test fun `WCAG亮度阈值与前景色选取和原版0点179口径一致`() {
        assertTrue(DshColorMath.isLightSurface(0xFFFFFF))
        assertFalse(DshColorMath.isLightSurface(0x111315))
        assertEquals(0xFF000000.toInt(), DshColorMath.pickOnColorArgb(0xFFFFFF))
        assertEquals(0xFFFFFFFF.toInt(), DshColorMath.pickOnColorArgb(0x2F5FD0))
        assertEquals("#2F5FD0", DshColorMath.normalizeHex(" #2f5fd0 "))
        assertNull(DshColorMath.normalizeHex("not-a-color"))
        assertNull(DshColorMath.normalizeHex("#12345"))
    }

    @Test fun `强调色解析按来源互斥且非法自定义值安全回退预置色`() {
        val base = LauncherAppearance(accentPreset = AccentPreset.MINT, accentSource = AccentSource.PRESET)
        assertEquals(AccentPreset.MINT.lightHex, base.effectiveAccentHex(dark = false))
        assertEquals(AccentPreset.MINT.darkHex, base.effectiveAccentHex(dark = true))

        val custom = base.copy(accentSource = AccentSource.CUSTOM, customAccentHex = "#7C3AED")
        assertEquals("#7C3AED", custom.effectiveAccentHex(dark = false))
        assertEquals("#7C3AED", custom.effectiveAccentHex(dark = true))

        val invalidCustom = base.copy(accentSource = AccentSource.CUSTOM, customAccentHex = "bad")
        assertEquals(AccentPreset.MINT.lightHex, invalidCustom.effectiveAccentHex(dark = false))

        val adaptive = base.copy(accentSource = AccentSource.ADAPTIVE, adaptiveAccentHex = "#0EA5E9")
        assertEquals("#0EA5E9", adaptive.effectiveAccentHex(dark = true))
    }

    @Test fun `像素自适应取色跳过透明黑白灰并把结果夹入可读区间`() {
        // 混合透明、纯白、纯黑与高饱和深海蓝像素
        val pixels = IntArray(40) { idx ->
            when {
                idx < 10 -> 0x00FF0000 // 透明
                idx < 20 -> 0xFFFFFFFF.toInt() // 纯白
                idx < 28 -> 0xFF050505.toInt() // 近黑
                else -> 0xFF1E88E5.toInt() // 鲜明蓝
            }
        }
        val hex = DshColorMath.deriveAccentFromArgbPixels(pixels, step = 1)
        assertNotNull(hex)
        val hsl = DshColorMath.rgbToHsl(DshColorMath.parseRgb(hex!!))
        assertTrue(hsl[1] in 0.41f..0.89f)
        assertTrue(hsl[2] in 0.33f..0.63f)

        // 全灰阶图片返回 null
        val greys = IntArray(20) { 0xFF808080.toInt() }
        assertNull(DshColorMath.deriveAccentFromArgbPixels(greys, step = 1))
    }

    @Test fun `外观参数越界时自动夹紧并正确推导卡片文字对比色`() {
        val messy = LauncherAppearance(
            cardOpacity = 5,
            controlOpacity = 150,
            cardBlurDp = 99,
            borderGlowIntensity = 3,
            borderWidthDp = 9f,
            customAccentHex = "javascript:alert(1)",
            cardColorHex = "#0F172A",
        ).sanitized()
        assertEquals(30, messy.cardOpacity)
        assertEquals(100, messy.controlOpacity)
        assertEquals(24, messy.cardBlurDp)
        assertEquals(20, messy.borderGlowIntensity)
        assertEquals(2f, messy.borderWidthDp, 0.001f)
        assertNull(messy.customAccentHex)
        assertEquals("#0F172A", messy.cardColorHex)

        // 浅色主题下使用深色自定义卡片底色时，卡片文字自动翻为浅色以保证可读。
        val palette = buildDshPalette(dark = false, appearance = messy)
        assertTrue(DshColorMath.isLightSurface(palette.cardInk.value.toInt().let {
            ((palette.cardInk.red * 255).toInt() shl 16) or ((palette.cardInk.green * 255).toInt() shl 8) or (palette.cardInk.blue * 255).toInt()
        }))
    }

    @Test fun `液态玻璃枚举回退与折射强度夹紧及模糊关闭语义一致`() {
        assertEquals(GlassStyle.LIQUID, GlassStyle.fromWire(null))
        assertEquals(GlassStyle.LIQUID, GlassStyle.fromWire("unknown"))
        assertEquals(GlassStyle.FROST, GlassStyle.fromWire("frost"))
        assertEquals(GlassStyle.NONE, GlassStyle.fromWire("none"))

        val low = LauncherAppearance(glassStyle = GlassStyle.LIQUID, liquidRefraction = -5, cardBlurDp = 16).sanitized()
        assertEquals(0, low.liquidRefraction)
        assertEquals(16, low.effectiveBlurDp)

        val high = LauncherAppearance(glassStyle = GlassStyle.LIQUID, liquidRefraction = 180, cardBlurDp = 18).sanitized()
        assertEquals(100, high.liquidRefraction)
        assertTrue(high.isLiquidGlass)
        assertTrue(high.isGlassActive)

        val off = high.copy(glassStyle = GlassStyle.NONE)
        assertEquals(0, off.effectiveBlurDp)
        assertFalse(off.isLiquidGlass)
        assertFalse(off.isGlassActive)
    }

    @Test fun `首页常驻鲸鱼娘头像按互动实况与运行环境联动五态徽章`() {
        // 1. 本机运行环境生命周期五态
        assertEquals(R.drawable.overlay_whale_peek, resolveWhaleHeroBadgeDrawable(WhaleMood.IDLE))
        assertEquals(R.drawable.overlay_whale_happy, resolveWhaleHeroBadgeDrawable(WhaleMood.READY))
        assertEquals(R.drawable.overlay_whale_thinking, resolveWhaleHeroBadgeDrawable(WhaleMood.BUSY))
        assertEquals(R.drawable.overlay_whale_thinking, resolveWhaleHeroBadgeDrawable(WhaleMood.READY, stopping = true))
        assertEquals(R.drawable.overlay_whale_working, resolveWhaleHeroBadgeDrawable(WhaleMood.RUNNING))
        assertEquals(R.drawable.overlay_whale_alert, resolveWhaleHeroBadgeDrawable(WhaleMood.ERROR))

        // 2. 主屏无障碍 AI 实况任务阶段覆盖常驻静态态
        assertEquals(
            R.drawable.overlay_whale_working,
            resolveWhaleHeroBadgeDrawable(WhaleMood.READY, liveTaskPhase = MainScreenTaskPhase.ACTING),
        )
        assertEquals(
            R.drawable.overlay_whale_thinking,
            resolveWhaleHeroBadgeDrawable(WhaleMood.RUNNING, liveTaskPhase = MainScreenTaskPhase.THINKING),
        )
        assertEquals(
            R.drawable.overlay_whale_alert,
            resolveWhaleHeroBadgeDrawable(WhaleMood.RUNNING, liveTaskPhase = MainScreenTaskPhase.PAUSED_OR_BLOCKED),
        )
        assertEquals(
            R.drawable.overlay_whale_happy,
            resolveWhaleHeroBadgeDrawable(WhaleMood.RUNNING, liveTaskPhase = MainScreenTaskPhase.COMPLETED),
        )

        // 3. 戳一戳互动优先级最高（干饭思考 / 戳晕告警 / 欢呼）
        assertEquals(
            R.drawable.overlay_whale_thinking,
            resolveWhaleHeroBadgeDrawable(WhaleMood.READY, bubbleText = "我去吃饭，测完告诉我就行 🍚"),
        )
        assertEquals(
            R.drawable.overlay_whale_alert,
            resolveWhaleHeroBadgeDrawable(WhaleMood.READY, dizzy = true, bubbleText = "呜哇别戳啦"),
        )
    }
}
