package io.deepseekharness.mobile.runtime.renderer

import android.content.Context
import android.content.Intent
import android.net.Uri
import io.deepseekharness.mobile.AppThemePreference
import io.deepseekharness.mobile.HarnessThemeBridge
import io.deepseekharness.mobile.runtime.RuntimeFailure

internal data class PageAppearance(val synced: Boolean, val backgroundKind: String?, val syncBackground: Boolean)

/** 仅向设置页传递背景类型，不传递文件引用。所有写入均由运行时原有白名单检查。 */
internal class PageAppearanceStore(private val context: Context) {
    fun current() = PageAppearance(HarnessThemeBridge.syncedAt(context) > 0,
        HarnessThemeBridge.backgroundKind(context), HarnessThemeBridge.syncBackground(context))

    fun edit(action: String, document: Uri? = null, palette: IntArray? = null): PageAppearance {
        val saved = when (action) {
            "sync" -> {
                require(palette != null && palette.size == 3)
                fun color(i: Int) = "#" + (palette[i] and 0xFFFFFF).toString(16).padStart(6, '0')
                // 不改变背景授权、开关和用户已调整的边框、透明度。
                val payload = HarnessThemeBridge.state(context)
                    .put("mode", AppThemePreference.current(context)).put("accent", color(0))
                    .put("background", color(1)).put("surface", color(2))
                    .put("surfaceOpacity", HarnessThemeBridge.surfaceOpacity(context))
                HarnessThemeBridge.save(context, payload)
            }
            "pick" -> {
                val uri = requireNotNull(document)
                val resolver = context.contentResolver
                if (uri.scheme != "content" || !HarnessThemeBridge.acceptsBackgroundUri(uri.toString())) invalid()
                val mime = resolver.getType(uri) ?: invalid()
                if (HarnessThemeBridge.kindOf(mime) == null) invalid()
                try { resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                catch (_: SecurityException) { throw RuntimeFailure("THEME_PERMISSION_DENIED", "无法保留背景读取授权") }
                HarnessThemeBridge.setBackgroundRef(context, uri.toString(), mime)
            }
            "enable", "disable" -> HarnessThemeBridge.setSyncBackground(context, action == "enable")
            "remove" -> HarnessThemeBridge.clearBackground(context)
            "reset" -> HarnessThemeBridge.clear(context)
            else -> invalid()
        }
        if (!saved) throw RuntimeFailure("THEME_SAVE_FAILED", "无法保存对话外观")
        HarnessThemeBridge.refresh()
        return current()
    }

    private fun invalid(): Nothing = throw RuntimeFailure("THEME_INVALID", "背景配置无效")
}
