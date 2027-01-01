package io.deepseekharness.mobile.launcher

import android.content.Context
import io.deepseekharness.mobile.AppLanguage
import org.json.JSONObject

/** 冷启动只读 APK 自带数据；语言或版本不匹配时禁止创建运行时。 */
internal class LauncherText(context: Context, val language: String) {
    companion object {
        private fun read(context: Context, name: String) = context.assets.open("launcher/$name.json")
            .bufferedReader(Charsets.UTF_8).use { JSONObject(it.readText()) }

        fun requiredVersion(context: Context): Int = read(context, "disclaimer").getInt("version").also { require(it > 0) }
    }

    private val terms = read(context, "disclaimer")
    val version = terms.getInt("version").also { require(it > 0) }
    private val dictionary = if (language == "zh-CN" || language !in AppLanguage.SUPPORTED) null
        else runCatching { read(context, language) }.getOrNull()
    fun tr(key: String): String = dictionary?.optString(key, key) ?: key

    // 自动化是独立授权；普通启动器条款的同意记录不能代替它。
    fun automationVersion(context: Context): Int = read(context, "automation").getInt("version").also { check(it > 0) }

    fun automation(context: Context): Pair<Int, DisclaimerText> {
        val body = read(context, "automation")
        val version = body.getInt("version")
        val items = body.getJSONArray("points")
        check(version > 0 && items.length() == 6)
        return version to DisclaimerText(
            title = tr("自动化使用说明"),
            introduction = tr("本功能会按你（或你授权的 AI 助手）写入的规则，在你指定的应用处于前台时自动点击、滑动、按键或等待。规则由你确认后长期生效，因此："),
            points = List(items.length()) { tr(items.getString(it)).also { point -> check(point.isNotBlank()) } },
            version = tr("说明版本：{0}（这六条要点改写后会重新请你确认）").replace("{0}", version.toString()),
            confirm = tr("我已阅读并理解上述说明，并自行承担规则配置与使用带来的后果"),
            accept = tr("我已了解，开启自动化"), decline = tr("暂不开启"), close = tr("关闭"),
        )
    }

    fun disclaimer(review: Boolean): DisclaimerText {
        val items = terms.getJSONArray("points")
        check(items.length() > 0)
        return DisclaimerText(
            title = tr("免责条款"),
            introduction = if (review) tr("以下为 DeepSeek Harness 移动端的免责条款与使用风险告知，您可随时在此回看。")
                else tr("在使用 DeepSeek Harness 移动端前，请您仔细阅读并充分理解以下免责条款（特别是涉及风险告知与责任限制的内容）。如您不同意，本应用将直接退出；同意后可随时在「设置 → 免责条款」中查看。"),
            points = List(items.length()) { tr(items.getString(it)).also { point -> check(point.isNotBlank()) } },
            version = tr("条款版本：{0}（条款内容更新后会重新请你确认）").replace("{0}", version.toString()),
            confirm = tr("我已完整阅读、充分理解并同意以上免责条款"),
            accept = tr("同意并继续"), decline = tr("不同意并退出"), close = tr("关闭"),
        )
    }
}

internal enum class EntryStep { LANGUAGE, TERMS, INTRO, HOME }

internal object LauncherConsent {
    private const val FILE = "native_launcher"
    private const val TERMS = "terms_version"
    private const val INTRO = "intro_v1"
    private const val WORKFLOW_PROMPT_SEEN = "workflow_control_prompt_v1"
    private const val WORKFLOW_OUTCOME_TIP_SEEN = "workflow_outcome_tip_v1"
    private fun preferences(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun decide(language: String?, required: Int, agreed: Any?, introduced: Any?): EntryStep = when {
        language !in AppLanguage.SUPPORTED -> EntryStep.LANGUAGE
        required <= 0 || agreed !is Int || agreed != required -> EntryStep.TERMS
        introduced != true -> EntryStep.INTRO
        else -> EntryStep.HOME
    }

    fun step(context: Context, required: Int): EntryStep {
        val saved = preferences(context).all
        return decide(AppLanguage.saved(context), required, saved[TERMS], saved[INTRO])
    }

    fun accept(context: Context, version: Int) {
        require(version > 0 && AppLanguage.saved(context) != null)
        preferences(context).edit().putInt(TERMS, version).apply()
    }

    fun finishIntro(context: Context) = preferences(context).edit().putBoolean(INTRO, true).apply()

    fun needsWorkflowControlPrompt(context: Context): Boolean = preferences(context).all[WORKFLOW_PROMPT_SEEN] != true

    fun markWorkflowControlPromptSeen(context: Context) {
        preferences(context).edit().putBoolean(WORKFLOW_PROMPT_SEEN, true).apply()
    }

    fun shouldShowWorkflowOutcomeTip(context: Context): Boolean = preferences(context).all[WORKFLOW_OUTCOME_TIP_SEEN] != true

    fun markWorkflowOutcomeTipSeen(context: Context) {
        preferences(context).edit().putBoolean(WORKFLOW_OUTCOME_TIP_SEEN, true).apply()
    }

    /** 兼容管理页仅能读取已明确确认的同版本记录，不能反向替用户同意。 */
    fun approvedVersion(context: Context): Int? {
        val current = LauncherText.requiredVersion(context)
        return current.takeIf { step(context, it) == EntryStep.HOME }
    }
}
