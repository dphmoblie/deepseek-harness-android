package io.deepseekharness.mobile.runtime

/** 只随一次启动请求传递。跳过的步骤不报 0，失败时保留已进入步骤的耗时。 */
class HarnessStartTimings internal constructor(private val elapsedMillis: () -> Long) {
    internal enum class Stage(val key: String) {
        VERSION("version_ms"), PLUGINS("plugins_ms"), PREFLIGHT("preflight_ms"), READY("ready_ms"),
    }

    private val durations = linkedMapOf<String, String>()
    internal val fields: Map<String, String> get() = durations

    internal fun <T> measure(stage: Stage, action: () -> T): T {
        val before = elapsedMillis()
        try {
            return action()
        } finally {
            // 失败复核、重试会再次进入同一阶段，保留整个请求的耗时。
            val previous = durations[stage.key]?.toLong() ?: 0L
            durations[stage.key] = (previous + (elapsedMillis() - before)).toString()
        }
    }
}

/** 版本切换等内部启动没有桥接计时，照常执行。 */
internal inline fun <T> HarnessStartTimings?.measureStage(stage: HarnessStartTimings.Stage, crossinline action: () -> T): T =
    if (this == null) action() else measure(stage) { action() }
