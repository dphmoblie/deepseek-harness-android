package io.deepseekharness.mobile.accessibility

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** 只在设备桥完成认证后调用。外部接口不返回截图、输入内容、节点原文或补丁全文。 */
internal object WorkflowDeviceCommands {
    fun execute(app: Context, param: String): JSONObject {
        if (param.length !in 2..65536) workflowInvalid("外部工作流请求长度")
        val request = runCatching { JSONObject(param) }.getOrNull() ?: workflowInvalid("外部工作流请求")
        val op = request.opt("op") as? String ?: workflowInvalid("外部工作流操作")
        fun fields(vararg keys: String) = WorkflowFields(request, "外部工作流", "op", *keys)
        val store = AutomationWorkflowPreferences.from(app)
        return when (op) {
            "list" -> {
                requireWorkflowMaster(app)
                val pkg = fields("packageName").stringOrNull("packageName", 1, 160)
                if (pkg != null) requireWorkflowAccess(app, pkg)
                val allowed = AutomationWorkflowStore.list(store, pkg).workflows.filter {
                    it.enabled && it.harnessCallable && runCatching { requireWorkflowAccess(app, it.packageName) }.isSuccess
                }
                val summaries = allowed.map { flow -> workflowJson("workflowId" to flow.id, "name" to flow.name,
                    "packageName" to flow.packageName, "revision" to flow.revision, "stepCount" to flow.stepCount, "surface" to flow.surface) }
                val queues = allowed.groupBy { it.packageName }.mapNotNull { (target, flows) ->
                    val config = AutomationWorkflowStore.getQueue(store, target)
                    val ids = flows.map { it.id }.toSet()
                    if (!config.harnessCallable || config.selectedWorkflowIds.isEmpty() || !ids.containsAll(config.selectedWorkflowIds) ||
                        config.homingWorkflowId?.let { it !in ids } == true) null else
                        workflowJson("packageName" to target, "count" to config.selectedWorkflowIds.size)
                }
                val maaStore = MaaResourcePackageStore(app.filesDir)
                val maaSummaries = maaStore.list().many().filterIsInstance<JSONObject>().mapNotNull { item ->
                    val id = item.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                    runCatching {
                        val state = maaStore.state(id)
                        val targetPkg = state.optString("packageName")
                        if (targetPkg.isBlank() || (pkg != null && pkg != targetPkg)) return@runCatching null
                        val policy = AutomationFallbackPolicy.fromJson(state.optJSONObject("fallback"))
                        if (!policy.harnessCallable) return@runCatching null
                        requireWorkflowAccess(app, targetPkg)
                        val selected = state.namesOf("selected")
                        val ordered = state.namesOf("order").filter { it in selected }
                        workflowJson(
                            "packageId" to id,
                            "title" to item.optString("title", id),
                            "version" to item.optString("version"),
                            "packageName" to targetPkg,
                            "taskCount" to item.optInt("taskCount", ordered.size),
                            "selectedTasks" to JSONArray(ordered),
                        )
                    }.getOrNull()
                }
                workflowJson(
                    "workflows" to JSONArray(summaries),
                    "queues" to JSONArray(queues),
                    "maaPackages" to JSONArray(maaSummaries),
                )
            }
            "run" -> {
                val f = fields("workflowId", "showOverlay")
                AutomationWorkflowRunner.start(app, f.identifier("workflowId"), f.boolean("showOverlay", false), external = true)
            }
            "runQueue" -> {
                val f = fields("packageName", "showOverlay")
                AutomationWorkflowRunner.startQueue(app, f.string("packageName", 1, 160), f.boolean("showOverlay", false), external = true)
            }
            "runMaa" -> {
                val f = fields("packageId", "task", "showOverlay")
                MaaAutomationRunner.startExternal(
                    app,
                    f.identifier("packageId"),
                    f.stringOrNull("task", 1, 200),
                    f.boolean("showOverlay", false),
                )
            }
            "status", "stop" -> {
                fields()
                when {
                    MaaAutomationRunner.isRunning() -> MaaAutomationRunner.externalState(stop = op == "stop")
                    AutomationWorkflowRunner.isRunning() -> AutomationWorkflowRunner.externalState(stop = op == "stop")
                    MaaAutomationRunner.hasExternalState() -> MaaAutomationRunner.externalState(stop = op == "stop")
                    else -> AutomationWorkflowRunner.externalState(stop = op == "stop")
                }
            }
            "claimDraft" -> {
                fields()
                AutomationWorkflowRunner.claimRecovery() ?: MaaAutomationRunner.claimRecovery() ?: WorkflowDraftRelay.claim(app)
            }
            "draftDelivery" -> {
                val f = fields("id", "accepted")
                WorkflowDraftRelay.delivered(f.identifier("id"), f.boolean("accepted", false))
            }
            "appendDraftNode" -> WorkflowDraftRelay.append(app, request)
            "proposePatch" -> {
                val f = fields("workflowId", "stepId", "summary", "candidateOcrText", "candidateRoi", "cropRect", "greenMaskRects")
                val head = AutomationWorkflowStore.get(store, f.identifier("workflowId"))?.takeIf { it.harnessCallable }
                    ?: AutomationWorkflowStore.missing()
                requireWorkflowAccess(app, head.packageName)
                if (!head.aiSavePatch) workflowInvalid("未授权保存候选补丁")
                val stepId = f.identifier("stepId")
                val revision = AutomationWorkflowRunner.patchRevision(head, stepId)
                val image = if (request.has("cropRect")) {
                    if (head.surface != "virtual_screen") workflowInvalid("模板采样执行面")
                    val crop = workflowJson("packageName" to head.packageName, "cropRect" to request.opt("cropRect"), "verifyMatch" to true)
                    if (request.has("greenMaskRects")) crop.put("greenMaskRects", request.opt("greenMaskRects"))
                    val result = WorkflowCanvas.crop(app, crop)
                    if (!result.getBoolean("verified")) workflowInvalid("模板未通过匹配验证")
                    WorkflowTemplateImage(result.getString("templateName"), result.getInt("width"), result.getInt("height"), result.getBoolean("greenMask"))
                } else null
                requireWorkflowAccess(app, head.packageName)
                val patch = WorkflowNodePatch(UUID.randomUUID().toString(), stepId, System.currentTimeMillis(),
                    f.string("summary", 1, 500), image, f.stringOrNull("candidateOcrText", 1, 200), f.rectangle("candidateRoi"))
                AutomationWorkflowStore.proposePatch(store, head.id, revision, patch)
                workflowJson("patchId" to patch.patchId, "pending" to true)
            }
            else -> workflowInvalid("外部工作流操作")
        }
    }
}
