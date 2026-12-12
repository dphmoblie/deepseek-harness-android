package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.PosixFilePermissions
import java.time.Instant
import java.util.Locale
import java.util.UUID

internal interface SnapshotCipher {
    fun encrypt(source: File, destination: File, maxBytes: Long): Long
    fun decrypt(source: File, destination: File, requireEncrypted: Boolean)
    fun plaintextBytes(file: File, requireEncrypted: Boolean): Long
}

internal object PlaintextSnapshotCipher : SnapshotCipher {
    override fun encrypt(source: File, destination: File, maxBytes: Long): Long =
        source.inputStream().use { input ->
            destination.outputStream().use { output ->
                val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                var written = 0L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    requireSnapshotCapacity(count, maxBytes - written)
                    output.write(buffer, 0, count)
                    written += count
                }
                written
            }
        }
    override fun decrypt(source: File, destination: File, requireEncrypted: Boolean) {
        Files.copy(source.toPath(), destination.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
    override fun plaintextBytes(file: File, requireEncrypted: Boolean): Long = Files.size(file.toPath())
}

internal fun requireSnapshotCapacity(bytes: Int, remaining: Long) {
    if (bytes > remaining) {
        throw RuntimeFailure(RuntimeSessionSnapshotCodes.TOO_LARGE, "会话数据超过快照容量上限，未生成快照")
    }
}

/**
 * 快照失败码：统一 `RUNTIME_SNAPSHOT_` 前缀，桥层原样回传给界面。
 *
 * 约定与 `STORAGE_DIR_*`、`ACCESSIBILITY_PASSWORD_*` 一致：码是受控枚举，
 * 文案只描述「发生了什么」，不含任何路径或文件内容。
 */
internal object RuntimeSessionSnapshotCodes {
    /** 会话目录不存在或没有任何可复制的文件：**不产出空快照**。 */
    const val EMPTY = "RUNTIME_SNAPSHOT_EMPTY"

    /** 标识不合法（缺参、超长、含路径分隔符或 `..`）。 */
    const val ID_INVALID = "RUNTIME_SNAPSHOT_ID_INVALID"

    /** 指定的快照不存在（已被淘汰或删除）。 */
    const val NOT_FOUND = "RUNTIME_SNAPSHOT_NOT_FOUND"

    /** 单份快照过大，或保留最后一份完整备份后没有足够的份数或容量。 */
    const val TOO_LARGE = "RUNTIME_SNAPSHOT_TOO_LARGE"

    /** 读写快照时的文件系统错误（含遍历、复制、元数据写入）。 */
    const val FAILED = "RUNTIME_SNAPSHOT_FAILED"
}

/**
 * 会话快照的上限与形状常量，**集中在一处**（界面文案与桥层都从这里取值，不要在别处再写一份）。
 */
object RuntimeSessionSnapshotLimits {
    /** 默认最多保留 10 份。 */
    const val MAX_COUNT = 10

    /** 合计上限放宽到 16 GiB：只在确实写满设备时淘汰，不再用 512 MiB 卡住用户。 */
    const val MAX_TOTAL_BYTES = 16L * 1024 * 1024 * 1024

    /** 快照根目录名（位于应用私有 `filesDir` 下，**不在 rootfs 里**：更新会整体替换 rootfs）。 */
    const val DIRECTORY_NAME = "runtime-session-snapshots"

    /** 每份快照的元数据文件名。 */
    const val METADATA_FILE = "snapshot.json"

    /**
     * 每份快照里**会话内容**所在的子目录：`<id>/files/` 下原样保留 `/root/.dsh/sessions` 的相对结构，
     * 元数据放在它外面。
     *
     * 为什么要分两层：会话目录里本来就可能有叫 `snapshot.json` 的文件，两者平铺会互相覆盖；
     * 而且恢复时「哪些是内容、哪些是元数据」必须靠结构说话，不能靠文件名猜。
     */
    const val FILES_DIRECTORY = "files"

    /**
     * 访客会话目录相对运行时根的路径。
     *
     * 必须与 [RuntimePreservePolicy] 保留项 `sessions` 的解析结果一致
     * （`RuntimePreservePolicy.guestRelativePath("sessions")`），有单元测试钉住这条等式；
     * 两处不一致会让「自动快照」悄悄备份一个并不存在的目录。
     */
    const val SESSIONS_RELATIVE_PATH = "root/.dsh/sessions"
    /** 数据备份的访客根：会话、设置、凭据、技能（自动备份不含附件，手动备份包含附件）都在它下面。 */
    const val DATA_RELATIVE_PATH = "root/.dsh"

    /** 标识最大长度。 */
    const val MAX_ID_CHARS = 96

    /** 元数据文件大小上限；超过即视为不可用。 */
    const val MAX_METADATA_BYTES = 8 * 1024

    /** 单份快照的文件数上限与目录深度上限（防止异常目录结构把遍历拖死）。 */
    const val MAX_FILES = 1_000_000
    const val MAX_DEPTH = 128

    /**
     * 超过一小时仍没有元数据文件的目录视为中断写入的残留，成功创建新快照后清理。
     * 保留一小时是为了绝不因为一次临时读失败就删掉用户的备份。
     */
    const val STALE_PARTIAL_MS = 60L * 60L * 1000L

    private val ID_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")

    /** 标识形态校验：只允许字母数字与 `._-`，因此不可能表达路径穿越。 */
    fun validId(id: String?): Boolean = id != null && id.length <= MAX_ID_CHARS && ID_PATTERN.matches(id)
}

/**
 * 会话快照的纯逻辑部分（无 Android API、无文件系统）：便于在 JVM 单测里穷举淘汰与解析的边界。
 */
internal object RuntimeSessionSnapshotPolicy {
    const val KIND_FULL = "full"
    const val KIND_LIGHT = "light"

    /** 旧版没有类型，未知值也不透传；附件只用于轮换保护，不据此补写类型。 */
    fun knownKind(value: Any?): String? = (value as? String)?.takeIf { it == KIND_FULL || it == KIND_LIGHT }

    private val VERSION_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")

    /**
     * 毫秒时间戳 → ISO8601 UTC 字符串（如 `2026-10-01T10:48:23.123Z`）。
     *
     * 用 `Instant.toString()` 而不是自定义格式：输出固定 UTC、不受语言与地区影响，
     * 前端 `new Date(...)` 能直接解析（桥层契约要求 `createdAt` 是可解析的 ISO8601）。
     * 磁盘上的元数据仍存毫秒数：那是给程序读的，字符串只出现在桥层载荷里。
     */
    fun isoInstant(epochMs: Long): String = Instant.ofEpochMilli(epochMs).toString()

    /** 生成标识：`snap-<毫秒时间戳>-<随机后缀>`，同时满足「可读、可排序、可当目录名」。 */
    fun snapshotId(createdAtMs: Long, nonce: String): String {
        val suffix = nonce.lowercase(Locale.ROOT)
            .filter { it in '0'..'9' || it in 'a'..'f' }
            .take(8)
            .ifEmpty { "00000000" }
        return "snap-${createdAtMs.coerceAtLeast(0)}-$suffix"
    }

    /** 校验标识；不合法一律 [RuntimeSessionSnapshotCodes.ID_INVALID]。 */
    fun requireId(raw: String?): String {
        val id = raw?.trim().orEmpty()
        if (!RuntimeSessionSnapshotLimits.validId(id)) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.ID_INVALID, "会话快照标识无效")
        }
        return id
    }

    /**
     * 淘汰计划：从**最旧**的开始挑，直到「现有份数 + 1 ≤ [maxCount]」且「现有字节 + [incomingBytes] ≤ [maxBytes]」。
     *
     * 先为受保护的完整备份留出名额和字节，再从新到旧保留能放下的连续一段，避免累加字节溢出。
     * 纯函数只返回淘汰标识。同一时间戳按标识排序，实际删除发生在新快照提交后。
     */
    fun evictionPlan(
        existing: List<RuntimeSessionSnapshotMeta>,
        incomingBytes: Long,
        maxCount: Int = RuntimeSessionSnapshotLimits.MAX_COUNT,
        maxBytes: Long = RuntimeSessionSnapshotLimits.MAX_TOTAL_BYTES,
        protectedFull: RuntimeSessionSnapshotMeta? = null,
    ): List<String> {
        val oldestFirst = existing.filterNot { it.id == protectedFull?.id }.sortedWith(compareBy({ it.createdAtMs }, { it.id }))
        var slots = maxCount - if (protectedFull == null) 1 else 2
        var budget = maxBytes - (protectedFull?.totalBytes ?: 0L)
        if (incomingBytes > budget) return oldestFirst.map { it.id }
        budget -= incomingBytes
        var evictCount = oldestFirst.size
        for (snapshot in oldestFirst.asReversed()) {
            if (slots <= 0 || snapshot.totalBytes > budget) break
            slots--
            budget -= snapshot.totalBytes
            evictCount--
        }
        return oldestFirst.take(evictCount).map { it.id }
    }

    /** 版本字段缺失写 JSON null；类型缺失时保留旧格式，省略该字段。 */
    fun metadataJson(meta: RuntimeSessionSnapshotMeta): String = JSONObject()
        .put("schemaVersion", if (meta.layoutVersion >= 2) 2 else 1)
        .put("layoutVersion", meta.layoutVersion)
        .put("id", meta.id)
        .put("createdAtMs", meta.createdAtMs)
        .put("dshVersion", meta.dshVersion ?: JSONObject.NULL)
        .put("runtimeVersion", meta.runtimeVersion ?: JSONObject.NULL)
        .put("runtimeId", meta.runtimeId ?: JSONObject.NULL)
        .put("fileCount", meta.fileCount)
        .put("totalBytes", meta.totalBytes)
        .also { json -> knownKind(meta.kind)?.let { json.put("kind", it) } }
        .toString()

    /**
     * 解析元数据；任何一处不合规都返回 `null`（= 这份快照不可用），绝不抛异常。
     *
     * `id` 必须与目录名一致：目录被改名或元数据被换过时，宁可当成不可用，也不要把一份
     * 来源不明的目录当成用户备份。
     */
    fun parseMetadata(expectedId: String, text: String?): RuntimeSessionSnapshotMeta? = try {
        val json = JSONObject(text.orEmpty())
        val id = json.optString("id", "")
        val createdAtMs = json.optLong("createdAtMs", 0L)
        val fileCount = json.optInt("fileCount", -1)
        val totalBytes = json.optLong("totalBytes", -1L)
        val schemaVersion = json.optInt("schemaVersion", -1)
        val layoutVersion = json.optInt("layoutVersion", 1)
        val usable = id == expectedId && RuntimeSessionSnapshotLimits.validId(id) &&
            createdAtMs > 0L && fileCount >= 0 && totalBytes >= 0L &&
            schemaVersion in 1..2 && layoutVersion in 1..2
        if (!usable) {
            null
        } else {
            RuntimeSessionSnapshotMeta(
                id = id,
                createdAtMs = createdAtMs,
                dshVersion = optionalVersion(json, "dshVersion"),
                runtimeVersion = optionalVersion(json, "runtimeVersion"),
                runtimeId = optionalVersion(json, "runtimeId"),
                fileCount = fileCount,
                totalBytes = totalBytes,
                layoutVersion = layoutVersion,
                kind = knownKind(json.opt("kind")),
            )
        }
    } catch (_: Throwable) {
        null
    }

    /** 展示用版本串：缺失、非字符串或形态可疑一律按「没读到」处理，不猜也不原样透传。 */
    private fun optionalVersion(json: JSONObject, key: String): String? {
        if (!json.has(key) || json.isNull(key)) return null
        val value = json.optString(key, "")
        return value.takeIf { VERSION_PATTERN.matches(it) }
    }
}

/** 当前运行时身份，写进快照元数据。读不到的一律 null（不猜版本号）。 */
data class RuntimeIdentitySnapshot(
    val dshVersion: String?,
    val runtimeVersion: String?,
    val runtimeId: String?,
) {
    companion object {
        val UNKNOWN = RuntimeIdentitySnapshot(null, null, null)
    }
}

/** 一份快照的元数据；`snapshot.json` 与桥层载荷同源。 */
data class RuntimeSessionSnapshotMeta(
    val id: String,
    val createdAtMs: Long,
    val dshVersion: String?,
    val runtimeVersion: String?,
    val runtimeId: String?,
    val fileCount: Int,
    val totalBytes: Long,
    /** 1 = 旧会话快照；2 = 数据备份（sessions/settings/credentials/skills/attachments）。 */
    val layoutVersion: Int = 1,
    /** 手动完整备份为 full，自动轻量备份为 light，旧备份不推断类型。 */
    val kind: String? = null,
) {
    /**
     * 桥层载荷。字段名由平台层契约冻结：`id` / `createdAt`（ISO8601）/ `bytes` / `fileCount`
     * / `dshVersion?` / `runtimeVersion?` / `kind?`。可选字段**缺失**即表示「当时没读到」
     * （与 `getRuntimeVersions` 的 `dshVersion` 同一约定），而不是空串。
     *
     * 磁盘元数据里的 `createdAtMs` 与 `totalBytes` 保持毫秒/字节原值，
     * `runtimeId` 只留在磁盘上（界面用不到，少暴露一个运行时内部标识）。
     */
    fun toJs(): JSONObject = JSONObject()
        .put("id", id)
        .put("createdAt", RuntimeSessionSnapshotPolicy.isoInstant(createdAtMs))
        .put("bytes", totalBytes)
        .put("fileCount", fileCount)
        .also { json ->
            dshVersion?.let { json.put("dshVersion", it) }
            runtimeVersion?.let { json.put("runtimeVersion", it) }
            RuntimeSessionSnapshotPolicy.knownKind(kind)?.let { json.put("kind", it) }
        }
}

/** 快照总览（四个桥方法里三个的返回体）。 */
data class RuntimeSessionSnapshotState(
    /**
     * 快照根目录的**应用私有**绝对路径；不含任何会话内容。
     *
     * 只留在 Kotlin 侧（排障与单测用），**不进桥层载荷**：平台层契约冻结的字段是
     * `maxSnapshots` / `maxBytes` / `totalBytes` / `snapshots`，多一个路径字段没有用处。
     */
    val directory: String,
    /** 按创建时间从新到旧。 */
    val snapshots: List<RuntimeSessionSnapshotMeta>,
    val totalBytes: Long,
    val maxBytes: Long,
    val maxCount: Int,
) {
    fun toJs(): JSONObject = JSONObject()
        .put("maxSnapshots", maxCount)
        .put("maxBytes", maxBytes)
        .put("totalBytes", totalBytes)
        .put(
            "snapshots",
            JSONArray().also { array -> snapshots.forEach { array.put(it.toJs()) } },
        )
}

/** 恢复结果：合并回填的计数 + 恢复后的总览。 */
data class RuntimeSessionSnapshotRestoreResult(
    val restoredFileCount: Int,
    val skippedFileCount: Int,
    val state: RuntimeSessionSnapshotState,
) {
    fun toJs(): JSONObject = JSONObject()
        .put("restoredFileCount", restoredFileCount)
        .put("skippedFileCount", skippedFileCount)
        .put("state", state.toJs())
}

/**
 * 「安装/更新前自动快照」的结论。
 *
 * 三态而不是布尔：`skipped` 表示**没有可备份的会话数据**（首次安装、会话目录为空），
 * 它和 `failed`（真的出错）都必须能让用户看见，但不是同一件事 —— 把首次安装报成
 * 「快照失败」只会制造噪音，把真正的失败混进 skipped 又会让用户以为已经有了备份。
 */
object RuntimeAutoSnapshotStatus {
    const val CREATED = "created"
    const val SKIPPED = "skipped"
    const val FAILED = "failed"
}

/**
 * 更新前自动快照的结论（不阻断安装，由桥层写进安装结果与审计）。
 *
 * 桥层载荷的字段名由平台层契约冻结：`status` / `snapshotId`（仅 `created`）/ `code` 与
 * `message`（仅 `skipped`/`failed`）。`evictedIds` 是契约之外的一个附加字段，对应
 * 「淘汰了哪些旧快照必须如实报告」这条要求；平台层的校验请按「允许存在但可忽略」处理。
 */
data class RuntimeAutoSnapshotOutcome(
    val status: String,
    val snapshotId: String? = null,
    val evictedIds: List<String> = emptyList(),
    val code: String? = null,
    val message: String? = null,
) {
    fun toJs(): JSONObject = JSONObject()
        .put("status", status)
        .also { json ->
            snapshotId?.let { json.put("snapshotId", it) }
            if (evictedIds.isNotEmpty()) {
                json.put("evictedIds", JSONArray().also { array -> evictedIds.forEach { array.put(it) } })
            }
            code?.let { json.put("code", it) }
            message?.let { json.put("message", it) }
        }

    companion object {
        fun created(snapshotId: String, evictedIds: List<String>): RuntimeAutoSnapshotOutcome =
            RuntimeAutoSnapshotOutcome(
                status = RuntimeAutoSnapshotStatus.CREATED,
                snapshotId = snapshotId,
                evictedIds = evictedIds,
            )

        fun skipped(code: String, message: String): RuntimeAutoSnapshotOutcome =
            RuntimeAutoSnapshotOutcome(
                status = RuntimeAutoSnapshotStatus.SKIPPED,
                code = code,
                message = message,
            )

        fun failed(code: String, message: String): RuntimeAutoSnapshotOutcome =
            RuntimeAutoSnapshotOutcome(
                status = RuntimeAutoSnapshotStatus.FAILED,
                code = code,
                message = message,
            )
    }
}

/**
 * 运行时会话快照：把**当前已安装**运行时的 `/root/.dsh/sessions` 整棵树按字节复制到应用私有目录。
 *
 * 为什么需要它：会话文件本身不会因为更新消失（[RuntimePreservePolicy] 会把 `sessions` 搬进新根），
 * 真正的风险是**新镜像里的 dsh 读不出旧 dsh 写的会话**（会话格式/压缩可能不同）。因此这是
 * 「给用户一份主动备份与回退手段」，**不是**「保证会话永不丢失」——任何面向用户的文案都不要
 * 写成保证。
 *
 * 三条硬边界：
 *  1. **只做字节复制**（`Files.copy`），不解压、不改写、不解析会话文件：会话是 zstd 压缩的，
 *     任何「顺手规范化」都会毁掉它；
 *  2. **根目录注入**：本类只认构造时给的两个目录，因此 JVM 单测可以用临时目录把
 *     创建/淘汰/恢复/删除四条链路跑完，不依赖真机，也不碰 Android API；
 *  3. **不做事务承诺**：Harness 正在写会话时拍下的快照是尽力而为的一帧，不保证是某个一致点。
 *
 * @param sessionRoot 已安装运行时的数据目录（宿主侧 `currentRoot/root/.dsh`）。
 * @param snapshotsRoot 快照根目录（应用私有 `filesDir/runtime-session-snapshots`，生产实现逐文件加密）。
 * @param identity 当前运行时身份，写进元数据。
 */
internal class RuntimeSessionSnapshots(
    private val sessionRoot: File,
    private val snapshotsRoot: File,
    private val identity: () -> RuntimeIdentitySnapshot = { RuntimeIdentitySnapshot.UNKNOWN },
    private val maxCount: Int = RuntimeSessionSnapshotLimits.MAX_COUNT,
    private val maxBytes: Long = RuntimeSessionSnapshotLimits.MAX_TOTAL_BYTES,
    private val now: () -> Long = System::currentTimeMillis,
    private val nonce: () -> String = { UUID.randomUUID().toString().replace("-", "").take(8) },
    private val cipher: SnapshotCipher = PlaintextSnapshotCipher,
    private val publish: (temporary: File, target: File, sessionRoot: File) -> Unit,
) {
    private class SnapshotEntry(val relative: String, val source: File, val bytes: Long)
    private class StagedRestore(val temporary: File, val target: File)

    init {
        clearRestoreTemporaries()
    }

    private class SnapshotCreation(
        val state: RuntimeSessionSnapshotState,
        val evictedIds: List<String>,
        /** 刚写进去的那一份的标识：不能靠「列表第一个」推断 —— 同一毫秒里连拍两份时排序会有歧义。 */
        val createdId: String,
    )

    /** 快照根目录（供界面显示与排障，不含会话内容）。 */
    val directory: File get() = snapshotsRoot

    /** 总览：只读，不要求运行时已停止（界面在任何阶段都能显示现有备份）。 */
    fun state(): RuntimeSessionSnapshotState {
        // 单份已超限的旧备份不能进入桥接载荷。只过滤展示，实际轮换仍要识别并保护磁盘原件。
        val committed = listMeta().filter { it.totalBytes <= maxBytes }
        // 发布后若旧目录暂时无法退役，总览也不能把保留的完整备份隐藏掉。
        val evicted = RuntimeSessionSnapshotPolicy.evictionPlan(committed, 0, maxCount + 1, maxBytes, newestFull(committed)).toSet()
        val snapshots = committed.filterNot { it.id in evicted }
        return RuntimeSessionSnapshotState(
            directory = snapshotsRoot.absolutePath,
            snapshots = snapshots,
            totalBytes = snapshots.sumOf { it.totalBytes },
            maxBytes = maxBytes,
            maxCount = maxCount,
        )
    }

    /**
     * 创建一份快照。
     *
     * 元数据最后发布。新备份可以恢复之后才淘汰旧备份。
     */
    fun create(): RuntimeSessionSnapshotState = createInternal(includeAttachments = true).state

    /**
     * 「安装/更新前自动快照」入口：**永不抛异常**。
     *
     * 调用方（安装流程）不需要处理任何异常，只需把结论写进结果与审计：更新不能因为备份失败
     * 而失败，但失败必须可见。会话目录不存在或为空 → `skipped`（首次安装没有可备份的东西），
     * 其余错误 → `failed`。
     */
    fun createBeforeUpdate(): RuntimeAutoSnapshotOutcome = try {
        val creation = createInternal(includeAttachments = false)
        RuntimeAutoSnapshotOutcome.created(creation.createdId, creation.evictedIds)
    } catch (failure: RuntimeFailure) {
        if (failure.code == RuntimeSessionSnapshotCodes.EMPTY) {
            // skipped 也要带文案：界面要能直接告诉用户「这次更新没有生成备份，因为还没有会话数据」。
            RuntimeAutoSnapshotOutcome.skipped(failure.code, failure.message ?: "当前没有可备份的会话数据")
        } else {
            RuntimeAutoSnapshotOutcome.failed(failure.code, failure.message ?: "无法生成会话快照")
        }
    } catch (_: Throwable) {
        RuntimeAutoSnapshotOutcome.failed(RuntimeSessionSnapshotCodes.FAILED, "无法生成会话快照")
    }

    /**
     * 恢复一份快照：**合并回填**，同名文件一律不覆盖。
     *
     * 不覆盖是刻意的：更新之后新 dsh 可能已经写过同名会话（例如同一个会话被新格式重写过），
     * 那种内容比旧快照更接近当前运行时；跳过它并如实计数，用户仍能知道「有多少文件没回填」。
     */
    fun restore(id: String): RuntimeSessionSnapshotRestoreResult {
        val meta = requireMeta(id)
        clearRestoreTemporaries()
        val requireEncrypted = meta.layoutVersion >= 2
        val targetRoot = if (requireEncrypted) sessionRoot else File(sessionRoot, "sessions")
        val staged = mutableListOf<StagedRestore>()
        try {
            val entries = restoreEntries(meta, requireEncrypted)
            // 只在宿主私有目录暂存。全部待回填文件通过认证前，不在访客目录创建任何文件或目录。
            for (entry in entries) {
                val target = File(targetRoot, entry.relative)
                ensureRestoreParent(target, create = false)
                if (existsNoFollow(target)) continue
                val temporary = Files.createTempFile(snapshotsRoot.toPath(), RESTORE_TEMP_PREFIX, ".part").toFile()
                staged += StagedRestore(temporary, target)
                cipher.decrypt(entry.source, temporary, requireEncrypted)
                if (Files.size(temporary.toPath()) != entry.bytes) {
                    throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "备份文件长度不一致，已拒绝恢复")
                }
                if (File.separatorChar == '/' && (target.name == "settings.yaml" || target.name == ".credentials.yaml")) {
                    Files.setPosixFilePermissions(temporary.toPath(), PosixFilePermissions.fromString("rw-------"))
                }
            }

            var restored = 0
            for (file in staged) {
                ensureRestoreParent(file.target, create = true)
                try {
                    publish(file.temporary, file.target, sessionRoot)
                    restored++
                } catch (_: FileAlreadyExistsException) {
                    // 认证期间同名文件可能刚被创建，原子发布仍以当前运行时的数据为准。
                }
            }
            return RuntimeSessionSnapshotRestoreResult(restored, entries.size - restored, state())
        } catch (error: SnapshotKeyUnavailableException) {
            throw RuntimeFailure(
                RuntimeSessionSnapshotCodes.FAILED,
                "无法恢复加密备份：设备密钥已失效或丢失（系统锁屏变更或密钥库重置后，历史加密备份不可恢复）",
                error,
            )
        } catch (error: LegacySnapshotFileTooLargeException) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "旧版备份中的文件过大，当前设备无法将其解密", error)
        } catch (error: IOException) {
            throw RuntimeFailure(
                RuntimeSessionSnapshotCodes.FAILED,
                "无法恢复数据文件（备份已损坏或设备密钥已失效，历史加密备份可能无法恢复）",
                error,
            )
        } finally {
            staged.forEach { runCatching { Files.deleteIfExists(it.temporary.toPath()) } }
        }
    }

    private fun restoreEntries(meta: RuntimeSessionSnapshotMeta, requireEncrypted: Boolean): List<SnapshotEntry> {
        // 只遍历内容目录：元数据与内容是分开两层存放的（见 FILES_DIRECTORY 的说明）。
        val entries = collectEntries(
            File(snapshotDirectory(meta.id), RuntimeSessionSnapshotLimits.FILES_DIRECTORY),
        ) { cipher.plaintextBytes(it, requireEncrypted) }
        // 内容与元数据对不上或密文头缺失/损坏时拒绝恢复：宁可让用户看到「这份备份不可用」，
        // 也不要把半份备份或未解密密文悄悄回填成看起来正常的数据目录。
        if (entries.any { it.bytes < 0L } || entries.size != meta.fileCount || entries.sumOf { it.bytes } != meta.totalBytes) {
            throw RuntimeFailure(
                RuntimeSessionSnapshotCodes.FAILED,
                "快照内容与元数据不一致（记录 ${meta.fileCount} 个文件 / ${meta.totalBytes} 字节），已拒绝恢复",
            )
        }
        return entries
    }

    /** 删除一份快照（只删它自己的目录，绝不触碰会话目录）。 */
    fun delete(id: String): RuntimeSessionSnapshotState {
        val meta = requireMeta(id)
        deleteTree(retireSnapshot(meta.id))
        return state()
    }

    private fun createInternal(includeAttachments: Boolean): SnapshotCreation {
        val entries = collectDataEntries(includeAttachments)
        if (entries.isEmpty()) {
            throw RuntimeFailure(
                RuntimeSessionSnapshotCodes.EMPTY,
                "当前没有可备份的会话数据，未生成快照",
            )
        }
        val totalBytes = entries.sumOf { it.bytes }
        if (totalBytes > maxBytes) {
            throw RuntimeFailure(
                RuntimeSessionSnapshotCodes.TOO_LARGE,
                "会话数据超过快照容量上限，未生成快照",
            )
        }
        if (!prepareSnapshotsRoot()) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法准备快照目录")
        }
        val existing = listMeta()
        // 手动完整备份成功后才能替代旧完整备份；自动备份必须能与最新的一份共存。
        val protectedFull = if (includeAttachments) null else newestFull(existing)
        val availableBytes = maxBytes - (protectedFull?.totalBytes ?: 0L)
        if (maxCount < (if (protectedFull == null) 1 else 2) || totalBytes > availableBytes) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.TOO_LARGE, "保留完整备份后，剩余备份份数或容量不足，未生成快照")
        }
        val createdAtMs = now()
        // 只读一次身份：identity() 可能要去解析运行时里的 package.json，不该为三个字段各读一遍。
        val currentIdentity = identity()
        val meta = RuntimeSessionSnapshotMeta(
            id = RuntimeSessionSnapshotPolicy.snapshotId(createdAtMs, nonce()),
            createdAtMs = createdAtMs,
            dshVersion = currentIdentity.dshVersion,
            runtimeVersion = currentIdentity.runtimeVersion,
            runtimeId = currentIdentity.runtimeId,
            fileCount = entries.size,
            totalBytes = totalBytes,
            layoutVersion = 2,
            kind = if (includeAttachments) RuntimeSessionSnapshotPolicy.KIND_FULL else RuntimeSessionSnapshotPolicy.KIND_LIGHT,
        )
        val target = snapshotDirectory(meta.id)
        // 仅清理本次独占创建的目录，标识冲突时不得触碰已有快照。
        try {
            Files.createDirectory(target.toPath())
        } catch (_: FileAlreadyExistsException) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "快照标识冲突，请重试")
        } catch (error: IOException) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法创建快照目录", error)
        }
        var actualBytes = 0L
        try {
            val payloadRoot = File(target, RuntimeSessionSnapshotLimits.FILES_DIRECTORY)
            for (entry in entries) {
                val destination = File(payloadRoot, entry.relative)
                val parent = destination.parentFile
                if (parent != null && !existsNoFollow(parent) && !parent.mkdirs()) {
                    throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法创建快照目录")
                }
                actualBytes += cipher.encrypt(entry.source, destination, availableBytes - actualBytes)
            }
            val metadata = File(target, RuntimeSessionSnapshotLimits.METADATA_FILE).toPath()
            val pending = Files.createTempFile(target.toPath(), ".snapshot-", ".part")
            Files.write(pending, RuntimeSessionSnapshotPolicy.metadataJson(meta.copy(totalBytes = actualBytes)).toByteArray(Charsets.UTF_8))
            Files.move(pending, metadata, StandardCopyOption.ATOMIC_MOVE)
        } catch (error: Throwable) {
            // 失败的半成品立刻清掉，避免用户看到一份缺文件的「备份」。
            runCatching { deleteTree(target) }
            throw error as? RuntimeFailure
                ?: RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法生成会话快照", error)
        }
        pruneUnusable()
        val evicted = RuntimeSessionSnapshotPolicy.evictionPlan(existing, actualBytes, maxCount, maxBytes, protectedFull).filter { id ->
            val retired = runCatching { retireSnapshot(id) }.getOrNull() ?: return@filter false
            runCatching { deleteTree(retired) }
            true
        }
        return SnapshotCreation(state(), evicted, meta.id)
    }

    /** 旧数据备份只有确实带附件时才有完整备份的证据；旧会话布局中的同名目录不算。 */
    private fun newestFull(existing: List<RuntimeSessionSnapshotMeta>): RuntimeSessionSnapshotMeta? =
        existing.firstOrNull { meta ->
            when (meta.kind) {
                RuntimeSessionSnapshotPolicy.KIND_FULL -> true
                null -> {
                    val files = File(snapshotDirectory(meta.id), RuntimeSessionSnapshotLimits.FILES_DIRECTORY)
                    meta.layoutVersion == 2 && isDirectoryNoFollow(files) && isDirectoryNoFollow(File(files, "attachments"))
                }
                else -> false
            }
        }

    /**
     * 数据备份的源：会话、设置、模型凭据与技能；仅完整备份包含附件。
     *
     * 每一项都以数据根为基准保留相对路径（`sessions/...`、`settings.yaml` 等），
     * 恢复时按同一结构合并回填。符号链接只跳过，不复制目标。
     */
    private fun collectDataEntries(includeAttachments: Boolean): List<SnapshotEntry> {
        val sources = buildList {
            add("sessions" to File(sessionRoot, "sessions"))
            add("settings.yaml" to File(sessionRoot, "settings.yaml"))
            add(".credentials.yaml" to File(sessionRoot, ".credentials.yaml"))
            add("skills" to File(sessionRoot, "skills"))
            if (includeAttachments) {
                add("attachments" to File(sessionRoot, "attachments"))
            }
        }
        val entries = mutableListOf<SnapshotEntry>()
        for ((prefix, root) in sources) {
            val attributes = attributesNoFollow(root) ?: continue
            when {
                attributes.isSymbolicLink -> Unit
                attributes.isDirectory -> collectEntries(root).forEach {
                    entries += SnapshotEntry("$prefix/${it.relative}", it.source, it.bytes)
                }
                attributes.isRegularFile -> entries += SnapshotEntry(prefix, root, attributes.size())
            }
        }
        return entries.sortedBy { it.relative }
    }

    /** 枚举一份目录树里的**常规文件**：不跟随符号链接，深度与条目数都有上限，结果按相对路径排序。 */
    private fun collectEntries(root: File, bytesOf: (File) -> Long = { Files.size(it.toPath()) }): List<SnapshotEntry> {
        if (!isDirectoryNoFollow(root)) return emptyList()
        val rootPath = root.toPath()
        val entries = mutableListOf<SnapshotEntry>()

        fun walk(directory: File, depth: Int) {
            if (depth > RuntimeSessionSnapshotLimits.MAX_DEPTH) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "会话目录层级过深，无法生成快照")
            }
            val children = directory.listFiles()
                ?: throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法读取会话目录")
            for (child in children) {
                val attributes = attributesNoFollow(child)
                    ?: throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法读取会话文件属性")
                when {
                    // 符号链接只跳过、不复制：它的语义是「指向别处」，复制目标会把它变成普通文件。
                    attributes.isSymbolicLink -> Unit
                    attributes.isDirectory -> walk(child, depth + 1)
                    attributes.isRegularFile -> {
                        if (entries.size >= RuntimeSessionSnapshotLimits.MAX_FILES) {
                            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "会话文件数量超过快照上限")
                        }
                        entries += SnapshotEntry(
                            relative = relativePath(rootPath, child.toPath()),
                            source = child,
                            bytes = bytesOf(child),
                        )
                    }
                }
            }
        }

        walk(root, 0)
        return entries.sortedBy { it.relative }
    }

    /** 相对路径统一用 `/`，并在这里挡掉空段与 `..`：快照内部结构不接受任何越界表达。 */
    private fun relativePath(rootPath: Path, path: Path): String {
        val relative = rootPath.relativize(path).toString().replace(File.separatorChar, '/')
        val segments = relative.split('/')
        if (relative.isEmpty() || relative.startsWith("/") ||
            segments.any { it.isEmpty() || it == "." || it == ".." }
        ) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "会话文件相对路径无效")
        }
        return relative
    }

    /** 逐级拒绝符号链接；预检仅检查已有目录，发布前重新检查并创建缺失的目录。 */
    private fun ensureRestoreParent(target: File, create: Boolean) {
        val root = sessionRoot
        val rootPath = root.toPath().toAbsolutePath().normalize()
        val directoryPath = target.toPath().toAbsolutePath().normalize().parent
        if (directoryPath == null || !directoryPath.startsWith(rootPath)) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "恢复目录越出会话数据根")
        }
        if (!isDirectoryNoFollow(root)) {
            if (!create && !existsNoFollow(root)) return
            if (!root.exists() && !root.mkdirs()) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法准备数据目录")
            }
            if (!isDirectoryNoFollow(root)) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "会话数据根不是有效目录")
            }
        }
        var cursor = rootPath
        for (component in rootPath.relativize(directoryPath)) {
            cursor = cursor.resolve(component)
            val current = File(cursor.toString())
            if (attributesNoFollow(current) == null) {
                if (!create) return
                try {
                    Files.createDirectory(cursor)
                } catch (_: FileAlreadyExistsException) {
                    // 并发出现的目录仍需经下方不跟随链接的检查。
                }
            }
            val attributes = attributesNoFollow(current)
            if (attributes == null || attributes.isSymbolicLink || !attributes.isDirectory) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "恢复路径包含不受信任的目录")
            }
        }
    }

    private fun listMeta(): List<RuntimeSessionSnapshotMeta> {
        val children = snapshotsRoot.listFiles() ?: return emptyList()
        val metas = mutableListOf<RuntimeSessionSnapshotMeta>()
        for (child in children) {
            val id = child.name
            if (!RuntimeSessionSnapshotLimits.validId(id) || !isDirectoryNoFollow(child)) continue
            readMeta(id)?.let { metas += it }
        }
        return metas.sortedWith(compareByDescending<RuntimeSessionSnapshotMeta> { it.createdAtMs }.thenBy { it.id })
    }

    private fun requireMeta(rawId: String?): RuntimeSessionSnapshotMeta {
        val id = RuntimeSessionSnapshotPolicy.requireId(rawId)
        return readMeta(id)
            ?: throw RuntimeFailure(RuntimeSessionSnapshotCodes.NOT_FOUND, "会话快照不存在或已被删除")
    }

    private fun readMeta(id: String): RuntimeSessionSnapshotMeta? {
        val directory = snapshotDirectory(id)
        if (!isDirectoryNoFollow(directory)) return null
        val metadataFile = File(directory, RuntimeSessionSnapshotLimits.METADATA_FILE)
        val text = readMetadataText(metadataFile) ?: return null
        return RuntimeSessionSnapshotPolicy.parseMetadata(id, text)
    }

    private fun readMetadataText(file: File): String? = try {
        val attributes = attributesNoFollow(file)
        val size = attributes?.size() ?: 0L
        if (attributes == null || !attributes.isRegularFile || attributes.isSymbolicLink ||
            size <= 0L || size > RuntimeSessionSnapshotLimits.MAX_METADATA_BYTES
        ) {
            null
        } else {
            String(Files.readAllBytes(file.toPath()), Charsets.UTF_8)
        }
    } catch (_: IOException) {
        null
    }

    /**
     * 清理无效条目和超过一小时仍没有元数据的残骸。不能把临时读取失败当成元数据缺失。
     */
    private fun pruneUnusable() {
        val children = snapshotsRoot.listFiles() ?: return
        val nowMs = now()
        for (child in children) {
            val id = child.name
            val attributes = attributesNoFollow(child) ?: continue
            if (!RuntimeSessionSnapshotLimits.validId(id) || !attributes.isDirectory || attributes.isSymbolicLink) {
                runCatching { deleteTree(child) }
                continue
            }
            val metadata = File(child, RuntimeSessionSnapshotLimits.METADATA_FILE)
            if (!Files.notExists(metadata.toPath(), LinkOption.NOFOLLOW_LINKS)) continue
            val stale = child.lastModified().let { it > 0L && nowMs - it > RuntimeSessionSnapshotLimits.STALE_PARTIAL_MS }
            if (stale) runCatching { deleteTree(child) }
        }
    }

    private fun prepareSnapshotsRoot(): Boolean = snapshotsRoot.isDirectory || snapshotsRoot.mkdirs()

    private fun ensureSessionRoot(): Boolean = sessionRoot.isDirectory || sessionRoot.mkdirs()

    private fun clearRestoreTemporaries() {
        if (!isDirectoryNoFollow(snapshotsRoot)) return
        val temporaries = snapshotsRoot.listFiles { _, name ->
            name.startsWith(RESTORE_TEMP_PREFIX) && name.endsWith(".part")
        } ?: return
        temporaries.forEach { runCatching { Files.deleteIfExists(it.toPath()) } }
    }

    /** Withdraw the whole snapshot before deleting any payload. Creation prunes interrupted deletions. */
    private fun retireSnapshot(id: String): File {
        val snapshot = snapshotDirectory(id)
        val retired = File(snapshotsRoot, ".deleted-${UUID.randomUUID()}")
        return try {
            Files.move(snapshot.toPath(), retired.toPath(), StandardCopyOption.ATOMIC_MOVE).toFile()
        } catch (error: IOException) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法删除会话快照", error)
        }
    }

    private fun snapshotDirectory(id: String): File {
        val directory = File(snapshotsRoot, id)
        // 双保险：标识已经过形态校验，这里再确认解析后的父目录就是快照根（不跟随符号链接）。
        val parent = directory.canonicalFile.parentFile
        if (parent == null || parent != snapshotsRoot.canonicalFile) {
            throw RuntimeFailure(RuntimeSessionSnapshotCodes.ID_INVALID, "会话快照标识越界")
        }
        return directory
    }

    /** 递归删除快照目录：不跟随符号链接（删链接本身），条目数有上限。 */
    private fun deleteTree(root: File) {
        var budget = RuntimeSessionSnapshotLimits.MAX_FILES
        fun remove(target: File, depth: Int) {
            if (depth > RuntimeSessionSnapshotLimits.MAX_DEPTH || budget-- <= 0) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "快照目录结构异常，无法删除")
            }
            val attributes = attributesNoFollow(target) ?: return
            if (attributes.isDirectory && !attributes.isSymbolicLink) {
                target.listFiles()?.forEach { remove(it, depth + 1) }
                if (!target.delete() && existsNoFollow(target)) {
                    throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法删除会话快照")
                }
            } else if (!target.delete() && existsNoFollow(target)) {
                throw RuntimeFailure(RuntimeSessionSnapshotCodes.FAILED, "无法删除会话快照")
            }
        }
        remove(root, 0)
    }

    private fun existsNoFollow(file: File): Boolean = attributesNoFollow(file) != null

    private companion object {
        const val RESTORE_TEMP_PREFIX = ".restore-"
    }

    private fun isDirectoryNoFollow(file: File): Boolean = attributesNoFollow(file)?.let {
        it.isDirectory && !it.isSymbolicLink
    } ?: false

    private fun attributesNoFollow(file: File): BasicFileAttributes? = try {
        Files.readAttributes(file.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
    } catch (_: IOException) {
        null
    }
}
