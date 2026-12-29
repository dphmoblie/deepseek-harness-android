package io.deepseekharness.mobile.accessibility

import com.google.re2j.Pattern
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.ArrayDeque

internal fun Any?.many(): List<Any> = when (this) {
    null, JSONObject.NULL -> emptyList()
    is JSONArray -> List(length()) { get(it) }
    else -> listOf(this)
}
internal fun JSONObject.namesOf(key: String) = opt(key).many().map { it as String }
internal fun JSONObject.objects(key: String) = opt(key).many().map { it as JSONObject }
internal fun JSONObject.fields() = keys().asSequence().toList()
internal fun JSONObject.obj(key: String) = optJSONObject(key) ?: JSONObject()
internal fun JSONObject.algo(key: String) = optJSONObject(key)?.optString("type") ?: optString(key, if (key == "action") "DoNothing" else "DirectHit")
internal fun JSONObject.params(key: String) = optJSONObject(key)?.obj("param") ?: this
internal fun JSONObject.custom(key: String) = if (algo(key) == "Custom") params(key).optString("custom_$key") else null
internal fun JSONObject.edges(key: String) = opt(key).many().map {
    if (it is JSONObject) (if (it.optBoolean("jump_back")) "[JumpBack]" else "") +
        (if (it.optBoolean("anchor")) "[Anchor]" else "") + it.getString("name") else it as String
}
internal fun String.destination() = removePrefix("[JumpBack]").removePrefix("[Anchor]")
internal fun JSONObject.focusText(): String = (optJSONObject("focus")?.let { it.fields().firstOrNull()?.let(it::optString) }
    ?: optString("focus")).take(120).replace(Regex("[\\p{Cntrl}]"), " ")

/** 对象逐层合并，数组整体替换。复用未改动的子树，避免为每个任务复制整张图。 */
internal fun JSONObject.overlay(patch: JSONObject): JSONObject {
    val copy = JSONObject()
    fields().forEach { copy.put(it, get(it)) }
    for (key in patch.fields()) {
        val prior = optJSONObject(key)
        val incoming = patch.get(key)
        copy.put(key, if (prior != null && incoming is JSONObject) prior.overlay(incoming) else incoming)
    }
    return copy
}

// 兼容 v2 节点使用旧式扁平参数覆写的资源包。
internal fun JSONObject.patchNode(patch: JSONObject): JSONObject {
    val normalized = JSONObject().overlay(patch)
    if (patch.has("enable")) normalized.put("enabled", patch.getBoolean("enable"))
    for (kind in listOf("recognition", "action")) {
        if (optJSONObject(kind) == null || patch.opt(kind) is String) continue
        val extra = JSONObject()
        val keys = if (kind == "action") listOf("target", "target_offset", "begin", "end", "package", "input_text", "duration", "custom_action_param")
            else listOf("roi", "roi_offset", "expected", "replace", "threshold", "template", "green_mask", "order_by", "index", "lower", "upper", "count", "method", "custom_recognition_param")
        keys.filter(patch::has).forEach { extra.put(it, normalized.remove(it)) }
        if (extra.length() > 0) normalized.put(kind, normalized.obj(kind).overlay(workflowJson("param" to extra)))
    }
    return overlay(normalized)
}

internal object MaaPrimitives {
    val recognition = setOf("Count", "ResetCount", "IsTargetWeekday", "TimeBefore", "TimeAfter", "LoopDeadlineExpired", "OcrConsistency", "LandladyQaAnswer")
    val action = setOf("ResetCount", "EnableNode", "DisableNode", "NodeOverride", "ClearMaxHit", "LoopDeadlineArm", "ClickFilteredResults", "LandladyQaLearnAnswer", "fight")
    fun external(node: JSONObject) = node.custom("recognition")?.let { it !in recognition } == true ||
        node.custom("action")?.let { it !in action } == true
}

internal data class MaaPlan(val task: String, val entry: String, val nodes: Map<String, JSONObject>,
    val original: Map<String, JSONObject>, val sources: Map<String, List<String>>, val active: List<String>) {
    fun reachable(): List<String> {
        val queue = ArrayDeque<String>().apply { add(entry) }
        val seen = linkedSetOf<String>()
        val anchors = nodes.entries.flatMap { (id, node) -> node.namesOf("anchor").map { it to id } }.groupBy({ it.first }, { it.second })
        while (queue.isNotEmpty()) {
            val name = queue.removeFirst()
            if (!seen.add(name)) continue
            val n = nodes[name] ?: continue
            for (edge in listOf("next", "interrupt", "on_error").flatMap(n::edges)) {
                if (edge.contains("[Anchor]")) queue.addAll(anchors[edge.destination()].orEmpty())
                else if (edge.destination() in nodes) queue.add(edge.destination())
            }
            val p = n.params("recognition")
            for (key in listOf("all_of", "any_of")) p.opt(key).many().filterIsInstance<String>().filter(nodes::containsKey).forEach(queue::add)
        }
        return seen.toList()
    }
    fun graph() = JSONArray(reachable().map { id ->
        val node = nodes.getValue(id)
        val external = MaaPrimitives.external(node)
        workflowJson("id" to id, "node" to node, "recognition" to node.algo("recognition"), "action" to node.algo("action"),
            "focus" to node.focusText(), "next" to JSONArray(node.edges("next")), "interrupt" to JSONArray(node.edges("interrupt")),
            "on_error" to JSONArray(node.edges("on_error")), "custom" to (node.custom("recognition") ?: node.custom("action")),
            "externalCustom" to external, "support" to if (external) "external_unsupported" else "builtin",
            "sources" to JSONArray(sources[id].orEmpty()), "original" to original[id]?.takeIf { id in sources })
    })
}

internal data class MaaNodeStats(val builtinNodes: Int, val externalNodes: Int, val externalIds: List<String>)

internal class MaaPipelineParser(val root: File) {
    val manifest = read(File(root, "interface.json"))
    val tasks = linkedMapOf<String, JSONObject>()
    val options = linkedMapOf<String, JSONObject>()
    val groups = linkedMapOf<String, JSONObject>()
    val presets = linkedMapOf<String, JSONObject>()
    val nodes = linkedMapOf<String, JSONObject>()
    private val loaded = mutableSetOf<String>()
    private val defaults = File(root, "resource/default_pipeline.json").takeIf(File::isFile)?.let(::read) ?: JSONObject()
    private fun read(file: File) = JSONObject(file.readText().removePrefix("\uFEFF"))
    private fun collect(doc: JSONObject, depth: Int) {
        require(depth <= 32)
        for ((key, dest) in listOf("group" to groups, "preset" to presets, "task" to tasks)) {
            for (item in doc.objects(key)) {
                val name = item.getString("name")
                require(name.length in 1..200 && name.none(Char::isISOControl) && dest.put(name, item) == null)
            }
        }
        val option = doc.obj("option")
        for (id in option.fields()) options[id] = option.getJSONObject(id)
        for (path in doc.namesOf("import")) {
            val file = MaaResourcePackageStore.relative(root, path.removePrefix("./"))
            require(file.isFile && file.extension == "json" && path.removePrefix("./").startsWith("resource/tasks/"))
            if (loaded.add(file.path)) collect(read(file), depth + 1)
        }
    }
    init {
        require(manifest.getInt("interface_version") == 2 && manifest.getString("name").length in 1..200)
        collect(manifest, 0)
        val paths = manifest.objects("resource").flatMap { it.namesOf("path") }.ifEmpty { listOf("resource") }
        for (path in paths.distinct()) {
            val base = MaaResourcePackageStore.relative(root, path.removePrefix("./").trimEnd('/'))
            File(base, "pipeline").walkTopDown().filter { it.isFile && it.extension == "json" }.sortedBy { it.path }.forEach { file ->
                val doc = read(file)
                for (id in doc.fields().filterNot { it.startsWith('$') }) {
                    require(id.length in 1..240 && id.none(Char::isISOControl) && nodes.size < 30000)
                    val n = doc.getJSONObject(id)
                    val node = defaults.obj("Default").patchNode(n)
                    for (key in listOf("recognition", "action")) {
                        val d = defaults.optJSONObject(node.algo(key)) ?: continue
                        if (node.has(key) && node.opt(key) is JSONObject) node.put(key, node.obj(key).overlay(workflowJson("param" to d.overlay(node.params(key)))))
                    }
                    nodes[id] = node
                }
            }
        }
        require(tasks.size in 1..1000 && options.size <= 4000)
        tasks.values.forEach { require(it.getString("entry") in nodes) }
    }

    fun compile(name: String, state: JSONObject = JSONObject()): MaaPlan {
        val task = tasks.getValue(name)
        val values = state.obj("values").obj(name)
        val table = LinkedHashMap(nodes)
        val sources = linkedMapOf<String, MutableList<String>>()
        val active = linkedSetOf<String>()
        fun apply(source: String, patch: JSONObject) {
            for (key in patch.fields()) {
                table[key] = (table[key] ?: JSONObject()).patchNode(patch.getJSONObject(key))
                sources.getOrPut(key) { mutableListOf() }.add(source)
            }
        }
        fun option(id: String, path: Set<String>) {
            require(id !in path && path.size < 32)
            if (!active.add(id)) return
            val spec = options.getValue(id)
            when (val type = spec.optString("type", "select")) {
                "input" -> {
                    val vars = spec.objects("inputs").associate { input ->
                        val variable = input.getString("name")
                        val raw = values.obj(id).optString(variable, input.optString("default"))
                        val pattern = input.optString("verify")
                        require(raw.length <= 512 && pattern.length <= 1024 && raw.none(Char::isISOControl))
                        if (pattern.isNotEmpty() && !Pattern.compile(pattern).matcher(raw).matches()) workflowInvalid(input.optString("pattern_msg", "输入格式").take(160))
                        variable to when (input.optString("pipeline_type", "string")) {
                            "int", "integer" -> raw.toInt()
                            "float", "double" -> raw.toDouble().also { require(it.isFinite()) }
                            "bool", "boolean" -> raw.toBooleanStrict()
                            else -> raw
                        }
                    }
                    fun render(x: Any): Any = when (x) {
                        is JSONArray -> JSONArray(x.many().map(::render))
                        is JSONObject -> JSONObject().apply { x.fields().forEach { put(it, render(x.get(it))) } }
                        is String -> vars.entries.firstOrNull { x == "{${it.key}}" }?.value
                            ?: Regex("\\{([^{}]+)\\}").replace(x) { vars[it.groupValues[1]]?.toString() ?: it.value }
                        else -> x
                    }
                    apply(id, render(spec.obj("pipeline_override")) as JSONObject)
                }
                "select", "switch", "checkbox" -> {
                    val cases = spec.objects("cases")
                    val rawChoice = values.opt(id)?.takeUnless { it === JSONObject.NULL }
                        ?: spec.opt("default_case")?.takeUnless { it === JSONObject.NULL }
                        ?: if (type == "checkbox") JSONArray() else cases.first().getString("name")
                    val chosen = rawChoice.many()
                    require((type == "checkbox" || chosen.size == 1) && chosen.all { value -> cases.any { it.getString("name") == value } })
                    for (case in cases.filter { it.getString("name") in chosen }) {
                        apply("$id=${case.getString("name")}", case.obj("pipeline_override"))
                        case.namesOf("option").forEach { option(it, path + id) }
                    }
                }
                else -> workflowInvalid("选项类型")
            }
        }
        apply(name, task.obj("pipeline_override"))
        task.namesOf("option").forEach { option(it, emptySet()) }
        return MaaPlan(name, task.getString("entry"), table, nodes, sources, active.toList())
    }

    fun inferred(state: JSONObject): String {
        fun target(n: JSONObject) = n.params("action").optString("package").takeIf { n.algo("action") == "StartApp" && AccessibilityAutomationPolicy.validPackage(it) }
        for (task in tasks.keys) {
            val plan = compile(task, state)
            for (id in plan.sources.keys) target(plan.nodes.getValue(id))?.let { return it }
        }
        return nodes.values.firstNotNullOfOrNull(::target).orEmpty()
    }
    fun stats(): MaaNodeStats {
        var builtinCount = 0
        var externalCount = 0
        val externalIds = sortedSetOf<String>()
        for (node in nodes.values) {
            var supported = true
            var hasCustom = false
            node.custom("recognition")?.let { cid ->
                hasCustom = true
                if (cid !in MaaPrimitives.recognition) { supported = false; externalIds.add(cid) }
            }
            node.custom("action")?.let { cid ->
                hasCustom = true
                if (cid !in MaaPrimitives.action) { supported = false; externalIds.add(cid) }
            }
            if (!supported) externalCount++ else if (hasCustom) builtinCount++
        }
        return MaaNodeStats(builtinCount, externalCount, externalIds.toList())
    }
    fun initial() = workflowJson(
        "packageName" to inferred(JSONObject()),
        "order" to JSONArray(tasks.keys.toList()),
        "selected" to JSONArray(tasks.filterValues { it.optBoolean("enabled", false) }.keys.toList()),
        "values" to JSONObject(),
        "group" to "",
        "preset" to "",
        "width" to 1280,
        "height" to 720,
        "scaleMode" to "fit",
        "fallback" to AutomationFallbackPolicy.defaultJson(),
    )
    fun check(state: JSONObject) {
        val pkg = state.getString("packageName")
        require(pkg.isEmpty() || AccessibilityAutomationPolicy.validPackage(pkg))
        val order = state.namesOf("order")
        require(order.size == tasks.size && order.toSet() == tasks.keys && state.namesOf("selected").all(tasks::containsKey))
        require(state.optString("scaleMode") in setOf("strict", "fit", "normalized"))
        require(state.optInt("width") in 240..4096 && state.optInt("height") in 240..4096)
        AutomationFallbackPolicy.fromJson(state.optJSONObject("fallback"))
        tasks.keys.forEach { compile(it, state) }
    }
}
