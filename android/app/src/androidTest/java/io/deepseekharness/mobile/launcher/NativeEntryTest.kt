package io.deepseekharness.mobile.launcher

import android.content.Context
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.BuildConfig
import io.deepseekharness.mobile.MainActivity
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** 只在新装、未初始化的测试环境运行。不清理用户偏好、不申请权限、不启动 DSH 服务。 */
@RunWith(AndroidJUnit4::class)
class NativeEntryTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun firstLaunchWithoutBrowser() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val language = context.getSharedPreferences("app_language", Context.MODE_PRIVATE)
        val terms = context.getSharedPreferences("native_launcher", Context.MODE_PRIVATE)
        assumeTrue(BuildConfig.DEBUG && !BuildConfig.LEGACY_MANAGEMENT && language.all.isEmpty() && terms.all.isEmpty())
        val required = LauncherText.requiredVersion(context)
        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                compose.onNodeWithTag("language-zh-CN").performScrollTo().performClick()
                compose.onNodeWithTag("disclaimer-accept").assertIsNotEnabled()
                assertNull(LauncherConsent.approvedVersion(context))
                compose.onNodeWithTag("disclaimer-confirm").performScrollTo().performClick()
                compose.onNodeWithTag("disclaimer-accept").performScrollTo().assertIsEnabled().performClick()
                assertEquals(EntryStep.INTRO, LauncherConsent.step(context, required))
                compose.onNodeWithTag("intro-next").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithTag("native-shell").fetchSemanticsNodes().isNotEmpty() }
                assertEquals("zh-CN", AppLanguage.saved(context))
                assertEquals(required, LauncherConsent.approvedVersion(context))
                compose.onNodeWithText("继续").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("设置").fetchSemanticsNodes().isNotEmpty() }
                // 按远程仓库多级设置目录验证：运行与网络 -> 网络与浏览方式（含 recreate 恢复）、运行时清理与重置确认、诊断日志、外观与显示。
                compose.onNodeWithText("设置").performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("运行与网络").fetchSemanticsNodes().isNotEmpty() }
                compose.onAllNodesWithText("运行与网络").onFirst().performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("网络与浏览方式").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("网络与浏览方式").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("每次询问").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("每次询问").performScrollTo().assertIsDisplayed()
                scenario.onActivity { activity -> assertFalse(hasBrowserView(activity.window.decorView)) }
                scenario.recreate()
                compose.onNodeWithTag("disclaimer-scroll").assertDoesNotExist()
                compose.onNodeWithText("每次询问").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("设置").performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("版本管理").fetchSemanticsNodes().isNotEmpty() }
                compose.onAllNodesWithText("版本管理").onFirst().performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("运行时占用与残留").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("运行时占用与残留").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("重置运行环境").fetchSemanticsNodes().isNotEmpty() }
                compose.onNode(hasText("重置运行环境") and hasClickAction()).performScrollTo().performClick()
                compose.onNodeWithText("确认重置").assertIsNotEnabled()
                compose.onNodeWithText("取消").performClick()
                compose.onNodeWithText("设置").performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("诊断与自检").fetchSemanticsNodes().isNotEmpty() }
                compose.onAllNodesWithText("诊断与自检").onFirst().performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("日志记录与导出").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("日志记录与导出").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("分享诊断包").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("清空诊断日志").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("设置").performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("外观与显示").fetchSemanticsNodes().isNotEmpty() }
                compose.onAllNodesWithText("外观与显示").onFirst().performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("显示与配色").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("显示与配色").performScrollTo().performClick()
                compose.waitUntil(15_000) { compose.onAllNodesWithText("搜索会话").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("搜索会话").performScrollTo().assertIsDisplayed()
                scenario.onActivity { activity -> assertFalse(hasBrowserView(activity.window.decorView)) }
            }
        } finally {
            // 仅还原本用例在空测试环境写入的三个字段。
            language.edit().remove("language").commit()
            terms.edit().remove("terms_version").remove("intro_v1").commit()
        }
    }

    private fun hasBrowserView(view: View): Boolean {
        if (generateSequence<Class<*>>(view.javaClass) { it.superclass }.any { it.name == "android.webkit.WebView" }) return true
        return view is ViewGroup && (0 until view.childCount).any { hasBrowserView(view.getChildAt(it)) }
    }
}
