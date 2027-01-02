package io.deepseekharness.mobile.virtualscreen

import io.deepseekharness.mobile.overlay.OverlayBallRingState
import io.deepseekharness.mobile.overlay.OverlayCoordinator
import io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VirtualScreenPipAndOverlayTest {
    @Test fun recommendedSpecsPreserveOriginals() {
        assertEquals(VirtualScreenSpec(726, 1600, 320), VirtualScreenSpec.PORTRAIT)
        assertEquals(VirtualScreenSpec(1280, 580, 256), VirtualScreenSpec.LANDSCAPE)
        assertEquals(VirtualScreenSpec(1280, 720, 240), VirtualScreenSpec.LANDSCAPE_16_9)
        assertEquals(VirtualScreenSpec(720, 1280, 240), VirtualScreenSpec.PORTRAIT_9_16)
    }

    @Test fun pipAspectRatioClampsAndOverlayAvoidsOverlap() {
        val wide = VirtualScreenPipController.clampAspectRatio(3000, 500)
        assertEquals(239, wide.numerator)
        assertEquals(100, wide.denominator)
        val tall = VirtualScreenPipController.clampAspectRatio(500, 3000)
        assertEquals(100, tall.numerator)
        assertEquals(239, tall.denominator)
        val invalid = VirtualScreenPipController.clampAspectRatio(0, 0)
        assertEquals(16, invalid.numerator)
        assertEquals(9, invalid.denominator)

        val portrait = OverlayCoordinator.avoidanceLayout(1080, 2400, 80, 60, 16.0 / 9.0, 80, 16, 16)
        assertTrue(portrait.stackedVertically)
        assertFalse(portrait.virtualOverlay.overlaps(portrait.conversationOverlay))

        val landscape = OverlayCoordinator.avoidanceLayout(2400, 1080, 0, 48, 16.0 / 9.0, 80, 16, 16)
        assertFalse(landscape.stackedVertically)
        assertFalse(landscape.virtualOverlay.overlaps(landscape.conversationOverlay))

        assertTrue(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.PIP).hideOverlay)
        assertTrue(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.OVERLAY).bringBallToFront)
        assertFalse(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE).pauseInlinePreview)
        assertEquals(OverlayBallRingState.RUNNING, OverlayCoordinator.ringForAutomationStatus("running"))
        assertEquals(OverlayBallRingState.PAUSED_OR_AI, OverlayCoordinator.ringForAutomationStatus("paused"))

        assertTrue(VirtualScreenDisplayPolicy.shouldTouchLock("running"))
        assertFalse(VirtualScreenDisplayPolicy.shouldTouchLock("paused"))
        assertTrue(VirtualScreenDisplayPolicy.flagTiers(35, true).size >= 2)
    }
}
