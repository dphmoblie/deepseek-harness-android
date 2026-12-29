package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRect
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Calendar
import java.util.TimeZone

/** 循环判定只保留降采样后的画面指纹，避免为每个候选周期常驻整帧像素。 */
private class FrameFingerprint(val width: Int, val height: Int, val samples: IntArray)
private data class LoopSignal(val cycle: List<String>, val repetitions: Int, val stable: Boolean)

/** 不依赖 Activity 的任务实例。每次试跑独立计数、锚点、动态覆写及截止时间。 */
internal class MaaPipelineEngine(
    private val plan: MaaPlan, private val host: WorkflowExecutionHost, private val control: WorkflowExecutionControl,
    private val flow: AutomationWorkflow, private val canvas: MaaCanvas, private val policy: JSONObject,
    private val root: File? = null, load: (String) -> WorkflowPixels? = host::template,
    private val guard: () -> Unit = {}, private val watchdog: () -> Boolean = { false },
    private val aiReady: () -> Boolean = { false }, private val stopApp: () -> Boolean = { false },
    private val report: (JSONObject) -> Unit = {},
) {
    private var visionUnavailable = false
    private val lastOcrMiss = mutableMapOf<String, String>()
    private val vision = MaaVision(load, ::checkAccess, { visionUnavailable = true }) { expected, seen ->
        val summary = "exp=${expected.joinToString("/").take(40)} seen=${seen.joinToString("|").take(80)}"
        if (lastOcrMiss.put(active, summary) != summary) {
            runCatching { android.util.Log.i("MaaAutomation", "event=OCR_MISS task=${plan.task} node=$active $summary") }
        }
    }
    private val session = canvas.session
    private val nodes = LinkedHashMap(plan.nodes)
    private val counts = mutableMapOf<String, Int>()
    private val hits = mutableMapOf<String, Int>()
    private val deadlines = mutableMapOf<String, Long>()
    private val boxes = mutableMapOf<String, OcrRect>()
    private val anchors = mutableMapOf<String, String>()
    private val back = ArrayDeque<String>()
    private var question = ""
    private var point: OcrRect? = null
    private var scans = 0
    private var active = plan.entry
    private val tracePath = ArrayList<String>()
    private val cycleFrames = LinkedHashMap<String, FrameFingerprint>()
    private fun JSONObject.explicitOnError() = edges("on_error").filter { it.destination() != "Default_on_error" }
    private fun checkAccess() { control.checkpoint(); guard() }
    private fun sleep(ms: Long) {
        var left = ms.coerceIn(0, 3_600_000)
        while (left > 0) {
            checkAccess()
            val step = minOf(200, left)
            if (!host.sleepInterruptible(step)) throw WorkflowCancelled()
            left -= step
        }
    }
    private fun emit(
        event: String,
        candidates: List<String> = emptyList(),
        hit: MaaHit? = null,
        tier: String = "",
        extra: JSONObject? = null,
    ) {
        val node = nodes[active] ?: JSONObject()
        val data = canvas.telemetry().put("event", event).put("node", active).put("focus", node.focusText())
            .put("candidates", JSONArray(candidates.take(64))).put("depth", back.size).put("tier", tier)
        if (hit != null) {
            data.put("algorithm", node.algo("recognition")).put("score", hit.score).put("ocrHit", hit.text.isNotEmpty())
                .put("roi", JSONArray(canvas.normalized(hit.roi))).put("box", JSONArray(canvas.normalized(hit.box)))
            point?.let { data.put("click", JSONArray(listOf(it.centerX.toDouble()/canvas.w, it.centerY.toDouble()/canvas.h))) }
        }
        extra?.let { fields ->
            for (key in fields.keys()) data.put(key, fields.get(key))
        }
        report(data)
    }
    private fun reset(map: MutableMap<String, Int>, p: JSONObject) {
        val names = p.namesOf("node_name").filter(String::isNotBlank)
        if (names.isEmpty()) map.clear() else names.forEach(map::remove)
    }
    private fun recognize(name: String, node: JSONObject, frame: WorkflowSample, depth: Int = 0): MaaHit? {
        if (depth > 16 || ++scans > 2048) return null
        val type = node.algo("recognition")
        val p = node.params("recognition")
        val area = canvas.rect(p.opt("roi"), p.optJSONArray("roi_offset"), boxes, canvas.full) ?: return null
        fun sub(value: Any): MaaHit? {
            val child = when (value) {
                is String -> nodes[value] ?: return null
                is JSONObject -> if (value.has("recognition")) value else workflowJson("recognition" to value)
                else -> return null
            }
            val hit = recognize(if (value is String) value else name, child, frame, depth+1)
            // MaaFramework（v5.7 And/Or 节点名引用）会把子识别命中的框记在该节点名下，
            // 后续 roi: "<节点名>" 才能引用它（MR3A 的「C级悬赏奖册已购买」等节点依赖这一点）。
            if (value is String && hit != null) boxes[value] = hit.box
            return hit
        }
        val beforeUnavailable = visionUnavailable
        val match = if (type == "Custom") {
            val param = p.obj("custom_recognition_param")
            val default = MaaHit(area)
            when (p.optString("custom_recognition")) {
                "Count" -> {
                    val n = counts[name] ?: 0
                    if (n >= param.optInt("target", Int.MAX_VALUE)) null else
                        (if (param.has("recognition")) sub(param.get("recognition")) else default)?.also { counts[name] = n+1 }
                }
                "ResetCount" -> default.also { reset(counts, param) }
                "IsTargetWeekday", "TimeBefore", "TimeAfter" -> {
                    val now = Calendar.getInstance(TimeZone.getTimeZone(param.optString("timezone", "Asia/Shanghai")))
                    val time = param.optString("time").split(':')
                    val target = (time.firstOrNull()?.toIntOrNull() ?: param.optInt("hour"))*60 + (time.getOrNull(1)?.toIntOrNull() ?: param.optInt("minute"))
                    val current = now[Calendar.HOUR_OF_DAY]*60 + now[Calendar.MINUTE]
                    val day = (now[Calendar.DAY_OF_WEEK]+5)%7
                    val weekday = param.opt("weekday")
                    default.takeIf { when (p.optString("custom_recognition")) {
                        "TimeAfter" -> current >= target
                        "TimeBefore" -> current < target
                        else -> weekday == day || weekday == (day+1).toString() || weekday == "周${"一二三四五六日"[day]}" || weekday == "星期${"一二三四五六日"[day]}"
                    } }
                }
                "LoopDeadlineExpired" -> default.takeIf { host.nowMs() >= (deadlines[param.optString("scope")] ?: Long.MAX_VALUE) }
                "OcrConsistency" -> {
                    fun line(key: String) = canvas.rect(param.opt(key), null, boxes, null)?.let { region ->
                        val res = frame.ocrIn(region)
                        if (!res.ok) { visionUnavailable = true; return@let null }
                        res.blocks.firstOrNull { region.contains(it.bounds.centerX, it.bounds.centerY) }
                    }
                    val a = line("roi_a"); val b = line("roi_b")
                    if (a == null || b == null || similarity(a.text, b.text) < (if (param.optBoolean("strict")) 1.0 else param.optDouble("threshold", .8))) null
                    else MaaHit(if (param.optString("return_box") == "b") b.bounds else a.bounds)
                }
                "LandladyQaAnswer" -> {
                    question = sub(param.optString("question_recognition"))?.text.orEmpty().take(240)
                    val answer = answer(param) ?: return null
                    val options = sub(param.optString("options_recognition")) ?: return null
                    val candidates = frame.ocrIn(options.roi).let { res ->
                        if (!res.ok) { visionUnavailable = true; return null }
                        res.blocks
                    }
                    candidates.maxByOrNull { similarity(it.text, answer) }?.takeIf { similarity(it.text,answer) >= param.optDouble("min_answer_ratio", .78) }?.let { MaaHit(it.bounds) }
                }
                else -> null
            }
        } else vision.match(type,p,frame,canvas,area,::sub)
        if (match == null && visionUnavailable != beforeUnavailable) return null
        return if (node.optBoolean("inverse")) { if (match == null) MaaHit(area) else null } else match
    }
    private fun similarity(a: String, b: String): Double {
        val x = a.filterNot(Char::isWhitespace).take(240); val y = b.filterNot(Char::isWhitespace).take(240)
        if (x.isEmpty() || y.isEmpty()) return 0.0
        val d = IntArray(y.length+1) { it }
        x.forEachIndexed { i, c ->
            var prev = d[0]; d[0] = i+1
            y.forEachIndexed { j, ch ->
                val n = minOf(d[j]+1, d[j+1]+1, prev + if (ch == c) 0 else 1)
                prev = d[j+1]; d[j+1] = n
            }
        }
        return 1.0-d.last().toDouble()/maxOf(x.length,y.length)
    }
    private fun answer(p: JSONObject): String? {
        if (question.isBlank() || root == null) return null
        val db = p.optString("db_path")
        if (!db.startsWith("resource/data/") || !db.endsWith(".json")) return null
        val file = MaaResourcePackageStore.relative(root, db)
        val extra = learned()
        if (extra.has(question)) return extra.optString(question)
        if (!file.isFile) return null
        val items = JSONArray(file.readText().removePrefix("\uFEFF")).many().filterIsInstance<JSONObject>()
        return items.maxByOrNull { similarity(it.optString("问题"),question) }?.takeIf {
            similarity(it.optString("问题"),question) >= p.optDouble("min_question_ratio",.85)
        }?.optString("答案")
    }
    private fun learned() = File(root,"learned.json").takeIf(File::isFile)?.let { JSONObject(it.readText()) } ?: JSONObject()
    private fun waitFields(start: Long, deadline: Long, timeout: Long, attempt: Int, attempts: Int): JSONObject {
        val now = host.nowMs()
        return workflowJson(
            "waitElapsedMs" to (now - start).coerceAtLeast(0),
            "waitRemainingMs" to (deadline - now).coerceAtLeast(0),
            "waitTimeoutMs" to timeout,
            "waitAttempt" to attempt,
            "waitAttempts" to attempts,
        )
    }
    private fun fingerprint(pixels: WorkflowPixels): FrameFingerprint {
        val step = maxOf(1, pixels.pixels.size / 4096)
        val count = (pixels.pixels.size + step - 1) / step
        return FrameFingerprint(pixels.width, pixels.height, IntArray(count) { pixels.pixels[it * step] })
    }
    private fun captureFingerprint(): FrameFingerprint? =
        host.sample(session, 500).use { sample -> sample.pixels?.let(::fingerprint) }
    private fun sameFrame(a: FrameFingerprint, b: FrameFingerprint, threshold: Double = 0.96): Boolean {
        if (a.width != b.width || a.height != b.height || a.samples.size != b.samples.size) return false
        var changed = 0
        for (i in a.samples.indices) {
            val x = a.samples[i]; val y = b.samples[i]
            val distance = kotlin.math.abs((x ushr 16 and 255) - (y ushr 16 and 255)) +
                kotlin.math.abs((x ushr 8 and 255) - (y ushr 8 and 255)) +
                kotlin.math.abs((x and 255) - (y and 255))
            if (distance > 48) changed++
        }
        return a.samples.isNotEmpty() && (a.samples.size - changed).toDouble() / a.samples.size >= threshold
    }
    private fun boundedRepeats(id: String): Boolean {
        val node = nodes[id] ?: return false
        if (node.has("max_hit")) return true
        return node.custom("recognition") == "Count" &&
            node.params("recognition").optJSONObject("custom_recognition_param")?.has("target") == true
    }
    /**
     * 跨节点循环检测：命中序列末尾出现 A→B→A、A→B→C→A 等重复周期时，按周期长度、
     * 重复次数与画面是否停滞分级判定。显式 max_hit 或 Count 计数节点已经被配置限次，不参与误判。
     */
    private fun detectLoop(): LoopSignal? {
        if (tracePath.size < 2) return null
        val maxPeriod = minOf(8, tracePath.size / 2)
        for (period in 1..maxPeriod) {
            val tail = tracePath.size - period
            var repetitions = 1
            while (tail - repetitions * period >= 0) {
                var same = true
                val previous = tail - repetitions * period
                for (i in 0 until period) {
                    if (tracePath[previous + i] != tracePath[tail + i]) { same = false; break }
                }
                if (!same) break
                repetitions++
            }
            if (repetitions < 2) continue
            val cycle = tracePath.subList(tail, tracePath.size).toList()
            // 周期里只要有一个节点被 max_hit 或 Count 显式限次，这个周期本身就有界，交给配置语义收口。
            if (cycle.any(::boundedRepeats)) continue
            val signature = cycle.joinToString("\u0000")
            val current = captureFingerprint()
            val baseline = cycleFrames[signature]
            val stable = baseline != null && current != null && sameFrame(baseline, current)
            if (baseline == null && current != null) {
                if (cycleFrames.size >= 4) cycleFrames.remove(cycleFrames.keys.first())
                cycleFrames[signature] = current
            }
            val stableThreshold = if (period >= 2) 3 else 6
            val hardThreshold = if (period >= 2) 6 else 12
            if ((stable && repetitions >= stableThreshold) || repetitions >= hardThreshold) {
                return LoopSignal(cycle, repetitions, stable)
            }
        }
        return null
    }
    /**
     * 收尾语义优先级：显式失败 > 显式成功 > 显式跳过 > 警告/未验证 > 资源包惯用的「完成/结束」收尾节点。
     * 后者是 MAA 资源里常见的无 focus 终态（如「领取奖励结束」），不能误当成未验证。
     */
    private fun outcomeVerdict(id: String, focus: String): String? {
        return when {
            focus.contains("任务出错") || focus.contains("❌") || id.contains("任务出错") -> "failed"
            focus.contains("任务完成") || focus.contains("✅") -> "completed"
            focus.contains("跳过") || focus.contains("未开启") || focus.contains("非周末") ||
                focus.contains("当前不为") -> "skipped"
            focus.contains("⚠️") -> "unverified"
            focus.contains("失败") -> "failed"
            focus.contains("停止任务") || focus.contains("未知") -> "unverified"
            id.endsWith("结束") || (id.endsWith("完成") && !id.endsWith("未完成")) ||
                id.contains("主页面检测") -> "completed"
            else -> null
        }
    }
    /** StopTask 是显式收尾；无成功/失败提示时沿用 MAA 的完成语义。普通死路没有确认标记，一律记为未验证。 */
    private fun terminalResult(id: String, node: JSONObject, explicitStop: Boolean): WorkflowExecutionResult {
        val focus = node.focusText()
        return when (outcomeVerdict(id, focus)) {
            "failed" -> {
                emit("TASK_ERROR", tier = "L2")
                WorkflowExecutionResult("failed", "MAA_TASK_ERROR", focus.ifBlank { "任务在错误出口结束" })
            }
            "completed" -> WorkflowExecutionResult("completed")
            "skipped" -> {
                emit("TASK_SKIPPED", tier = "L2")
                WorkflowExecutionResult("skipped", "MAA_TASK_SKIPPED", focus)
            }
            "unverified" -> {
                emit("TASK_UNVERIFIED", tier = "L2")
                WorkflowExecutionResult("unverified", "MAA_TASK_UNVERIFIED", focus)
            }
            else -> if (explicitStop) WorkflowExecutionResult("completed")
            else {
                emit("TASK_UNVERIFIED", tier = "L2")
                WorkflowExecutionResult("unverified", "MAA_UNVERIFIED_END", "任务在节点 $id 自然结束，未找到成功或失败收尾标记")
            }
        }
    }
    private fun target(p: JSONObject, key: String, hit: MaaHit) = canvas.rect(p.opt(key), p.optJSONArray("${key}_offset"), boxes, hit.box, true)
    private fun action(node: JSONObject, hit: MaaHit): Boolean {
        checkAccess()
        val p = node.params("action")
        val duration = p.optInt("duration", 500).coerceIn(10, 10000)
        fun tap(box: OcrRect): Boolean {
            checkAccess(); point = box
            return host.injectTap(session,box.centerX,box.centerY)
        }
        return when (node.algo("action")) {
            "DoNothing", "StopTask" -> true
            "Click" -> target(p,"target",hit)?.let(::tap) == true
            "LongPress" -> target(p,"target",hit)?.let { point = it; host.injectLongPress(session,it.centerX,it.centerY,duration) } == true
            "Swipe" -> {
                val start = target(p, "begin", hit) ?: return false
                val rawEnd = p.opt("end")
                val endEntry = if (rawEnd is JSONArray && rawEnd.length() > 0 && rawEnd.opt(0) is JSONArray) {
                    rawEnd.opt(rawEnd.length() - 1)
                } else {
                    rawEnd
                }
                val rawEndOffset = p.optJSONArray("end_offset")
                val endOffset = if (rawEndOffset != null && rawEndOffset.length() > 0 && rawEndOffset.opt(0) is JSONArray) {
                    rawEndOffset.optJSONArray(rawEndOffset.length() - 1)
                } else {
                    rawEndOffset
                }
                val end = canvas.rect(endEntry, endOffset, boxes, hit.box, true) ?: return false
                point = start
                host.injectSwipe(session, start.centerX, start.centerY, end.centerX, end.centerY, duration)
            }
            "InputText" -> p.optString("input_text").takeIf { it.length in 1..512 && it.none(Char::isISOControl) }?.let { host.injectText(session,it,false) } == true
            "StartApp", "StopApp" -> {
                // 包内容不能扩展用户确认的目标范围；多渠道包列表里的非当前包 StopApp 按安全空操作跳过。
                val requested = p.optString("package", flow.packageName)
                if (requested != flow.packageName) {
                    if (node.algo("action") == "StopApp") {
                        runCatching {
                            android.util.Log.i("MaaAutomation", "event=SKIP_OTHER_CHANNEL_STOP task=${plan.task} node=$active pkg=$requested")
                        }
                        return true
                    }
                    return false
                }
                if (node.algo("action") == "StartApp") host.launchApp(session, flow.packageName, null) else stopApp()
            }
            "Custom" -> {
                val param = p.obj("custom_action_param")
                when (p.optString("custom_action")) {
                    "ResetCount" -> reset(counts, param)
                    "ClearMaxHit" -> reset(hits, param)
                    "EnableNode", "DisableNode" -> for (name in param.namesOf("node_name")) {
                        val n = nodes[name] ?: continue
                        nodes[name] = n.overlay(workflowJson("enabled" to (p.optString("custom_action") == "EnableNode")))
                    }
                    "NodeOverride" -> param.fields().forEach { id -> nodes[id]?.let { nodes[id] = it.patchNode(param.getJSONObject(id)) } }
                    "LoopDeadlineArm" -> deadlines[param.optString("scope")] = host.nowMs() + param.optLong("duration_ms").coerceIn(0,86400000)
                    "ClickFilteredResults" -> for (b in hit.filtered.take(64)) { if (!tap(b)) return false; sleep(param.optLong("delay_ms",100)) }
                    "LandladyQaLearnAnswer" -> {
                        if (root == null || question.isBlank()) return false
                        val area = canvas.rect(null,param.optJSONArray("target_offset"),boxes,hit.box) ?: return false
                        val text = host.sample(session,2000).use { it.ocrIn(area).blocks.firstOrNull()?.text }.orEmpty()
                        if (text.length !in 1..160) return false
                        val data = learned(); if (data.length() >= 2000) return false
                        MaaResourcePackageStore.atomic(File(root,"learned.json"),data.put(question,text).toString())
                    }
                    "fight" -> {
                        // 对齐 G:\maa\MR3A_UI\agent\custom\action\fight.py 的 5 档开大连点模式与延迟。
                        val rawMode = param.opt("mode")
                        val mode = when (rawMode) {
                            is Number -> rawMode.toInt().takeIf { it in 0..4 } ?: 0
                            is String -> rawMode.trim().toIntOrNull()?.takeIf { it in 0..4 } ?: 0
                            else -> 0
                        }
                        fun clickAt(x: Int, y: Int, delayMs: Long): Boolean {
                            val box = canvas.rect(JSONArray(listOf(x, y)), null, boxes, null, true) ?: return false
                            if (!tap(box)) return false
                            if (delayMs > 0) sleep(delayMs)
                            return true
                        }
                        when (mode) {
                            0 -> repeat(40) { if (!clickAt(80, 360, 100) || !clickAt(180, 260, 100)) return false }
                            1 -> repeat(50) { if (!clickAt(80, 360, 200)) return false }
                            2 -> repeat(25) { if (!clickAt(80, 360, 100) || !clickAt(180, 260, 100)) return false }
                            3 -> {
                                if (!clickAt(80, 360, 200)) return false
                                repeat(25) { if (!clickAt(210, 350, 200)) return false }
                            }
                            4 -> {
                                val rounds = param.optInt("rounds", 16).coerceIn(1, 64)
                                val ultNodes = listOf("识别到极刃血影大招", "极刃血影大招狂刃", "极刃血影大招轮斩")
                                repeat(rounds) {
                                    checkAccess()
                                    host.sample(session, 1500).use { frame ->
                                        if (frame.pixels == null) { sleep(10); return@repeat }
                                        for (id in ultNodes) {
                                            val ult = nodes[id] ?: continue
                                            val ultHit = recognize(id, ult, frame) ?: continue
                                            if (!tap(ultHit.box)) return false
                                            sleep(50)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    else -> return false
                }
                true
            }
            else -> false
        }
    }
    private fun stable(setting: Any?): Boolean {
        val interval = ((setting as? Number)?.toLong() ?: (setting as? JSONObject)?.optLong("time") ?: 0).coerceIn(0,10000)
        if (interval == 0L) return true
        val threshold = ((setting as? JSONObject)?.optDouble("threshold", 0.95) ?: 0.95)
            .takeIf { it.isFinite() }?.coerceIn(0.0, 1.0) ?: 0.95
        val end = host.nowMs() + ((setting as? JSONObject)?.optLong("timeout", 20000) ?: 20000).coerceIn(interval,30000)
        var since = host.nowMs()
        var previous: WorkflowPixels? = null
        while (host.nowMs() < end) {
            val next = host.sample(session, 1500).use { it.pixels }
            if (next != null) {
                val prev = previous
                if (prev == null || !WorkflowTemplateMatcher.stable(prev, next, threshold)) {
                    since = host.nowMs()
                }
                if (host.nowMs() - since >= interval) return true
                previous = next
            }
            sleep(minOf(100, interval))
        }
        runCatching {
            android.util.Log.i("MaaAutomation", "event=WAIT_FREEZES_TIMEOUT task=${plan.task} node=$active interval=$interval threshold=$threshold")
        }
        return true
    }
    private data class Candidate(val id: String, val jump: Boolean, val hit: MaaHit, val external: Boolean)
    private fun scan(edges: List<String>, budget: Long, rate: Long, progress: ((Long) -> Unit)? = null): Candidate? {
        val start = host.nowMs()
        val end = start + budget.coerceIn(0,3600000)
        val clampedRate = rate.coerceIn(0, 5000)
        var lastProgress = start
        do {
            val tickStart = host.nowMs()
            checkAccess(); scans = 0; visionUnavailable = false
            host.sample(session, 3500).use { frame ->
                for (edge in edges) {
                    val id = if (edge.contains("[Anchor]")) anchors[edge.destination()] ?: continue else edge.destination()
                    val n = nodes[id] ?: continue
                    if (!n.optBoolean("enabled",n.optBoolean("enable",true)) || (hits[id] ?: 0) >= n.optInt("max_hit",Int.MAX_VALUE)) continue
                    val unsupported = MaaPrimitives.external(n)
                    // 本帧一旦遇到空帧/OCR 不可用，禁止继续穿透到后续无条件 DirectHit 分支，等待下一轮重扫。
                    if (visionUnavailable && !unsupported && n.algo("recognition") == "DirectHit") {
                        runCatching {
                            android.util.Log.i("MaaAutomation", "event=FRAME_RETRY task=${plan.task} node=$active skippedDirect=$id")
                        }
                        break
                    }
                    val hit = if (unsupported && n.custom("recognition") != null) MaaHit(canvas.full) else recognize(id,n,frame) ?: continue
                    return Candidate(id,edge.startsWith("[JumpBack]"),hit,unsupported)
                }
            }
            if (host.nowMs() >= end) break
            // 对齐 MaaFramework rate_limit 口径：按本轮开始到下一轮开始的间隔限频，默认 1000ms，显式 0 保留为 0。
            val wait = (clampedRate - (host.nowMs() - tickStart)).coerceAtLeast(0L)
            if (wait > 0L) sleep(minOf(wait, (end - host.nowMs()).coerceAtLeast(0L)))
            if (progress != null && host.nowMs() - lastProgress >= 1000L) {
                lastProgress = host.nowMs()
                progress(host.nowMs())
            }
        } while (true)
        return null
    }
    fun matchesEntry() = scan(listOf(plan.entry),0,0) != null
    private fun recover(edges: List<String>, external: Boolean): Candidate? {
        val strategy = if (external) policy.optString("external","skip") else policy.optString("failure","pause")
        emit(if (external) "EXTERNAL_UNSUPPORTED" else "NODE_FAILED", edges, tier="L2")
        if (external && strategy == "skip" || !external && strategy in setOf("skip","restart","stop")) return null
        if (strategy == "ai" && aiReady() && edges.isNotEmpty()) {
            val recovery = control.waitForAi(active,edges.map { it.destination() },flow)
            try {
                val deadline = host.nowMs()+120000
                while (host.nowMs() < deadline && aiReady()) {
                    checkAccess()
                    recovery.beginScan()?.let { generation ->
                        val match = scan(edges,0,0)
                        if (recovery.completeScan(generation,match != null)) return match
                        if (generation >= recovery.limit) return@let
                    }
                    if (recovery.used >= recovery.limit) break
                    sleep(250)
                }
            } finally { control.finishRecovery() }
        }
        control.pause(); emit("MANUAL_PAUSE",edges,tier="L2"); checkAccess()
        return scan(edges,0,0)
    }
    fun run(): WorkflowExecutionResult {
        resetRunState()
        var edges = listOf(plan.entry)
        var source = nodes.getValue(active)
        var errorRoute = false
        val skipped = mutableSetOf<String>()
        fun failed(reason: String, message: String = "自动化任务未完成") = WorkflowExecutionResult("failed",reason,message)
        for (iteration in 0 until 20000) {
            if (edges.isEmpty()) {
                if (back.isEmpty()) return terminalResult(active, nodes[active] ?: JSONObject(), explicitStop = false)
                active = back.removeLast(); source = nodes.getValue(active); edges = routes(source); continue
            }
            emit("SCAN",edges)
            var selected: Candidate? = null
            val onError = source.edges("on_error")
            val hasExplicitError = source.explicitOnError().isNotEmpty()
            // 源逻辑显式定义了 on_error 时按其 timeout 立即走兜底；策略 retries 只切分同一个等待预算，不再把超时放大数倍。
            val retries = when {
                source.has("retries") -> source.optInt("retries", 0)
                hasExplicitError -> 0
                else -> policy.optInt("retries", 0)
            }.coerceIn(0, 5)
            val timeout = source.optLong("timeout", 20000).coerceIn(0, 3_600_000)
            val usable = edges.any(::usableCandidate)
            if (usable) {
                val waitStart = host.nowMs()
                val waitDeadline = waitStart + timeout
                val attempts = retries + 1
                for (attempt in 1..attempts) {
                    // 每轮只拿剩余预算的均分，节点 timeout 是整个等待的总上限，所有重试都包含在内。
                    val left = attempts - attempt + 1
                    val remaining = (waitDeadline - host.nowMs()).coerceAtLeast(0)
                    val budget = remaining / left
                    emit("WAIT", edges, extra = waitFields(waitStart, waitDeadline, timeout, attempt, attempts))
                    selected = scan(edges, budget, source.optLong("rate_limit", 1000)) {
                        emit("WAIT", edges, extra = waitFields(waitStart, waitDeadline, timeout, attempt, attempts))
                    }
                    if (selected != null) break
                    if (attempt < attempts) {
                        emit("RETRY", edges, tier = "L1", extra = waitFields(waitStart, waitDeadline, timeout, attempt, attempts))
                        val pause = minOf(350L, (waitDeadline - host.nowMs()).coerceAtLeast(0))
                        if (pause > 0) sleep(pause)
                    }
                }
                if (selected == null && watchdog()) {
                    emit("WATCHDOG_RESCAN", edges, tier = "L1")
                    selected = scan(edges, 0, 0)
                    emit("WATCHDOG_RESULT", edges, tier = "L1", extra = workflowJson("recovered" to (selected != null)))
                }
            }
            if (selected == null) {
                val canFollowError = !errorRoute && onError.isNotEmpty() && (hasExplicitError || back.isNotEmpty())
                if (canFollowError) {
                    runCatching {
                        android.util.Log.i("MaaAutomation", "event=ON_ERROR task=${plan.task} node=$active targets=${onError.joinToString(",")}")
                    }
                    edges = onError
                    errorRoute = true
                    continue
                }
                selected = recover(edges, false) ?: return failed("MAA_TIMEOUT")
            }
            val match = selected
            if (match.jump) {
                if (back.size >= 64) return failed("MAA_STACK_LIMIT")
                back.addLast(active)
            }
            active = match.id; source = nodes.getValue(active); point = null
            if (match.external) {
                if (!skipped.add(active)) return failed("MAA_EXTERNAL_LOOP")
                val downstream = routes(source)
                val recovered = recover(downstream,true)
                edges = recovered?.let { listOf(it.id) } ?: downstream
                continue
            }
            boxes[active] = match.hit.box
            source.namesOf("anchor").forEach { anchors[it] = active }
            hits[active] = (hits[active] ?: 0)+1
            tracePath.add(active)
            if (tracePath.size > 128) tracePath.removeAt(0)
            var ok = stable(source.opt("pre_wait_freezes"))
            val mutatingAction = source.algo("action") in setOf("Click", "LongPress", "Swipe", "InputText", "StartApp")
            val defaultPostDelay = if (mutatingAction) 450L else 200L
            val postDelay = if (source.has("post_delay")) source.optLong("post_delay", defaultPostDelay) else defaultPostDelay
            if (ok) {
                sleep(source.optLong("pre_delay",200))
                for (i in 0 until source.optInt("repeat",1).coerceIn(1,100)) {
                    if (i > 0) {
                        if (source.has("repeat_wait_freezes")) stable(source.opt("repeat_wait_freezes"))
                        sleep(source.optLong("repeat_delay",0))
                    }
                    ok = action(source,match.hit)
                }
                if (ok) ok = stable(source.opt("post_wait_freezes"))
                sleep(postDelay)
            }
            emit(if (ok) "HIT" else "ACTION_FAILED", hit=match.hit)
            runCatching {
                android.util.Log.i(
                    "MaaAutomation",
                    "event=${if (ok) "HIT" else "ACTION_FAILED"} task=${plan.entry} node=$active algo=${source.algo("recognition")} score=${"%.3f".format(match.hit.score)} pt=${point?.centerX ?: -1},${point?.centerY ?: -1}",
                )
            }
            if (ok && source.algo("action") == "StopTask") return terminalResult(active, source, explicitStop = true)
            if (back.isEmpty() && outcomeVerdict(active, source.focusText()) == "failed" && routes(source).isEmpty()) {
                return terminalResult(active, source, explicitStop = false)
            }
            val loop = detectLoop()
            if (loop != null) {
                emit("LOOP_DETECTED", loop.cycle, hit = match.hit, tier = "L1", extra = workflowJson(
                    "repetitions" to loop.repetitions,
                    "stable" to loop.stable,
                    "cycle" to JSONArray(loop.cycle),
                ))
                runCatching {
                    android.util.Log.i(
                        "MaaAutomation",
                        "event=LOOP_DETECTED task=${plan.task} path=${loop.cycle.joinToString(">")} repetitions=${loop.repetitions} stable=${loop.stable}",
                    )
                }
                return failed(
                    "MAA_LOOP_DETECTED",
                    "检测到重复路径（重复 ${loop.repetitions} 次）：${loop.cycle.joinToString(" → ")}",
                )
            }
            errorRoute = !ok
            source = nodes.getValue(active)
            val nextError = if (source.explicitOnError().isNotEmpty() || back.isNotEmpty()) source.edges("on_error") else emptyList()
            edges = if (ok) routes(source) else nextError
            if (!ok && edges.isEmpty()) edges = recover(routes(source),false)?.let { listOf(it.id) } ?: return failed("MAA_ACTION_FAILED")
        }
        return failed("MAA_STEP_LIMIT")
    }
    private fun routes(n: JSONObject) = n.edges("next") + n.edges("interrupt").map { "[JumpBack]$it" }
    private fun usableCandidate(edge: String): Boolean {
        val id = if (edge.contains("[Anchor]")) anchors[edge.destination()] ?: return false else edge.destination()
        val node = nodes[id] ?: return false
        if (!node.optBoolean("enabled", node.optBoolean("enable", true))) return false
        return (hits[id] ?: 0) < node.optInt("max_hit", Int.MAX_VALUE)
    }
    /** 同一引擎对象重试（应用重启后重跑同一任务）时从干净的任务状态开始，不继承上一轮的命中、回跳栈和循环轨迹。 */
    private fun resetRunState() {
        nodes.clear(); nodes.putAll(plan.nodes)
        counts.clear(); hits.clear(); deadlines.clear(); boxes.clear(); anchors.clear()
        back.clear(); tracePath.clear(); cycleFrames.clear(); lastOcrMiss.clear()
        question = ""; point = null; scans = 0; visionUnavailable = false; active = plan.entry
    }
}
