package io.deepseekharness.mobile.accessibility

import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import javax.crypto.SecretKey

/** 截图和修订可能含有界面隐私；文件名按明文内容寻址，文件本体沿用工作流密钥加密。 */
class WorkflowFiles internal constructor(filesDir: File, private val keyProvider: () -> SecretKey = { AutomationWorkflowPreferences.encryptionKey }) {
    private val root = File(filesDir, "automation_workflows")
    private val images = File(root, "images")
    private fun directory(id: String): File {
        if (!workflowIdPattern.matches(id)) workflowInvalid("工作流标识")
        // 旧标识允许单独的点号，必须映射为目录名而非相对路径。
        return File(File(root, "revisions"), if (id == "." || id == "..") "~${id.length}" else id)
    }

    private fun immutable(file: File, key: String, bytes: ByteArray) {
        val dir = checkNotNull(file.parentFile)
        if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) failed()
        val temp = File.createTempFile("new-", ".tmp", dir)
        try {
            FileOutputStream(temp).use { stream ->
                stream.write(AutomationWorkflowPreferences.seal(key, bytes, keyProvider()))
                stream.fd.sync()
            }
            if (file.exists() || !temp.renameTo(file)) failed()
        } finally { temp.delete() }
    }

    internal fun readRevision(id: String, rev: String): String? {
        val file = File(directory(id), "${workflowRevision(rev)}.json")
        if (!file.exists()) return null
        if (file.length() !in 28L..524288L) failed()
        return String(AutomationWorkflowPreferences.open("rev:$id:$rev", file.readBytes(), keyProvider()), Charsets.UTF_8)
    }

    internal fun writeRevision(id: String, rev: String, raw: String?) {
        val file = File(directory(id), "${workflowRevision(rev)}.json")
        // 仅调用方已确认未发布、发布失败或超过保留窗口的修订可移除。
        if (file.exists() && !file.delete()) failed()
        if (raw != null) immutable(file, "rev:$id:$rev", raw.toByteArray(Charsets.UTF_8))
    }

    internal fun clearRevisions(id: String) {
        val dir = directory(id)
        dir.listFiles()?.filter { it.name.matches(Regex("r[1-9][0-9]{0,8}\\.json")) }?.forEach { it.delete() }
        dir.delete()
    }

    internal fun saveImage(bytes: ByteArray): String = synchronized(AutomationWorkflowStore.lock) {
        if (bytes.size !in 1..MAX_BYTES) workflowInvalid("模板大小")
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes).take(6).joinToString("") { "%02x".format(it) }
        val name = "tpl_$digest.png"
        val file = File(images, name)
        if (!file.exists()) immutable(file, name, bytes)
        else if (!bytes.contentEquals(readImage(name))) failed()
        // 给尚未保存的画布草稿留下引用窗口。
        drafts[name] = System.currentTimeMillis()
        name
    }

    internal fun readImage(name: String): ByteArray? {
        if (!templateNamePattern.matches(name)) workflowInvalid("模板名称")
        val file = File(images, name)
        if (!file.isFile) return null
        if (file.length() !in 28L..(MAX_BYTES + 28L)) failed()
        return AutomationWorkflowPreferences.open(name, file.readBytes(), keyProvider())
    }

    internal fun markReferenced(names: List<String>) { names.forEach(drafts::remove) }
    internal fun hasImages() = images.isDirectory && !images.list().isNullOrEmpty()

    internal fun collect(used: Set<String>) {
        val cutoff = System.currentTimeMillis() - 3_600_000L
        drafts.entries.removeAll { it.key in used || it.value < cutoff }
        images.listFiles()?.forEach { file ->
            if (templateNamePattern.matches(file.name) && file.name !in used && file.name !in pinned && file.name !in drafts) file.delete()
        }
    }

    private fun failed(): Nothing = throw AutomationWorkflowException("AUTOMATION_WORKFLOW_STORAGE_FAILED", "无法读写工作流文件")

    internal companion object {
        const val MAX_BYTES = 4 * 1024 * 1024
        val pinned = mutableSetOf<String>()
        private val drafts = mutableMapOf<String, Long>()
    }
}
