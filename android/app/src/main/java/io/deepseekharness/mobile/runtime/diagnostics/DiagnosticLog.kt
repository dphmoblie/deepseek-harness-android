package io.deepseekharness.mobile.runtime.diagnostics

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.system.Os
import io.deepseekharness.mobile.BuildConfig
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.utf8TailWithin
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.charset.StandardCharsets
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.time.Clock
import java.time.Instant
import java.time.LocalDate

/** 诊断日志的对外状态快照；只包含布尔值、计数与时间戳。 */
data class DiagnosticState(
    /** 收集开关；关闭时不写入任何新记录。 */
    val enabled: Boolean,
    /** 除 UTC 当天外，往前保留的天数（1..30）。 */
    val retentionDays: Int,
    /** 导出时是否附带经过凭据脱敏处理的 Harness 运行日志尾部；默认开启。 */
    val includeHarnessLog: Boolean = true,
    /** 当前是否有非空的 Harness 运行日志尾部可附加导出。 */
    val harnessLogAvailable: Boolean = false,
    /** 当前是否有非空的前端与会话异常记录。 */
    val incidentLogAvailable: Boolean = false,
    /** 当前日志文件数。 */
    val fileCount: Int,
    /** 当前日志总字节数。 */
    val totalBytes: Long,
    /** 最近一条记录的时间；从未记录时为 0。 */
    val lastEntryAtMillis: Long,
)

/** 导出结果；[absolutePath] 仅供原生侧使用，不回传 WebView。 */
data class DiagnosticExport(
    val fileName: String,
    val sizeBytes: Long,
    val fileCount: Long,
    val absolutePath: String,
)

/**
 * 应用内查看结果：只回传文本与计数。
 *
 * [text] 是**尾部窗口**（按时间顺序），[truncated] 表示前面还有被裁掉的内容，
 * [totalBytes] 是整个诊断目录的字节数，界面用它说明「显示的是最近一部分」。
 */
data class DiagnosticText(
    val text: String,
    val maxBytes: Int,
    val totalBytes: Long,
    val truncated: Boolean,
)

/**
 * 诊断日志的目录名：写入用 `noBackupFilesDir/<它>`、导出用 `cacheDir/<它>`，两处必须是同一个名字。
 *
 * 提到顶层而不是留在类的私有伴生对象里，是为了让「分级清理」那一档能直接引用它
 * （`RuntimeCacheEntries.DIAGNOSTIC_EXPORTS`）——改名时清理白名单跟着一起改，而不是某天
 * 悄悄清到一个已经不存在的旧目录上、把新的导出目录留在那里。
 */
internal const val DIAGNOSTIC_DIRECTORY_NAME = "diagnostics"

/**
 * 应用自诊断日志。
 *
 * 与审计日志（[io.deepseekharness.mobile.runtime.audit.PrivateAuditLog]）的区别：
 *  - 审计日志是安全产物：固定事件/结果枚举、90 天保留、不可关闭；
 *  - 诊断日志是排障产物：用户显式开关、1–30 天保留、可导出分享。
 *
 * 两者的共同底线是**只写受控枚举与受控键值**（见 [DiagnosticPolicy]）：
 * 不含 URL、凭据、终端内容、文件路径、进程号或任何用户数据。
 *
 * 存储：`noBackupFilesDir/diagnostics/`，目录 0700、文件 0600，不参与备份。
 * 导出：`cacheDir/diagnostics/`，仅供 FileProvider 分享，可被系统随时回收。
 */
class DiagnosticLog internal constructor(
    noBackupFilesDir: Path,
    cacheDir: Path,
    private val packageName: String,
    private val preferences: SharedPreferences,
    private val clock: Clock = Clock.systemUTC(),
    private val chmodOriginal: (String, Int) -> Unit = Os::chmod,
    private val deleteOriginal: (Path) -> Boolean = Files::deleteIfExists,
) {
    constructor(context: Context) : this(
        context.applicationContext.noBackupFilesDir.toPath(),
        context.applicationContext.cacheDir.toPath(),
        context.applicationContext.packageName,
        context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE),
    )

    private val directory = noBackupFilesDir.resolve(DIAGNOSTIC_DIRECTORY_NAME)
    private val exportDirectory = cacheDir.resolve(DIAGNOSTIC_DIRECTORY_NAME)

    /** 默认开启：排障优先；用户显式关闭后保持关闭，不再自动打开。 */
    fun enabled(): Boolean = synchronized(PROCESS_LOCK) {
        preferences.getBoolean(KEY_ENABLED, true)
    }

    fun retentionDays(): Int = synchronized(PROCESS_LOCK) {
        DiagnosticPolicy.clampRetentionDays(
            preferences.getInt(KEY_RETENTION_DAYS, DiagnosticPolicy.DEFAULT_RETENTION_DAYS),
        )
    }

    /** 导出是否包含 Harness 运行日志尾部；默认开启，用户可关闭。 */
    fun includeHarnessLog(): Boolean = synchronized(PROCESS_LOCK) {
        preferences.getBoolean(KEY_INCLUDE_HARNESS_LOG, true)
    }

    private fun commitSettings(enabled: Boolean, days: Int, includeHarnessLog: Boolean): Boolean =
        preferences.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putInt(KEY_RETENTION_DAYS, days)
            .putBoolean(KEY_INCLUDE_HARNESS_LOG, includeHarnessLog)
            .commit()

    /** 保存成功后立即应用保留策略。关闭只停止新增记录，不等同于 [clear]。 */
    @Synchronized
    fun setSettings(
        enabled: Boolean,
        retentionDays: Int,
        includeHarnessLog: Boolean = includeHarnessLog(),
    ): DiagnosticState = synchronized(PROCESS_LOCK) {
        val days = DiagnosticPolicy.clampRetentionDays(retentionDays)
        val previousEnabled = enabled()
        val previousDays = retentionDays()
        val previousInclude = includeHarnessLog()
        if (!runCatching { commitSettings(enabled, days, includeHarnessLog) }.getOrDefault(false)) {
            // 偏好写盘失败时内存值可能已经改变；在放行其他写入前尽力恢复，不能按未保存的期限删原件。
            runCatching { commitSettings(previousEnabled, previousDays, previousInclude) }
            throw RuntimeFailure("SETTINGS_WRITE_FAILED", "无法保存诊断日志设置")
        }

        // 先撤销当天的成功标记，失败时其他实例的下一次写入也能重试。
        lastPruned = null
        val instant = clock.instant()
        if (enabled) {
            record(
                DiagnosticLevel.INFO,
                DiagnosticEvent.LOG_SETTINGS,
                mapOf("enabled" to enabled.toString(), "days" to days.toString(), "harness_log" to includeHarnessLog.toString()),
                instant,
            )
        } else {
            // 关闭收集时只检查已存在的原件，不创建目录、不写设置事件。
            pruneIfNeeded(DiagnosticPolicy.utcDate(instant))
        }
        state()
    }

    /** 写入一条诊断记录；开关关闭时不做任何事（也不创建目录）。 */
    fun record(
        level: DiagnosticLevel,
        event: DiagnosticEvent,
        fields: Map<String, String> = emptyMap(),
        instant: Instant = clock.instant(),
    ) {
        synchronized(PROCESS_LOCK) {
            try {
                if (!enabled()) return
                ensurePrivateDirectory()
                val today = DiagnosticPolicy.utcDate(instant)
                pruneIfNeeded(today)
                append(DiagnosticPolicy.fileName(today), DiagnosticPolicy.recordLine(instant, level, event, fields))
            } catch (_: Throwable) {
                // 诊断日志绝不允许改变被观测操作的结果，也不允许把异常细节扩散出去。
            }
        }
    }

    fun state(): DiagnosticState = synchronized(PROCESS_LOCK) {
        val entries = listEntries()
        DiagnosticState(
            enabled = enabled(),
            retentionDays = retentionDays(),
            includeHarnessLog = includeHarnessLog(),
            fileCount = entries.size,
            totalBytes = entries.sumOf { it.second },
            lastEntryAtMillis = entries.maxOfOrNull { it.third } ?: 0L,
        )
    }

    /** 删除全部诊断日志。目录不存在时视为已清空。 */
    @Synchronized
    fun clear(): DiagnosticState = synchronized(PROCESS_LOCK) {
        try {
            listEntries().forEach { (name, _, _) ->
                try {
                    deleteOriginal(directory.resolve(name))
                } catch (_: Throwable) {
                    // 单个文件删除失败不阻断其余清理；下次保留策略会再试。
                }
            }
        } catch (_: Throwable) {
            // 目录不可读时保持现状。
        }
        lastPruned = null
        state()
    }

    /**
     * 把全部诊断日志合并成一个文本文件，供系统分享面板导出。
     *
     * 文件头包含应用版本、机型与 ROM 的匿名摘要、Android SDK 级别与 ABI：这些都是排障必需、
     * 且不构成用户数据。**不含**原始机型、ROM 构建串、序列号、IMEI/MEID、Android ID、账号、URL、路径或凭据；
     * 机型与 ROM 的取值范围见 [DiagnosticDevice]。正文在写盘前还会再过一遍
     * [DiagnosticPolicy.scrubExport] 作为兜底。返回 null 表示没有可导出的内容。
     */
    @Synchronized
    fun export(
        instant: Instant = Instant.now(),
        harnessLog: String? = null,
        incidentLog: String? = null,
    ): DiagnosticExport? {
        val entries = listEntries().sortedBy { it.first }
        val includeHarness = DiagnosticPolicy.shouldExport(
            hasDiagnosticEntries = false,
            includeHarnessLog = includeHarnessLog(),
            harnessLog = harnessLog,
        )
        if (!DiagnosticPolicy.shouldExport(entries.isNotEmpty(), includeHarnessLog(), harnessLog, incidentLog)) return null
        val text = buildString {
            append("# DeepSeek Harness Android 诊断日志\n")
            append("# 生成时间: ").append(instant.toString()).append('\n')
            append("# 应用版本: ").append(BuildConfig.VERSION_NAME)
                .append(" (").append(BuildConfig.VERSION_CODE).append(")\n")
            // Exports may leave the device. Keep ROM/model troubleshooting useful
            // without publishing the raw build fingerprint or model string.
            DiagnosticDevice.current().headerLines(redact = true).forEach { append(it).append('\n') }
            append("# Android SDK: ").append(Build.VERSION.SDK_INT)
                .append("  ABI: ").append(Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown").append('\n')
            append("# 保留策略: ").append(retentionDays()).append(" 天\n")
            append(DiagnosticPolicy.harnessExportHeaderLine(includeHarness)).append('\n')
            append(DiagnosticPolicy.EXPORT_CONTENT_NOTICE)
            entries.forEach { (name, _, _) ->
                append("\n===== ").append(name).append(" =====\n")
                // 正文过一遍凭据脱敏（见 DiagnosticPolicy.scrubExport）：白名单已经在写入时把好了关，
                // 这里是产物离开私有目录前的兜底。文件头不复核——它是常量文本，不含任何取值。
                append(DiagnosticPolicy.scrubExport(readBounded(directory.resolve(name))))
            }
            if (!incidentLog.isNullOrBlank()) {
                append(DiagnosticPolicy.INCIDENT_SECTION_HEADER)
                append(DiagnosticPolicy.scrubExport(incidentLog.takeLast(192 * 1024)))
                append("\n")
            }
            if (includeHarness) {
                append(DiagnosticPolicy.HARNESS_SECTION_HEADER)
                append(DiagnosticPolicy.scrubExport(harnessLog!!.takeLast(128 * 1024)))
                append("\n")
            }
        }
        val fileName = DiagnosticPolicy.exportFileName(instant)
        val target = exportDirectory.resolve(fileName)
        return try {
            Files.createDirectories(exportDirectory)
            Os.chmod(exportDirectory.toString(), DIRECTORY_MODE)
            val bytes = text.toByteArray(StandardCharsets.UTF_8)
            Files.newByteChannel(
                target,
                StandardOpenOption.CREATE,
                StandardOpenOption.TRUNCATE_EXISTING,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            ).use { channel ->
                Os.chmod(target.toString(), FILE_MODE)
                val buffer = ByteBuffer.wrap(bytes)
                while (buffer.hasRemaining()) channel.write(buffer)
            }
            record(
                DiagnosticLevel.INFO,
                DiagnosticEvent.LOG_EXPORT,
                mapOf(
                    "files" to entries.size.toString(),
                    "bytes" to bytes.size.toString(),
                ),
            )
            DiagnosticExport(fileName, bytes.size.toLong(), entries.size.toLong(), target.toString())
        } catch (_: Throwable) {
            try {
                Files.deleteIfExists(target)
            } catch (_: Throwable) {
                // 保留原始失败：导出失败不应留下半截文件。
            }
            null
        }
    }

    private fun readBounded(path: Path): String = try {
        Files.readAllBytes(path).toString(StandardCharsets.UTF_8)
    } catch (_: Throwable) {
        "（该文件无法读取）\n"
    }

    /**
     * 读取用于应用内查看的**尾部窗口**。
     *
     * 与 [export] 的区别：导出是排障产物交接（全部文件、写进 cache 再分享），
     * 这里是界面上的即时阅读，因此只读最近的内容，并且**不落盘、不新增导出文件**。
     *
     * 实现按日期从新到旧读，累计超过窗口就不再往前读（单文件上限 512 KB，
     * 因此最多多读一个文件），再按字符边界裁到窗口大小——裁在续字节上会让开头变成乱码。
     * 读取失败的文件会被跳过（[readBounded] 返回占位文本），不让一次 IO 失败挡住整块日志。
     */
    @Synchronized
    fun read(maxBytes: Int = DiagnosticPolicy.DEFAULT_READ_BYTES): DiagnosticText {
        val budget = DiagnosticPolicy.clampReadBytes(maxBytes)
        val names = listEntries().map { it.first }.sortedDescending()
        val chunks = ArrayList<String>(names.size)
        var collectedBytes = 0L
        for (name in names) {
            val chunk = readBounded(directory.resolve(name))
            chunks.add(0, chunk)
            collectedBytes += chunk.toByteArray(StandardCharsets.UTF_8).size.toLong()
            if (collectedBytes > budget) break
        }
        val merged = chunks.joinToString("")
        val mergedBytes = merged.toByteArray(StandardCharsets.UTF_8).size.toLong()
        return DiagnosticText(
            text = utf8TailWithin(merged, budget),
            maxBytes = budget,
            totalBytes = state().totalBytes,
            truncated = mergedBytes > budget,
        )
    }

    private fun ensurePrivateDirectory() {
        val attributes = try {
            Files.readAttributes(directory, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        } catch (_: NoSuchFileException) {
            try {
                Files.createDirectory(directory)
            } catch (_: FileAlreadyExistsException) {
                // 同进程内可能已由其他调用创建。
            }
            Files.readAttributes(directory, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        }
        if (!attributes.isDirectory || attributes.isSymbolicLink) {
            throw IOException("Invalid diagnostics directory")
        }
        chmodOriginal(directory.toString(), DIRECTORY_MODE)
    }

    /** 普通写入按 UTC 日节流；设置保存后重新检查。只在进程锁内调用。 */
    private fun pruneIfNeeded(today: LocalDate) {
        val key = directory to today
        if (lastPruned == key) return
        try {
            var completed = true
            val entries = listEntries { completed = false }
            val victims = DiagnosticPolicy.retentionCandidates(
                entries.map { it.first },
                today,
                retentionDays(),
            ) + DiagnosticPolicy.sizeCandidates(entries.map { it.first to it.second })
            victims.forEach { name ->
                try {
                    deleteOriginal(directory.resolve(name))
                } catch (_: Throwable) {
                    completed = false
                }
            }
            if (completed) lastPruned = key
        } catch (_: Throwable) {
            // 清理失败只会让日志多留一会儿，下次写入时重试。
        }
    }

    /** 目录内 (文件名, 字节数, 最后修改毫秒)；无法读取的条目被跳过。 */
    private fun listEntries(onFailure: () -> Unit = {}): List<Triple<String, Long, Long>> = try {
        // 关闭收集时不会调用 ensurePrivateDirectory，扫描本身也必须拒绝目录链接。
        if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) throw IOException("诊断目录不可用")
        Files.newDirectoryStream(directory).use { stream ->
            stream.mapNotNull { path ->
                try {
                    val name = path.fileName.toString()
                    if (DiagnosticPolicy.parseFileDate(name) == null) return@mapNotNull null
                    val attributes = Files.readAttributes(
                        path,
                        BasicFileAttributes::class.java,
                        LinkOption.NOFOLLOW_LINKS,
                    )
                    if (!attributes.isRegularFile || attributes.isSymbolicLink) return@mapNotNull null
                    Triple(name, attributes.size(), attributes.lastModifiedTime().toMillis())
                } catch (_: Throwable) {
                    onFailure()
                    null
                }
            }
        }
    } catch (_: Throwable) {
        onFailure()
        emptyList()
    }

    private fun append(fileName: String, line: String) {
        val path = directory.resolve(fileName)
        val channel = try {
            FileChannel.open(
                path,
                StandardOpenOption.CREATE_NEW,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            )
        } catch (_: FileAlreadyExistsException) {
            requireRegularFile(path)
            if (Files.size(path) + line.toByteArray(StandardCharsets.UTF_8).size > DiagnosticPolicy.MAX_FILE_BYTES) {
                // 单日文件达到上限：停止追加而不是无限增长，保留策略仍会按期清理。
                return
            }
            FileChannel.open(
                path,
                StandardOpenOption.WRITE,
                StandardOpenOption.APPEND,
                LinkOption.NOFOLLOW_LINKS,
            )
        }
        channel.use {
            chmodOriginal(path.toString(), FILE_MODE)
            val buffer = ByteBuffer.wrap(line.toByteArray(StandardCharsets.UTF_8))
            while (buffer.hasRemaining()) it.write(buffer)
            it.force(true)
        }
    }

    private fun requireRegularFile(path: Path) {
        val attributes = Files.readAttributes(path, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        if (!attributes.isRegularFile || attributes.isSymbolicLink) {
            throw IOException("Invalid diagnostics file")
        }
    }

    /** 供插件构造 FileProvider URI 使用。 */
    fun exportedFile(export: DiagnosticExport): java.io.File = java.io.File(export.absolutePath)

    fun fileProviderAuthority(): String = "$packageName$AUTHORITY_SUFFIX"

    private companion object {
        const val PREFERENCES = "diagnostic_log_settings"
        const val KEY_ENABLED = "diagnostic_log_enabled"
        const val KEY_RETENTION_DAYS = "diagnostic_log_retention_days"
        const val KEY_INCLUDE_HARNESS_LOG = "diagnostic_log_include_harness_log"
        const val AUTHORITY_SUFFIX = ".diagnostics"
        const val DIRECTORY_MODE = 0b111_000_000 // 0700
        const val FILE_MODE = 0b110_000_000 // 0600
        val PROCESS_LOCK = Any()
        // 同进程的启动器、前台服务等各持有自己的 DiagnosticLog，共用原件目录和清理进度。
        var lastPruned: Pair<Path, LocalDate>? = null
    }
}
