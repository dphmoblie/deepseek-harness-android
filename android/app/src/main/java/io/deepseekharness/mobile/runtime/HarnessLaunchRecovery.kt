package io.deepseekharness.mobile.runtime

/** 只处理启动进程自身的故障；插件事务、端口占用、用户停止均不能触发扫描或更换默认版本。 */
internal object HarnessLaunchRecovery {
    private val startupFailures = setOf(
        "HARNESS_PREFLIGHT_FAILED", "HARNESS_MODULE_MISSING", "HARNESS_NATIVE_MODULE_FAILED",
        "HARNESS_EXITED",
    )
    private val brokenPackage = setOf(
        "HARNESS_PACKAGE_INVALID", "HARNESS_INTEGRITY_INVALID", "HARNESS_ABI_MISMATCH",
    )

    fun requireCurrent(cancelled: () -> Boolean) {
        if (cancelled()) throw RuntimeFailure(RuntimeSupervisor.START_CANCELLED_CODE, "Harness 启动已取消")
    }

    /** 切换事务自己恢复 previous；仅普通冷启允许在确认包已坏时回到内置。 */
    fun checkOrFallback(cancelled: () -> Boolean, fallback: (() -> Unit)?, check: () -> Unit) {
        requireCurrent(cancelled)
        try {
            check()
        } catch (failure: RuntimeFailure) {
            requireCurrent(cancelled)
            if (fallback == null || failure.code !in brokenPackage) throw failure
            fallback()
        }
    }

    fun <T> launch(
        selected: String,
        cancelled: () -> Boolean,
        verifyAndRepair: () -> Unit,
        fallback: (() -> Unit)? = null,
        start: () -> T,
    ): T {
        fun attempt(): T {
            requireCurrent(cancelled)
            // 用户停止时 supervisor 也可能正常返回空闲快照，不能将其上报为成功。
            return start().also { requireCurrent(cancelled) }
        }
        try {
            return attempt()
        } catch (failure: RuntimeFailure) {
            // 宿主创建进程失败、超时或缺少鉴权入口均不能证明 npm 树有问题。
            if (selected == HarnessVersions.BUNDLED || failure.code !in startupFailures) throw failure
        }
        checkOrFallback(cancelled, fallback, verifyAndRepair)
        // 第二次失败直接上报，不递归、不循环校验。
        return attempt()
    }
}
