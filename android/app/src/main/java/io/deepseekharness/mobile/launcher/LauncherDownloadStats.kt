package io.deepseekharness.mobile.launcher

/** 下载统计快照。 */
internal data class DownloadStats(val speed: Long, val elapsedSeconds: Long, val etaSeconds: Long?, val stalled: Boolean)

/** 纯内存下载统计；续传起始字节不计入速度。 */
internal class LauncherDownloadStats {
    private var baseMs = -1L; private var baseBytes = 0L
    private var lastMs = 0L; private var lastBytes = 0L
    private var knownTotal = 0L; private var progressMs = 0L
    private var speedMs = 0L; private var speedBytes = 0L
    private var smooth = 0.0; private var hasSpeed = false

    /** 重置基线与速度状态。 */
    private fun reset(t: Long, b: Long, total: Long) {
        baseMs = t; baseBytes = b; lastMs = t; lastBytes = b
        progressMs = t; speedMs = t; speedBytes = b
        smooth = 0.0; hasSpeed = false
        knownTotal = total
    }

    @Synchronized
    fun sample(now: Long, bytes: Long, total: Long): DownloadStats {
        val t = now.coerceAtLeast(0L)
        val b = bytes.coerceAtLeast(0L)
        val totalBytes = total.coerceAtLeast(0L)
        // 首次建立基线；字节/时钟回退或已知总量改变时重置。
        val totalChanged = totalBytes > 0L && knownTotal > 0L && totalBytes != knownTotal
        if (baseMs < 0L || t < lastMs || b < lastBytes || totalChanged) {
            reset(t, b, totalBytes)
            return DownloadStats(0L, 0L, if (totalBytes > 0L && b >= totalBytes) 0L else null, false)
        }
        val done = totalBytes > 0L && b >= totalBytes
        val grew = b > lastBytes
        if (grew) progressMs = t
        val stalled = !done && t - progressMs > STALL_MS
        if (stalled) {
            // 超过 10 秒无新增：速度归零。
            smooth = 0.0; hasSpeed = true; speedMs = t; speedBytes = b
        } else if (t - speedMs >= SMOOTH_MS && (hasSpeed || b > baseBytes) && (!done || grew)) {
            val dt = t - speedMs
            val instant = if (hasSpeed) {
                (b - speedBytes).toDouble() * 1000.0 / dt
            } else {
                val elapsed = t - baseMs // 首次有数据取基线以来的实际平均。
                if (elapsed > 0L) (b - baseBytes).toDouble() * 1000.0 / elapsed else 0.0
            }
            smooth = if (hasSpeed) smooth * 0.6 + instant * 0.4 else instant
            hasSpeed = true; speedMs = t; speedBytes = b
        }
        lastMs = t; lastBytes = b
        if (totalBytes > 0L) knownTotal = totalBytes
        val speed = if (stalled) 0L else smooth.toLong().coerceAtLeast(0L)
        val eta = when {
            done -> 0L
            stalled || totalBytes <= 0L || speed <= 0L -> null
            else -> (totalBytes - b) / speed + if ((totalBytes - b) % speed != 0L) 1L else 0L
        }
        return DownloadStats(speed, (t - baseMs) / 1000L, eta, stalled)
    }

    private companion object { const val SMOOTH_MS = 3_000L; const val STALL_MS = 10_000L }
}
