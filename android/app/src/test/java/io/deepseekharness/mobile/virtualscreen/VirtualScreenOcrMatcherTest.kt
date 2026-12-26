package io.deepseekharness.mobile.virtualscreen

import org.junit.Assert.*
import org.junit.Test

class VirtualScreenOcrMatcherTest {
    @Test fun `横屏同名目标先过滤再选序号，空框及偏移越界不点`() {
        val box = listOf(256.0 / 1280, 493.0 / 720, 624.0 / 1280, 628.0 / 720)
        val item = OcrTextBlock("详细信息", OcrRect(1100, 188, 1206, 210))
        val allowed = OcrTextBlock("更多信息", OcrRect(280, 510, 410, 538))
        val result = OcrRecognitionResult(true, listOf(item, allowed), 1280, 720, "测试")
        val target = WorkflowOcrTarget(item.text, "exact", preferNearest = false, regionHint = box,
            alternatives = listOf(allowed.text), strictRegion = true)
        assertEquals(OcrRect(256, 493, 624, 628), target.searchRect(1280, 720))
        assertEquals(OcrRect(512, 986, 1248, 1256), target.searchRect(2560, 1440))
        assertEquals(allowed, WorkflowOcrMatcher.locateTarget(target, result)?.block)
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(offsetXRatio = 0.3), result))
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(occurrence = 1), result))
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(regionHint = null), result))
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(alternatives = emptyList()), result))
        assertEquals(item, WorkflowOcrMatcher.locateTarget(target.copy(strictRegion = false), result)?.block)
    }

    @Test(timeout = 3000) fun `中文正则及任一候选匹配且不回溯或拆分字面竖线`() {
        val item = OcrTextBlock("目录列表", OcrRect(10, 10, 40, 20))
        val result = frame(item)
        for (pattern in listOf("目录列表", "详情|目录列表|首页", "^目录.{2}$")) {
            assertEquals(item, WorkflowOcrMatcher.matchesExpectation(pattern, "regex", result))
        }
        assertNull(WorkflowOcrMatcher.locateTarget(WorkflowOcrTarget("首页|目录列表"), result))
        assertEquals(item, WorkflowOcrMatcher.locateTarget(WorkflowOcrTarget("首页", "regex", alternatives = listOf("目录.*")), result)?.block)
        assertFalse(WorkflowOcrMatcher.supportsPattern("(?=首页)"))
        assertNull(WorkflowOcrMatcher.matchesExpectation("(a+)+$", "regex", frame(item.copy(text = "a".repeat(510) + "!"))))
    }

    @Test fun `框选仅规整排版，数字不能跨空格合并也不能拿尾数充当完整次数`() {
        val box = OcrRect(20, 20, 100, 40)
        val target = WorkflowOcrTarget("目录A1", "exact", regionHint = listOf(0.0, 0.0, 1.0, 1.0), strictRegion = true)
        val label = OcrTextBlock("目　录Ａ１", box)
        assertEquals(label, WorkflowOcrMatcher.locateTarget(target, frame(label))?.block)
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(strictRegion = false), frame(label)))
        assertNull(WorkflowOcrMatcher.locateTarget(target, frame(label.copy(confidence = Float.NaN))))
        val number = label.copy(text = "１ ０")
        val zero = number.copy(text = "０", bounds = OcrRect(75, 21, 99, 39), isLine = false)
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "10"), frame(number)))
        assertNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "0"), frame(number, zero)))
        assertEquals(zero, WorkflowOcrMatcher.locateTarget(target.copy(text = "0"), frame(zero))?.block)
        val equal = label.copy(bounds = OcrRect(100, 20, 180, 40), confidence = .94f)
        assertEquals(equal, WorkflowOcrMatcher.locateTarget(target, frame(label.copy(confidence = .51f), equal))?.block)
    }

    @Test fun `相邻按钮须有字符框和间隙证据，不能等分文字或点击整行中心`() {
        val row = OcrTextBlock("首页 目录", OcrRect(4, 10, 153, 35), .91f)
        val text = checkNotNull(OcrLabelLayout.wideLabel(row))
        val edges = listOf(4, 36, 90, 141, 153)
        val glyphs = text.mapIndexed { index, c -> OcrTextBlock(c.toString(), OcrRect(edges[index], 10, edges[index + 1], 35)) }
        assertTrue(OcrLabelLayout.split(row, text, glyphs) { false }.isEmpty())
        assertTrue(OcrLabelLayout.split(row, text, glyphs.drop(1)) { true }.isEmpty())
        assertTrue(OcrLabelLayout.split(row, text, glyphs.reversed()) { true }.isEmpty())
        assertNull(OcrLabelLayout.wideLabel(row.copy(text = "１０")))
        assertNull(OcrLabelLayout.wideLabel(row.copy(bounds = OcrRect(4, 10, 100, 35))))
        val words = OcrLabelLayout.split(row, text, glyphs) { it.contains(75, 20) }
        assertEquals(listOf("首页", "目录"), words.map { it.text })
        val result = frame(*words.toTypedArray())
        for (mode in listOf("exact", "contains", "regex")) {
            val target = WorkflowOcrTarget("首页", mode, strictRegion = true, regionHint = listOf(0.0, 0.0, 1.0, 1.0))
            val first = checkNotNull(WorkflowOcrMatcher.locateTarget(target, result))
            val last = checkNotNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "其他", alternatives = listOf("目录")), result))
            assertTrue(first.resolvedX in 10..48 && last.resolvedX in 118..153)
            assertNull(WorkflowOcrMatcher.locateTarget(target.copy(text = "页目"), result))
        }
    }

    @Test fun `严格区域中不能把多位数的开头或结尾当作独立数值，空正则命中不能当作按钮`() {
        val box = OcrRect(5, 5, 110, 43)
        val count = OcrTextBlock("剩余10次", box)
        val token = OcrTextBlock("0", OcrRect(70, 5, 90, 43), isLine = false)
        val result = frame(count, token)
        val strict = WorkflowOcrTarget("0", regionHint = listOf(0.0, 0.0, 1.0, 1.0), strictRegion = true)
        for (mode in listOf("contains", "regex")) {
            for (word in listOf("0", "1", "0次", "剩余1")) {
                assertNull(WorkflowOcrMatcher.locateTarget(strict.copy(text = word, matchMode = mode), result))
            }
            assertEquals(count, WorkflowOcrMatcher.locateTarget(strict.copy(text = "10", matchMode = mode), result)?.block)
            assertEquals(token, WorkflowOcrMatcher.locateTarget(strict.copy(matchMode = mode), frame(token))?.block)
        }
        assertNull(WorkflowOcrMatcher.locateTarget(strict.copy(text = "^", matchMode = "regex"), result))
        assertEquals(count, WorkflowOcrMatcher.matchesExpectation("0次", "contains", result))
    }

    private fun frame(vararg blocks: OcrTextBlock) = OcrRecognitionResult(true, blocks.toList(), 200, 200, "测试")

    @Test fun smallerTextAndOffsetsFollowTheCurrentFrame() {
        val word = OcrTextBlock("签\u200B到", OcrRect(60, 50, 100, 70))
        val row = OcrTextBlock("今天签到", OcrRect(50, 40, 160, 80))
        val inside = WorkflowOcrMatcher.pickTargetForPoint(70, 60, frame(row, word))!!
        assertEquals("签到", inside.target.text)
        assertEquals("exact", inside.target.matchMode)
        assertEquals(0.0, inside.target.offsetXRatio, 0.0)
        val icon = WorkflowOcrMatcher.pickTargetForPoint(37, 60, frame(word))!!
        assertEquals(-0.215, icon.target.offsetXRatio, 0.0001)
        val scaled = frame(word.copy(bounds = OcrRect(120, 100, 200, 140))).copy(frameWidth = 400, frameHeight = 400)
        assertEquals(74, WorkflowOcrMatcher.locateTarget(icon.target, scaled)!!.resolvedX)
        assertNull(WorkflowOcrMatcher.pickTargetForPoint(0, 0, frame(word)))
    }

    @Test fun readingOrderAnchorsAndRegexResolveAmbiguity() {
        val first = OcrTextBlock("签到", OcrRect(20, 30, 40, 45))
        val second = first.copy(bounds = OcrRect(100, 130, 120, 145))
        val anchor = OcrTextBlock("个人中心", OcrRect(105, 150, 160, 170))
        val result = frame(second, first, anchor)
        assertEquals(first, WorkflowOcrMatcher.locateTarget(WorkflowOcrTarget("签到", preferNearest = false), result)?.block)
        assertEquals(second, WorkflowOcrMatcher.locateTarget(WorkflowOcrTarget("签.", "regex", contextAnchors = listOf("个人中心")), result)?.block)
        assertEquals(second, WorkflowOcrMatcher.locateTarget(WorkflowOcrTarget("签到", regionHint = listOf(.4, .6, .8, .8)), result)?.block)
        assertEquals(anchor, WorkflowOcrMatcher.matchesExpectation("中心", "contains", result))
        assertNull(WorkflowOcrMatcher.matchesExpectation("[", "regex", result))
    }
}
