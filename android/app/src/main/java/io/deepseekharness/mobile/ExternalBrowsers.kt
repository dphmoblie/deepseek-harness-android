package io.deepseekharness.mobile

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/**
 * 「用外部浏览器打开 Harness」时可选的浏览器清单。
 *
 * 只列出能处理本机 HTTP 浏览的 Activity，按包名去重并排除本应用；
 * 不读取浏览历史、不申请额外权限，也不保存用户在其他应用里的任何数据。
 * 用户的选择只保存包名，打开前仍会按当前已安装清单复核一次。
 */
internal object ExternalBrowsers {
    /**
     * 与前端校验同一口径：包名只允许字母、数字、下划线和点。
     * 这个值会进入显式 Intent 的 `setPackage`，不能接受任意字符串。
     */
    private val PACKAGE = Regex("^[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z0-9_]+){1,15}$")
    private const val MAX_BROWSERS = 32
    private const val MAX_LABEL = 120

    data class Browser(val packageName: String, val label: String)

    fun list(context: Context): List<Browser> {
        // 与真正启动时用同一种 HTTP 地址，不把只接收 HTTPS 的应用误当成可用浏览器。
        // 探测只带本机占位地址，禁止把实际交接令牌交给包管理查询。
        val probe = Intent(Intent.ACTION_VIEW, Uri.parse("http://127.0.0.1:3080/"))
            .addCategory(Intent.CATEGORY_BROWSABLE)
        val manager = context.packageManager
        fun query(intent: Intent, flags: Int): List<Browser> {
            val resolved = try {
                manager.queryIntentActivities(intent, flags)
            } catch (_: Exception) {
                return emptyList()
            }
            return resolved.mapNotNull { entry ->
                val info = entry.activityInfo ?: return@mapNotNull null
                if (!info.exported || !info.enabled || !info.applicationInfo.enabled) return@mapNotNull null
                val label = runCatching { manager.getApplicationLabel(info.applicationInfo).toString() }.getOrNull()
                Browser(info.packageName, label.orEmpty())
            }
        }
        // 某些系统只把默认浏览器交给隐式网页查询。补查浏览器类别和 HTTPS 候选，
        // 仅在指定包名后仍能接收本机 HTTP 的应用才可被用户选中。
        val flags = PackageManager.MATCH_ALL or PackageManager.MATCH_DEFAULT_ONLY
        val direct = query(probe, flags)
        val additional = query(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER), PackageManager.MATCH_ALL) +
            query(Intent(probe).setData(Uri.parse("https://127.0.0.1/")), flags)
        return verifiedCandidates(context.packageName, direct, additional) { name ->
            query(Intent(probe).setPackage(name), flags).any { it.packageName == name }
        }
    }

    internal fun verifiedCandidates(
        self: String,
        direct: List<Browser>,
        additional: List<Browser>,
        acceptsHttp: (String) -> Boolean,
    ): List<Browser> {
        val known = direct.mapTo(HashSet()) { it.packageName }
        val extra = normalize(self, additional).filter { it.packageName !in known && acceptsHttp(it.packageName) }
        return normalize(self, direct + extra)
    }

    /**
     * 去重、排除自身、把换行与控制字符压平，再按名称排序。
     * 纯函数，便于 JVM 单测；系统返回的列表可能同一包名出现多个 Activity。
     */
    internal fun normalize(selfPackage: String, candidates: List<Browser>): List<Browser> {
        val seen = HashSet<String>()
        val result = ArrayList<Browser>()
        for (candidate in candidates) {
            val packageName = candidate.packageName
            if (packageName == selfPackage || !isSelectable(packageName) || !seen.add(packageName)) continue
            val label = candidate.label
                .map { if (it.isISOControl()) ' ' else it }
                .joinToString("")
                .trim()
                .take(MAX_LABEL)
            result += Browser(packageName, label.ifEmpty { packageName })
            if (result.size >= MAX_BROWSERS) break
        }
        return result.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })
    }

    /**
     * 包名形态是否合法。
     *
     * 抽成独立的纯函数，是为了让「非法形态必须在查询系统之前就被拒绝」这条边界能在 JVM 单测里
     * 钉住：这个值最终会进显式 Intent 的 `setPackage`，不能等到打开时才失败。
     */
    internal fun isSelectable(packageName: String?): Boolean =
        packageName != null && packageName.length <= 255 && PACKAGE.matches(packageName)

    /** 已保存的包名必须在当前清单里；卸载或禁用后返回 null，打开时退回系统选择器。 */
    fun select(context: Context, packageName: String?): Browser? {
        if (!isSelectable(packageName)) return null
        return list(context).firstOrNull { it.packageName == packageName }
    }

    /**
     * 先尝试用用户固定的浏览器包名打开；没有固定、已不在清单或拉起失败时退回系统选择器。
     *
     * 抽成纯协调函数让 JVM 单测覆盖「固定浏览器直开」「直开抛异常退回选择器」
     * 「未固定直接走选择器」三条分支，不让过期偏好或被禁用的目标挡住入口。
     */
    internal fun openTarget(
        chosenPackage: String?,
        openWithPackage: (String) -> Unit,
        openWithChooser: () -> Unit,
    ) {
        val launched = chosenPackage != null && try {
            openWithPackage(chosenPackage)
            true
        } catch (_: Exception) {
            false
        }
        if (!launched) openWithChooser()
    }

    fun toJson(browsers: List<Browser>): JSONArray = JSONArray().apply {
        browsers.forEach { browser ->
            put(JSONObject().put("packageName", browser.packageName).put("label", browser.label))
        }
    }
}
