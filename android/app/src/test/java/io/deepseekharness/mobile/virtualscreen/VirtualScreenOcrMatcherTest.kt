package io.deepseekharness.mobile.virtualscreen

import org.junit.Assert.*
import org.junit.Test

class VirtualScreenOcrMatcherTest {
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
