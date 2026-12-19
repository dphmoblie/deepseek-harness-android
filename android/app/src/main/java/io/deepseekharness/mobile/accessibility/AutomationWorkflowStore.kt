package io.deepseekharness.mobile.accessibility

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface AutomationWorkflowStorage {
    val files: WorkflowFiles? get() = null
    fun read(key: String): String?
    fun commit(changes: Map<String, String?>): Boolean
}

data class WorkflowListResult(val workflows: List<WorkflowSummary>, val corruptCount: Int)

data class WorkflowSummary(
    val id: String, val name: String, val description: String, val packageName: String, val componentName: String?,
    val enabled: Boolean, val surface: String, val autoLoadOnStart: Boolean, val stepCount: Int, val ocrStepCount: Int,
    val createdAtMs: Long, val updatedAtMs: Long, val lastRunStatus: String?, val lastRunAtMs: Long?,
    val harnessCallable: Boolean, val isWatchdog: Boolean, val isHoming: Boolean, val revision: String, val aiRecoveryMode: String = "off",
    val hasAiRecovery: Boolean = false,
) {
    constructor(workflow: AutomationWorkflow) : this(workflow.id, workflow.name, workflow.description, workflow.packageName,
        workflow.componentName, workflow.enabled, workflow.surface, workflow.autoLoadOnStart, workflow.steps.size,
        workflow.steps.count { it.ocrTarget != null || !it.expectOcrText.isNullOrEmpty() }, workflow.createdAtMs,
        workflow.updatedAtMs, workflow.lastRunStatus, workflow.lastRunAtMs, workflow.harnessCallable, workflow.isWatchdog, workflow.isHoming, workflow.revision,
        workflow.aiRecoveryMode, workflow.hasAiRecovery())

    fun toJson() = workflowJson("id" to id, "name" to name, "description" to description, "packageName" to packageName,
        "componentName" to componentName, "enabled" to enabled, "surface" to surface, "autoLoadOnStart" to autoLoadOnStart,
        "stepCount" to stepCount, "ocrStepCount" to ocrStepCount, "createdAtMs" to createdAtMs, "updatedAtMs" to updatedAtMs,
        "lastRunStatus" to lastRunStatus, "lastRunAtMs" to lastRunAtMs, "harnessCallable" to harnessCallable, "isWatchdog" to isWatchdog,
        "isHoming" to isHoming, "revision" to revision, "aiRecoveryMode" to aiRecoveryMode, "hasAiRecovery" to hasAiRecovery)
}

object AutomationWorkflowStore {
    const val MODE_CREATE = "create"
    const val MODE_UPDATE = "update"
    private const val INDEX = "index"
    internal val lock = Any()

    fun list(store: AutomationWorkflowStorage, packageName: String? = null): WorkflowListResult = synchronized(lock) {
        if (packageName != null && !AccessibilityAutomationPolicy.validPackage(packageName)) workflowInvalid("packageName")
        val index = runCatching { index(store) }.getOrElse { return@synchronized WorkflowListResult(emptyList(), 1) }
        var corrupt = index.second
        val workflows = index.first.mapNotNull { id ->
            val workflow = runCatching { read(store, id) }.getOrNull()
            if (workflow == null) corrupt++
            workflow?.takeIf { packageName == null || it.packageName == packageName }?.let(::WorkflowSummary)
        }
        WorkflowListResult(workflows, corrupt)
    }

    fun packages(store: AutomationWorkflowStorage): List<String> = list(store).workflows.map { it.packageName }.distinct().sorted()

    fun get(store: AutomationWorkflowStorage, workflowId: String): AutomationWorkflow? = synchronized(lock) {
        checkId(workflowId)
        if (workflowId in index(store).first) read(store, workflowId) ?: corrupt() else null
    }

    fun save(store: AutomationWorkflowStorage, mode: String, workflow: AutomationWorkflow): AutomationWorkflow = synchronized(lock) {
        val old = get(store, workflow.id)
        val safe = if (old == null) workflow else workflow.copy(pendingPatches = old.pendingPatches.filter { patch ->
            workflow.steps.any { it.id == patch.stepId }
        })
        write(store, mode, safe, "user", if (old == null) "创建工作流" else "编辑工作流")
    }

    private fun write(store: AutomationWorkflowStorage, mode: String, workflow: AutomationWorkflow,
                      author: String? = null, summary: String = ""): AutomationWorkflow {
        if (mode !in setOf(MODE_CREATE, MODE_UPDATE)) workflowInvalid("mode")
        val previous = get(store, workflow.id)
        val number = previous?.revision?.drop(1)?.toInt() ?: 0
        val validated = workflow.copy(revision = "r${if (author == null) number else number + 1}").validated()
        val id = validated.id
        val (ids, badEntries) = index(store)
        val existed = id in ids
        if (mode == MODE_CREATE && existed) throw AutomationWorkflowException("AUTOMATION_WORKFLOW_EXISTS", "工作流标识已存在")
        if (mode == MODE_UPDATE && !existed) missing()
        if (!existed && (ids.size + badEntries >= AutomationWorkflowLimits.MAX_WORKFLOWS || badEntries != 0)) {
            if (badEntries != 0) corrupt()
            workflowInvalid("工作流数量")
        }
        val raw = validated.toJson().toString()
        val total = ids.filter { it != id }.sumOf { otherId ->
            runCatching { store.read(key(otherId))?.toByteArray(Charsets.UTF_8)?.size?.toLong() ?: 0L }
                .getOrDefault(AutomationWorkflowLimits.MAX_WORKFLOW_JSON_BYTES.toLong())
        } + raw.toByteArray(Charsets.UTF_8).size
        if (total > AutomationWorkflowLimits.MAX_TOTAL_JSON_BYTES) workflowInvalid("工作流总大小")
        val changes = mutableMapOf<String, String?>(key(id) to raw)
        if (!existed) changes[INDEX] = JSONArray(ids + id).toString()
        if (author == null) {
            if (previous != null && number == 1) WorkflowHistory(store, id).migrate(previous)
            commit(store, changes)
        } else {
            val history = WorkflowHistory(store, id)
            if (previous != null) history.migrate(previous)
            history.publish(validated, previous, author, summary) { commit(store, changes) }
            if (number >= 20 || previous != null && previous.pendingPatches.size > validated.pendingPatches.size) collectImages(store)
        }
        store.files?.markReferenced(validated.imageNames())
        return validated
    }

    fun updateRunOutcome(store: AutomationWorkflowStorage, workflowId: String, status: String, atMs: Long): Boolean = synchronized(lock) {
        if (status !in workflowRunStatuses || atMs < 0) workflowInvalid("运行结果")
        val workflow = get(store, workflowId) ?: return@synchronized false
        write(store, MODE_UPDATE, workflow.copy(lastRunStatus = status, lastRunAtMs = atMs))
        true
    }

    fun delete(store: AutomationWorkflowStorage, workflowId: String): Boolean = synchronized(lock) {
        checkId(workflowId)
        val (ids, badEntries) = index(store)
        if (workflowId !in ids) return@synchronized false
        if (badEntries != 0) corrupt()
        val previous = runCatching { read(store, workflowId) }.getOrNull()
        val changes = mutableMapOf(INDEX to JSONArray(ids - workflowId).toString(), key(workflowId) to null)
        if (previous != null) {
            val queue = getQueue(store, previous.packageName)
            if (workflowId in queue.orderedWorkflowIds || queue.homingWorkflowId == workflowId) {
                changes[queueKey(previous.packageName)] = queue.copy(orderedWorkflowIds = queue.orderedWorkflowIds - workflowId,
                    selectedWorkflowIds = queue.selectedWorkflowIds - workflowId,
                    homingWorkflowId = queue.homingWorkflowId?.takeUnless { it == workflowId }).toJson().toString()
            }
        }
        commit(store, changes)
        WorkflowHistory(store, workflowId).clear(previous)
        collectImages(store)
        true
    }

    fun listRevisions(store: AutomationWorkflowStorage, workflowId: String) = synchronized(lock) {
        WorkflowHistory(store, workflowId).list(get(store, workflowId) ?: missing())
    }

    fun rollback(store: AutomationWorkflowStorage, workflowId: String, targetRevision: String) = synchronized(lock) {
        val head = get(store, workflowId) ?: missing()
        val target = WorkflowHistory(store, workflowId).requireRevision(head, targetRevision).workflow
        write(store, MODE_UPDATE, target.copy(updatedAtMs = System.currentTimeMillis(), lastRunStatus = head.lastRunStatus,
            lastRunAtMs = head.lastRunAtMs), "user", "回退到 $targetRevision")
    }

    internal fun appendDraftNode(store: AutomationWorkflowStorage, head: AutomationWorkflow, step: WorkflowStep) = synchronized(lock) {
        if (get(store, head.id) != head || !head.harnessCallable) workflowInvalid("录制版本或授权")
        write(store, MODE_UPDATE, head.copy(steps = head.steps + step, updatedAtMs = System.currentTimeMillis()),
            "ai_record", "辅助录制追加节点")
    }

    internal fun proposePatch(store: AutomationWorkflowStorage, workflowId: String, revision: String, patch: WorkflowNodePatch) = synchronized(lock) {
        val head = get(store, workflowId) ?: missing()
        if (!head.harnessCallable || !head.aiSavePatch || head.revision != revision) workflowInvalid("候选补丁版本或授权")
        write(store, MODE_UPDATE, head.copy(pendingPatches = head.pendingPatches + patch))
    }

    fun resolvePatch(store: AutomationWorkflowStorage, workflowId: String, patchId: String, action: String) = synchronized(lock) {
        val head = get(store, workflowId) ?: missing()
        val patch = head.pendingPatches.singleOrNull { it.patchId == patchId } ?: workflowInvalid("候选补丁")
        val next = head.copy(pendingPatches = head.pendingPatches - patch)
        when (action) {
            "discard" -> write(store, MODE_UPDATE, next).also { collectImages(store) }
            "merge" -> write(store, MODE_UPDATE, next.copy(updatedAtMs = System.currentTimeMillis(),
                steps = head.steps.map { if (it.id == patch.stepId) patch.mergeInto(it) else it }), "ai_patch", patch.summary)
            else -> workflowInvalid("补丁操作")
        }
    }

    fun revertPatch(store: AutomationWorkflowStorage, workflowId: String, revision: String) = synchronized(lock) {
        val head = get(store, workflowId) ?: missing()
        val history = WorkflowHistory(store, workflowId)
        val patch = history.requireRevision(head, revision)
        if (patch.author != "ai_patch") workflowInvalid("补丁修订")
        val before = patch.previousStep ?: workflowInvalid("原节点")
        val after = patch.workflow.steps.single { it.id == before.id }
        val current = head.steps.singleOrNull { it.id == before.id } ?: workflowInvalid("当前节点")
        val restored = revertNode(current, before, after)
        write(store, MODE_UPDATE, head.copy(updatedAtMs = System.currentTimeMillis(),
            steps = head.steps.map { if (it.id == before.id) restored else it }), "user", "撤回补丁 $revision")
    }

    private fun queueKey(pkg: String) = "queue:$pkg"
    fun getQueue(store: AutomationWorkflowStorage, packageName: String): AutomationAppQueueConfig = synchronized(lock) {
        if (!AccessibilityAutomationPolicy.validPackage(packageName)) workflowInvalid("应用包名")
        val raw = store.read(queueKey(packageName)) ?: return@synchronized AutomationAppQueueConfig(packageName)
        runCatching { AutomationAppQueueConfig.fromJson(JSONObject(raw)).takeIf { it.packageName == packageName } ?: corrupt() }
            .getOrElse { corrupt() }
    }

    fun saveQueue(store: AutomationWorkflowStorage, config: AutomationAppQueueConfig) = synchronized(lock) {
        val checked = AutomationAppQueueConfig.fromJson(config.toJson())
        val flows = (checked.orderedWorkflowIds + listOfNotNull(checked.homingWorkflowId)).distinct().map { get(store, it) ?: missing() }
        if (flows.any { it.packageName != checked.packageName || it.id == checked.homingWorkflowId && !it.isHoming } ||
            flows.filter { it.id in checked.selectedWorkflowIds || it.id == checked.homingWorkflowId }.distinctBy { it.surface }.size > 1) {
            workflowInvalid("应用队列的目标应用、执行面或归位流")
        }
        commit(store, mapOf(queueKey(checked.packageName) to checked.toJson().toString()))
        checked
    }

    // 仅在引用可能减少时回收。任何一份索引或修订无法读取，本轮都不删图。
    internal fun collectImages(store: AutomationWorkflowStorage) = synchronized(lock) {
        val files = store.files ?: return@synchronized
        if (!files.hasImages()) return@synchronized
        runCatching {
            val (ids, bad) = index(store)
            if (bad != 0) corrupt()
            val used = mutableSetOf<String>()
            for (id in ids) {
                val workflow = read(store, id) ?: corrupt()
                used.addAll(workflow.imageNames())
                WorkflowHistory(store, id).list(workflow).forEach { snapshot ->
                    used.addAll(snapshot.workflow.imageNames())
                    snapshot.previousStep?.templateTarget?.templates?.let { used.addAll(it) }
                }
            }
            files.collect(used)
        }
        Unit
    }

    private fun index(store: AutomationWorkflowStorage): Pair<List<String>, Int> {
        val raw = store.read(INDEX) ?: return emptyList<String>() to 0
        if (raw.length > 16_384) corrupt()
        val array = runCatching { JSONArray(raw) }.getOrElse { corrupt() }
        val ids = linkedSetOf<String>()
        var bad = 0
        for (index in 0 until array.length()) {
            val id = array.opt(index) as? String
            if (id == null || !workflowIdPattern.matches(id) || ids.size >= AutomationWorkflowLimits.MAX_WORKFLOWS || !ids.add(id)) bad++
        }
        return ids.toList() to bad
    }

    private fun read(store: AutomationWorkflowStorage, id: String): AutomationWorkflow? {
        try {
            val raw = store.read(key(id)) ?: return null
            if (raw.toByteArray(Charsets.UTF_8).size > AutomationWorkflowLimits.MAX_WORKFLOW_JSON_BYTES) corrupt()
            return AutomationWorkflow.fromJson(JSONObject(raw)).takeIf { it.id == id } ?: corrupt()
        } catch (_: Exception) {
            corrupt()
        }
    }

    private fun key(id: String) = "wf:$id"
    private fun checkId(id: String) { if (!workflowIdPattern.matches(id)) workflowInvalid("workflowId") }
    private fun commit(store: AutomationWorkflowStorage, changes: Map<String, String?>) {
        if (!runCatching { store.commit(changes) }.getOrDefault(false)) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_STORAGE_FAILED", "无法保存工作流数据")
        }
    }

    internal fun missing(): Nothing = throw AutomationWorkflowException("AUTOMATION_WORKFLOW_NOT_FOUND", "找不到工作流")
    private fun corrupt(): Nothing = throw AutomationWorkflowException("AUTOMATION_WORKFLOW_CORRUPT", "工作流数据已损坏")
}

internal object AutomationWorkflowPreferences {
    private const val NAME = "accessibility_automation_workflows"
    private const val ALIAS = "accessibility_automation_workflows_aes_v1"
    internal val encryptionKey: SecretKey by lazy {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(ALIAS, null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
            generateKey()
        }
    }

    fun from(context: Context): AutomationWorkflowStorage {
        val preferences = context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)
        return object : AutomationWorkflowStorage {
            override val files = WorkflowFiles(context.applicationContext.filesDir)
            override fun read(key: String): String? = preferences.getString(key, null)?.let { raw ->
                if (key == "index") raw else decrypt(key, raw)
            }

            override fun commit(changes: Map<String, String?>): Boolean {
                val editor = preferences.edit()
                for ((key, value) in changes) {
                    if (value == null) editor.remove(key) else editor.putString(key, if (key == "index") value else encrypt(key, value))
                }
                return editor.commit()
            }
        }
    }

    private fun encrypt(key: String, raw: String) = Base64.encodeToString(seal(key, raw.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)

    internal fun seal(key: String, raw: ByteArray, secret: SecretKey = encryptionKey): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secret)
        cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
        return cipher.iv + cipher.doFinal(raw)
    }

    private fun decrypt(key: String, raw: String): String {
        require(raw.length <= AutomationWorkflowLimits.MAX_WORKFLOW_JSON_BYTES * 2)
        return String(open(key, Base64.decode(raw, Base64.NO_WRAP)), Charsets.UTF_8)
    }

    internal fun open(key: String, bytes: ByteArray, secret: SecretKey = encryptionKey): ByteArray {
        require(bytes.size >= 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }
}
