package io.deepseekharness.mobile.runtime

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** 原生入口和兼容管理页必须共享写锁。只接受操作名，下载地址和摘要始终由已校验的发布目录提供。 */
internal object AppUpdateOperations {
    val lock = ReentrantLock()

    fun execute(context: Context, action: String, previous: JSONObject?, current: () -> Boolean,
                progress: (Int) -> Unit): Pair<JSONObject, Boolean> {
        val installed = AppReleaseCatalog.installed(context)
        val cache = AppUpdateCache.from(context)
        fun allowed() = AppReleaseCatalog.installAllowed(context)
        fun present(state: JSONObject): Pair<JSONObject, Boolean> {
            val update = state.optJSONObject(AppReleaseCatalog.UPDATE_KEY) ?: return state to false
            val file = AppUpdateStorage.downloaded(context.cacheDir, update.getString("version"), update.getString("sha256"))
            return state to (file != null && file.length() == update.getLong("bytes"))
        }
        if (action == "local") return present(cache.localState(installed, allowed(), AppUpdateChannel.load(context)))
        if (action == "check") return present(cache.state(installed, allowed(), AppUpdateChannel.load(context), forceRefresh = true))
        return lock.withLock {
            val channel = AppUpdateChannel.load(context)
            when (action) {
                "stable", "beta" -> {
                    val selected = requireNotNull(AppUpdateChannel.fromId(action))
                    AppUpdateChannel.save(context, selected)
                    return@withLock present(try { cache.state(installed, allowed(), selected, forceRefresh = true) }
                        catch (_: RuntimeFailure) { cache.localState(installed, allowed(), selected, refreshFailed = true) })
                }
                "permission" -> {
                    val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.packageName, null))
                    if (current()) context.startActivity(settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                "download", "install" -> {
                    val selected = previous?.takeIf { it.optString("channel") == channel.id }?.optJSONObject(AppReleaseCatalog.UPDATE_KEY)
                        ?: throw RuntimeFailure("APP_UPDATE_CANDIDATE_CHANGED", "请重新检查更新")
                    val release = AppUpdateInstallPolicy.requireCandidate(cache.availableRelease(installed, channel),
                        selected.opt("version"), selected.opt("sha256"))
                    if (action == "download") {
                        val temp = AppUpdateStorage.partialFile(context.cacheDir, release.version, release.sha256)
                        val throttle = AppUpdateProgressThrottle(release.bytes)
                        RuntimeHttp().downloadFile(RuntimeValidation.requireHttpsUri(release.url, rejectPrivateHost = true),
                            temp, release.bytes, release.sha256) { bytes, total ->
                            if (total > 0 && throttle.shouldReport(bytes)) progress((100L * bytes / total).toInt().coerceIn(0, 100))
                        }
                        AppUpdateStorage.commit(context.cacheDir, release.version, release.sha256)
                    } else {
                        // 不能仅凭文件存在判断可以安装；安装前重新核验权限、长度与摘要。
                        val apk = AppUpdateInstallPolicy.requireInstallable(allowed(),
                            AppUpdateStorage.downloaded(context.cacheDir, release.version, release.sha256), release)
                        val uri = FileProvider.getUriForFile(context, "${context.packageName}.appupdates", apk)
                        val installer = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        if (current()) context.startActivity(installer)
                    }
                }
                else -> throw RuntimeFailure("APP_UPDATE_INPUT_INVALID", "未知更新操作")
            }
            present(cache.localState(installed, allowed(), channel))
        }
    }
}
