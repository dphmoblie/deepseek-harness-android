package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

private const val MAX_SWIPES = 20

@RunWith(AndroidJUnit4::class)
class NativeDisclaimerViewTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun `首屏默认未勾选且不能同意，真实滑动后末条可见并完成勾选流程`() {
        val text = fixture()
        var accepts = 0
        var exits = 0
        launch(text, { accepts++ }, { exits++ })
        val scroll = compose.onNodeWithTag("disclaimer-scroll")
        val last = compose.onNodeWithText(text.points.last())
        val confirm = compose.onNodeWithTag("disclaimer-confirm")
        val accept = compose.onNodeWithTag("disclaimer-accept")
        val exit = compose.onNodeWithTag("disclaimer-exit")
        // 首屏：未勾选且同意禁用，末条在视口之外。
        confirm.assertIsOff()
        accept.assertIsNotEnabled()
        last.assertExists().assertIsNotDisplayed()
        // 在次数上限内用真实触摸上滑让末条出现，并断言前后可见性。
        scroll.swipeUntilVisible(last)
        last.assertIsDisplayed()
        // 继续有上限地滑到底部，待底部控件完整露出后再交互。
        scroll.swipeToBottom(exit)
        confirm.performScrollTo().assertIsDisplayed().assertIsOff()
        accept.performScrollTo().assertIsDisplayed().assertIsNotEnabled().performTouchInput { click() }
        assertEquals("禁用时点击不得同意", 0, accepts)
        // 实际勾选、取消、重新勾选，最后点击同意。
        confirm.performScrollTo().performClick()
        confirm.assertIsOn()
        accept.assertIsEnabled()
        confirm.performScrollTo().performClick()
        confirm.assertIsOff()
        accept.assertIsNotEnabled()
        confirm.performScrollTo().performClick()
        confirm.assertIsOn()
        accept.performScrollTo().assertIsEnabled().performClick()
        assertEquals(1, accepts)
        assertEquals(0, exits)
    }

    @Test
    fun `拒绝只退出不触发同意`() {
        val text = fixture()
        var accepts = 0
        var exits = 0
        launch(text, { accepts++ }, { exits++ })
        val exit = compose.onNodeWithTag("disclaimer-exit")
        compose.onNodeWithTag("disclaimer-scroll").swipeToBottom(exit)
        exit.assertIsDisplayed().assertTextEquals(text.decline).performClick()
        assertEquals(1, exits)
        assertEquals(0, accepts)
    }

    @Test
    fun `回看模式只显示关闭且没有同意控件`() {
        val text = fixture()
        var exits = 0
        launch(text, null) { exits++ }
        compose.onNodeWithTag("disclaimer-confirm").assertDoesNotExist()
        compose.onNodeWithTag("disclaimer-accept").assertDoesNotExist()
        val exit = compose.onNodeWithTag("disclaimer-exit")
        compose.onNodeWithTag("disclaimer-scroll").swipeToBottom(exit)
        exit.assertIsDisplayed().assertTextEquals(text.close).performClick()
        assertEquals(1, exits)
    }

    private fun launch(text: DisclaimerText, onAccept: (() -> Unit)?, onExit: () -> Unit) {
        compose.setContent { TestHost { NativeDisclaimerView(text, onAccept, onExit) } }
    }

    /** 每次调用返回独立文案，测试之间不共享可变状态。 */
    private fun fixture() = DisclaimerText(
        title = "虚构演示条款",
        introduction = "以下为虚构的演示条款，仅用于检查小高度横屏与大字体下的界面表现，请勿当作真实协议。",
        points = listOf(
            "第一条：本页是虚构的界面回归样例，文中出现的名称、日期、地点与流程全部为测试构造，不对应任何真实产品或服务。",
            "第二条：页面仅用于演示滚动、勾选与按钮状态，条款内容不构成任何承诺，也不代表任何实际规则或未来的安排。",
            "第三条：阅读时请留意滚动区域与底部操作区的先后顺序，所有条目按顺序排列，长段落会随可用宽度自动换行。",
            "第四条：在空间有限的横屏窗口中，标题、导语与正文可能占用较多高度，底部控件需要继续滑动才能进入视野。",
            "第五条：勾选、取消与重新勾选都只改变当前页面的临时状态，离开或重建页面后不会保留，也不会写入任何持久化存储。",
            "第六条：本段是用于撑开版面的最后一条虚构长条款，包含多个分句与补充说明，用来确认真实触摸滑动能够到达列表末尾，并让末条进入可视区域。",
        ),
        version = "版本 2099.12.31-回归",
        confirm = "我已阅读并理解以上虚构条款",
        accept = "同意并继续",
        decline = "拒绝并退出",
        close = "关闭",
    )
}

/** 模拟极小高度横屏与大字体，高度由真实布局约束提供。 */
@Composable
private fun TestHost(content: @Composable () -> Unit) {
    // density=1 让可用宽度进入横屏区间，fontScale=2 模拟大字体。
    CompositionLocalProvider(LocalDensity provides Density(density = 1f, fontScale = 2f)) {
        MaterialTheme { Box(Modifier.fillMaxWidth().height(260.dp)) { content() } }
    }
}

/** 真实触摸上滑直到目标可见；前置条件：testTag 已移到 verticalScroll 之前。 */
private fun SemanticsNodeInteraction.swipeUntilVisible(target: SemanticsNodeInteraction) {
    var swipes = 0
    while (swipes < MAX_SWIPES && runCatching { target.assertIsDisplayed() }.isFailure) {
        performTouchInput { swipeUp(durationMillis = 620) }
        swipes++
    }
    assertTrue("最多滑动 $MAX_SWIPES 次后目标仍不可见", runCatching { target.assertIsDisplayed() }.isSuccess)
}

/** 有上限地上滑到底部，多滑一次确保底部按钮完整露出。 */
private fun SemanticsNodeInteraction.swipeToBottom(exit: SemanticsNodeInteraction) {
    swipeUntilVisible(exit)
    performTouchInput { swipeUp(durationMillis = 620) }
}
