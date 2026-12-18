package io.deepseekharness.mobile.virtualscreen

import io.deepseekharness.mobile.accessibility.WorkflowNodeSelector
import org.junit.Assert.*
import org.junit.Test

class VirtualScreenWorkflowRecorderTest {
    @Test fun gestureClassificationRetainsCoordinatesAndRoundedDelays() {
        val core = WorkflowRecordingCore(200, 400)
        val tap = core.gesture(RecordedTouch(80, 120, 100), RecordedTouch(98, 120, 599), 10)
        assertEquals("tap", tap.action)
        assertEquals(300, tap.waitBeforeMs)
        val long = core.gesture(RecordedTouch(80, 120, 675), RecordedTouch(80, 120, 1175), 20)
        assertEquals("long_press", long.action)
        assertEquals(600, long.waitBeforeMs)
        assertEquals(500, long.coordinates?.durationMs)
        val swipe = core.gesture(RecordedTouch(80, 300, 8000), RecordedTouch(80, 40, 8005), 30)
        assertEquals("swipe", swipe.action)
        assertEquals("up", swipe.coordinates?.direction)
        assertEquals(0.1, swipe.coordinates!!.normEndY!!, 0.0)
        assertEquals(100, swipe.coordinates.durationMs)
        assertEquals(5000, swipe.waitBeforeMs)
    }

    @Test fun enrichmentKeepsCoordinateFallbackAndRecognizedSource() {
        val core = WorkflowRecordingCore(100, 200)
        val step = core.gesture(RecordedTouch(30, 40, 100), RecordedTouch(30, 40, 120), 10)
        val picked = PickedOcrTarget(WorkflowOcrTarget("更多"), OcrTextBlock("更多", OcrRect(25, 35, 40, 45)))
        val selector = WorkflowNodeSelector(text = "更多")
        assertEquals("a11y_first", core.enrich(step, null, selector).locateMode)
        val enriched = core.enrich(step, picked, selector)
        assertEquals("点击「更多」", enriched.title)
        assertEquals("both", enriched.recordedMeta?.recognizedBy)
        assertEquals("ocr_first", enriched.locateMode)
        assertEquals(step.coordinates, enriched.coordinates)
    }
}
