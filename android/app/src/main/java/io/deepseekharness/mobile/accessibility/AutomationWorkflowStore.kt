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
    fun read(key: String): String?
    fun commit(changes: Map<String, String?>): Boolean
}

data class WorkflowListResult(val workflows: List<WorkflowSummary>, val corruptCount: Int)

data class WorkflowSummary(
    val id: String, val name: String, val description: String, val packageName: String, val componentName: String?,
    val enabled: Boolean, val surface: String, val autoLoadOnStart: Boolean, val stepCount: Int, val ocrStepCount: Int,
    val createdAtMs: Long, val updatedAtMs: Long, val lastRunStatus: String?, val lastRunAtMs: Long?,
) {
    constructor(workflow: AutomationWorkflow) : this(workflow.id, workflow.name, workflow.description, workflow.packageName,
        workflow.componentName, workflow.enabled, workflow.surface, workflow.autoLoadOnStart, workflow.steps.size,
        workflow.steps.count { it.ocrTarget != null || !it.expectOcrText.isNullOrEmpty() }, workflow.createdAtMs,
        workflow.updatedAtMs, workflow.lastRunStatus, workflow.lastRunAtMs)

    fun toJson() = workflowJson("id" to id, "name" to name, "description" to description, "packageName" to packageName,
        "componentName" to componentName, "enabled" to enabled, "surface" to surface, "autoLoadOnStart" to autoLoadOnStart,
        "stepCount" to stepCount, "ocrStepCount" to ocrStepCount, "createdAtMs" to createdAtMs, "updatedAtMs" to updatedAtMs,
        "lastRunStatus" to lastRunStatus, "lastRunAtMs" to lastRunAtMs)
}

object AutomationWorkflowStore {
    const val MODE_CREATE = "create"
    const val MODE_UPDATE = "update"
    private const val INDEX = "index"
    private val lock = Any()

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
        if (mode !in setOf(MODE_CREATE, MODE_UPDATE)) workflowInvalid("mode")
        val validated = workflow.validated()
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
        commit(store, changes)
        validated
    }

    fun updateRunOutcome(store: AutomationWorkflowStorage, workflowId: String, status: String, atMs: Long): Boolean = synchronized(lock) {
        if (status !in workflowRunStatuses || atMs < 0) workflowInvalid("运行结果")
        val workflow = get(store, workflowId) ?: return@synchronized false
        save(store, MODE_UPDATE, workflow.copy(lastRunStatus = status, lastRunAtMs = atMs))
        true
    }

    fun delete(store: AutomationWorkflowStorage, workflowId: String): Boolean = synchronized(lock) {
        checkId(workflowId)
        val (ids, badEntries) = index(store)
        if (workflowId !in ids) return@synchronized false
        if (badEntries != 0) corrupt()
        commit(store, mapOf(INDEX to JSONArray(ids - workflowId).toString(), key(workflowId) to null))
        true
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
    private val encryptionKey: SecretKey by lazy {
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
            override fun read(key: String): String? = preferences.getString(key, null)?.let { raw ->
                if (!key.startsWith("wf:")) raw else decrypt(key, raw)
            }

            override fun commit(changes: Map<String, String?>): Boolean {
                val editor = preferences.edit()
                for ((key, value) in changes) {
                    if (value == null) editor.remove(key) else editor.putString(key, if (key.startsWith("wf:")) encrypt(key, value) else value)
                }
                return editor.commit()
            }
        }
    }

    private fun encrypt(key: String, raw: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, encryptionKey)
        cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv + cipher.doFinal(raw.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
    }

    private fun decrypt(key: String, raw: String): String {
        require(raw.length <= AutomationWorkflowLimits.MAX_WORKFLOW_JSON_BYTES * 2)
        val bytes = Base64.decode(raw, Base64.NO_WRAP)
        require(bytes.size >= 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, encryptionKey, GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
        return String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    }
}
