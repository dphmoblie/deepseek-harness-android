package io.deepseekharness.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class HarnessExitConfirmationPolicyTest {
    @Test
    fun firstBackRequestsConfirmation() {
        val policy = HarnessExitConfirmationPolicy()

        assertEquals(
            HarnessExitConfirmationPolicy.Decision.PROMPT,
            policy.onBackPressed(nowMs = 1_000L),
        )
    }

    @Test
    fun confirmingSecondBackWithinWindowAllowsExit() {
        val policy = HarnessExitConfirmationPolicy()

        policy.onBackPressed(nowMs = 1_000L)

        assertEquals(
            HarnessExitConfirmationPolicy.Decision.EXIT,
            policy.onBackPressed(nowMs = 3_000L),
        )
    }

    @Test
    fun expiredConfirmationRestartsTheConfirmationWindow() {
        val policy = HarnessExitConfirmationPolicy(confirmationWindowMs = 2_000L)

        policy.onBackPressed(nowMs = 1_000L)

        assertEquals(
            HarnessExitConfirmationPolicy.Decision.PROMPT,
            policy.onBackPressed(nowMs = 3_001L),
        )
        assertEquals(
            HarnessExitConfirmationPolicy.Decision.EXIT,
            policy.onBackPressed(nowMs = 3_500L),
        )
    }

    @Test
    fun resetClearsPendingConfirmation() {
        val policy = HarnessExitConfirmationPolicy()

        policy.onBackPressed(nowMs = 1_000L)
        policy.reset()

        assertEquals(
            HarnessExitConfirmationPolicy.Decision.PROMPT,
            policy.onBackPressed(nowMs = 1_100L),
        )
    }
}
