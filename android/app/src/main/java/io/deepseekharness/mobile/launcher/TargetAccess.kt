package io.deepseekharness.mobile.launcher

import android.content.Context
import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.runtime.RuntimeFailure

/** 编辑的是单个应用或总开关，不接受整份未校验的名单覆盖已有授权。 */
internal data class TargetAccess(val packages: List<String>, val enforced: Boolean, val protectedByPassword: Boolean, val fixed: Set<String>) {
    fun change(action: String, pkg: String?): Pair<List<String>, Boolean> {
        if (action == "add" || action == "remove") {
            require(pkg != null && pkg !in fixed && AccessibilityAutomationPolicy.validPackage(pkg))
            require((pkg in packages) == (action == "remove"))
            return (if (action == "add") packages + pkg else packages - pkg) to enforced
        }
        require(pkg == null && action == (if (enforced) "allowAll" else "enforce"))
        return packages to !enforced
    }

    companion object {
        fun read(app: Context) = TargetAccess(AccessibilityAutomationStore.allowedPackages(app).sorted(),
            AccessibilityAutomationStore.whitelistEnabled(app), AccessibilityPasswordStore.configured(app),
            setOf(AccessibilityAutomationPolicy.SELF_PACKAGE, app.packageName))

        /** 只调用原有的密码校验和锁定策略。密码不会进入界面快照、系统恢复包或审计字段。 */
        @Synchronized fun apply(app: Context, previous: TargetAccess, action: String, pkg: String?, old: String?, fresh: String?): TargetAccess {
            if (read(app) != previous) throw RuntimeFailure("SETTINGS_CHANGED", "设置已变更，请刷新")
            require((old != null) == previous.protectedByPassword && (old == null || old.length in 1..AccessibilityPasswordPolicy.MAX_LENGTH))
            require((action == "set") == (fresh != null))
            when (action) {
                "set" -> {
                    require(pkg == null && fresh != null && AccessibilityPasswordPolicy.validPassword(fresh))
                    AccessibilityPasswordStore.set(app, fresh, old)
                }
                "clear" -> {
                    require(pkg == null && old != null)
                    AccessibilityPasswordStore.clear(app, old)
                }
                else -> {
                    val (packages, enabled) = previous.change(action, pkg)
                    AccessibilityAutomationStore.setAllowedPackages(app, packages, old, enabled)
                }
            }
            return read(app)
        }
    }
}
