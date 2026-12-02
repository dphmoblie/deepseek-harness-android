package io.deepseekharness.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HarnessFileChooserRequestTest {
    @Test
    fun duplicateRequestCannotReplaceTheOriginalCallback() {
        val chooser = HarnessFileChooserRequest<String>()

        assertTrue(chooser.start("原页面"))
        assertFalse(chooser.start("另一次请求"))
        assertEquals("原页面", chooser.finish())
        assertNull(chooser.finish())
    }

    @Test
    fun rebindingPageCannotReceiveThePreviousPickerResult() {
        val chooser = HarnessFileChooserRequest<String>()

        assertTrue(chooser.start("旧页面"))
        assertEquals("旧页面", chooser.cancelCallback())
        assertTrue(chooser.waitingForResult)
        assertNull(chooser.cancelCallback())
        assertFalse(chooser.start("新页面"))
        assertNull(chooser.finish())
        assertFalse(chooser.waitingForResult)
        assertTrue(chooser.start("新页面"))
        assertEquals("新页面", chooser.finish())
    }

    @Test
    fun recreatedActivityDrainsTheOldResultBeforeAcceptingANewRequest() {
        val chooser = HarnessFileChooserRequest<String>()

        chooser.restorePendingResult()
        assertTrue(chooser.waitingForResult)
        assertFalse(chooser.start("重建后的页面"))
        assertNull(chooser.finish())
        assertTrue(chooser.start("重建后的页面"))
    }
}
