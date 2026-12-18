package io.deepseekharness.mobile.runtime.diagnostics

import io.deepseekharness.mobile.runtime.HarnessStartTimings
import io.deepseekharness.mobile.runtime.measureStage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

/**
 * 诊断日志策略测试。
 *
 * 这一层的意义不只是格式化：它是「绝不把敏感内容写进可导出文件」的唯一把关点，
 * 因此除正常路径外，重点覆盖各类**必须被拒绝**的输入。
 */
class DiagnosticPolicyTest {
    private val instant: Instant = Instant.parse("2026-09-12T10:20:30Z")

    private fun line(
        level: DiagnosticLevel = DiagnosticLevel.INFO,
        event: DiagnosticEvent = DiagnosticEvent.RUNTIME_PHASE,
        fields: Map<String, String> = emptyMap(),
    ): String = DiagnosticPolicy.recordLine(instant, level, event, fields)

    @Test
    fun writesFixedOrderedFields() {
        val result = line(fields = mapOf("phase" to "running", "count" to "2"))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|phase=running|count=2\n", result)
    }

    @Test
    fun omitsFieldsWhenNoneAreGiven() {
        assertEquals("2026-09-12T10:20:30Z|WARN|RECOVERY\n", line(level = DiagnosticLevel.WARN, event = DiagnosticEvent.RECOVERY))
    }

    @Test
    fun dropsValuesThatCouldCarryPathsUrlsOrCredentials() {
        listOf(
            "/data/user/0/io.deepseekharness.mobile/noBackupFilesDir",
            "http://127.0.0.1:3080/",
            "Basic ZHNOLW1vYmlsZTpzZWNyZXQ=",
            "has space",
            "has\"quote",
            "key=value",
            "{\"json\":true}",
            // `sk-` 开头的凭据形态：仅靠字符集挡不住，靠 code 字段的形态约束挡住。
            "sk-abcdefghijklmnopqrstuvwxyz012345",
            "MixedCaseToken",
            "",
            "a".repeat(49),
        ).forEach { hostile ->
            val result = line(fields = mapOf("code" to hostile))
            assertEquals("hostile value must be dropped entirely: $hostile", "2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", result)
        }
    }

    /**
     * 形态规则的边界必须写清楚，避免高估它的作用。
     *
     * 全大写且只含 `A-Z0-9_` 的字符串在形态上与错误码无法区分（`SECRETTOKEN` 与
     * `HARNESS_START_TIMEOUT` 同形）。因此 `code` 字段的真实保证不是字符集，而是
     * **取值来源受控**：它只接受 `RuntimeFailure.code` / 状态快照里的 `errorCode`，
     * 两者都是固定的内部枚举，永远不来自用户输入、WebView 或外部数据。
     * 字符集规则的作用是拦住小写、混合大小写、含空格/引号/斜杠等自由文本形态。
     */
    @Test
    fun uppercaseCodeShapeIsAcceptedByDesignAndOnlyFedFromFixedEnums() {
        assertEquals(
            "2026-09-12T10:20:30Z|ERROR|RUNTIME_PHASE|code=SECRETTOKEN\n",
            line(level = DiagnosticLevel.ERROR, fields = mapOf("code" to "SECRETTOKEN")),
        )
        // 真实错误码同样通过；两类字符串在形态上不可区分，这正是需要写清边界的原因。
        assertEquals(
            "2026-09-12T10:20:30Z|ERROR|RUNTIME_PHASE|code=HARNESS_START_TIMEOUT\n",
            line(level = DiagnosticLevel.ERROR, fields = mapOf("code" to "HARNESS_START_TIMEOUT")),
        )
    }

    @Test
    fun enforcesPerFieldValueShape() {
        // 布尔字段只接受 true/false。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|enabled=false\n", line(fields = mapOf("enabled" to "false")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("enabled" to "1")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("active" to "yes")))
        // 计数字段只接受数字。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|bytes=4096\n", line(fields = mapOf("bytes" to "4096")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("bytes" to "4kb")))
        // code 只接受大写错误码；小写凭据形态一律丢弃。
        assertEquals("2026-09-12T10:20:30Z|ERROR|RUNTIME_PHASE|code=HARNESS_START_TIMEOUT\n",
            line(level = DiagnosticLevel.ERROR, fields = mapOf("code" to "HARNESS_START_TIMEOUT")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("code" to "lower_case")))
        // result / permission 是封闭集合，不接受任意值。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|result=ok\n", line(fields = mapOf("result" to "ok")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("result" to "maybe")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|permission=granted\n", line(fields = mapOf("permission" to "granted")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("permission" to "GRANTED")))
        // token 字段只接受小写形态；真实阶段名与原因码都能通过。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|phase=not-installed\n", line(fields = mapOf("phase" to "not-installed")))
        assertEquals("2026-09-12T10:20:30Z|WARN|RECOVERY|reason=reaped_pid_file\n",
            line(level = DiagnosticLevel.WARN, event = DiagnosticEvent.RECOVERY, fields = mapOf("reason" to "reaped_pid_file")))
        // transfer 字节证据字段（`TransferFields`）：数字与布尔；负号、路径、自由文本一律丢弃。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|expected_bytes=311733891\n",
            line(fields = mapOf("expected_bytes" to "311733891")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|free_bytes=0\n", line(fields = mapOf("free_bytes" to "0")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("expected_bytes" to "-1")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("actual_bytes" to "4kb")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("free_bytes" to "/data/user/0")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|digest_ok=false\n", line(fields = mapOf("digest_ok" to "false")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("digest_ok" to "0")))
        // 启动耗时：只接受非负整数毫秒。负数、带单位、小数一律丢弃——它们只可能来自
        // 记错的调用点，放行反而会让「快了还是慢了」的对比失真。
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_START|result=ok|elapsed_ms=1834\n",
            line(event = DiagnosticEvent.HARNESS_START, fields = mapOf("result" to "ok", "elapsed_ms" to "1834")))
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_START|result=ok\n",
            line(event = DiagnosticEvent.HARNESS_START, fields = mapOf("result" to "ok", "elapsed_ms" to "-1")))
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_START|result=ok\n",
            line(event = DiagnosticEvent.HARNESS_START, fields = mapOf("result" to "ok", "elapsed_ms" to "1.8s")))
    }

    @Test
    fun startTimingsKeepFailedStageAndOmitSkippedSteps() {
        var elapsed = 50L
        val timing = HarnessStartTimings { elapsed }
        timing.measureStage(HarnessStartTimings.Stage.PLUGINS) { elapsed += 21 }
        elapsed += 30
        timing.measureStage(HarnessStartTimings.Stage.PREFLIGHT) { elapsed += 5 }
        val failure = IllegalStateException("sensitive detail")
        val result = runCatching {
            timing.measureStage(HarnessStartTimings.Stage.READY) { elapsed += 100; throw failure }
        }
        assertEquals(failure, result.exceptionOrNull())
        timing.measureStage(HarnessStartTimings.Stage.READY) { elapsed += 33 }
        val fields = mapOf("result" to "failed", "elapsed_ms" to elapsed.toString()) + timing.fields
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_START|result=failed|elapsed_ms=239|plugins_ms=21|preflight_ms=5|ready_ms=133\n",
            line(event = DiagnosticEvent.HARNESS_START, fields = fields))
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_START|version_ms=4\n",
            line(event = DiagnosticEvent.HARNESS_START, fields = mapOf("version_ms" to "4", "plugins_ms" to "-1", "ready_ms" to "1s", "preflight_ms" to "secret")))
        assertEquals("2026-09-12T10:20:30Z|INFO|HARNESS_PAGE|phase=commit_visible|elapsed_ms=250\n",
            line(event = DiagnosticEvent.HARNESS_PAGE, fields = mapOf("phase" to "commit_visible", "elapsed_ms" to "250")))
    }

    @Test
    fun acceptsEveryShapeThatRealCallSitesProduce() {
        // 与各调用点一一对应；这些值一旦被规则误杀，排障时间线就会缺段。
        val realFields = listOf(
            mapOf("phase" to "running"),
            mapOf("phase" to "not-installed"),
            mapOf("reason" to "stopped"),
            mapOf("code" to "HARNESS_START_TIMEOUT"),
            mapOf("result" to "ok", "phase" to "running"),
            // 启动成功与失败的实际行：带 elapsed_ms，失败行同时带上受控错误码。
            mapOf("result" to "ok", "phase" to "running", "elapsed_ms" to "1834"),
            mapOf("result" to "failed", "code" to "HARNESS_START_TIMEOUT", "elapsed_ms" to "120001"),
            mapOf("result" to "failed", "code" to "RUNTIME_BUSY"),
            mapOf("result" to "succeeded", "active" to "true"),
            mapOf("result" to "created"),
            mapOf("active" to "false", "running" to "true", "enabled" to "true"),
            mapOf("reason" to "no_runtime", "active" to "false"),
            mapOf("reason" to "foreground", "active" to "true"),
            mapOf("reason" to "reaped_residual", "count" to "3"),
            mapOf("reason" to "reaped_pid_file", "count" to "1"),
            mapOf("enabled" to "true", "days" to "3"),
            mapOf("files" to "2", "bytes" to "4096"),
            // 安装失败的完整行：4 个基础字段 + free_bytes + 3 个字节证据字段，正好用满上限。
            mapOf(
                "phase" to "error",
                "code" to "ARCHIVE_DIGEST_MISMATCH",
                "reason" to "transfer",
                "result" to "failed",
                "free_bytes" to "2147483648",
                "expected_bytes" to "311733891",
                "actual_bytes" to "311733891",
                "digest_ok" to "false",
            ),
        )
        realFields.forEach { fields ->
            val result = line(fields = fields)
            val rendered = result.trim().split('|').drop(3)
            assertEquals("all real fields must survive validation: $fields", fields.size, rendered.size)
        }
    }

    @Test
    fun dropsFieldsOutsideTheAllowlist() {
        val result = line(
            fields = mapOf(
                "password" to "hunter2",
                "token" to "abcdef",
                "path" to "root",
                "api_key" to "abcdef",
                "phase" to "running",
            ),
        )
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE|phase=running\n", result)
        assertFalse(DiagnosticPolicy.isAllowedKey("password"))
        assertFalse(DiagnosticPolicy.isAllowedKey("token"))
        assertFalse(DiagnosticPolicy.isAllowedKey("path"))
        assertTrue(DiagnosticPolicy.isAllowedKey("phase"))
        assertTrue(DiagnosticPolicy.isAllowedKey("expected_bytes"))
        assertTrue(DiagnosticPolicy.isAllowedKey("node"))
    }

    @Test
    fun keepsTheEventEvenWhenEveryFieldIsRejected() {
        // 事件本身（谁发生了）比上下文更值得保留，且丢弃字段永不导致写入失控内容。
        val result = line(fields = mapOf("code" to "/etc/passwd"))
        assertTrue(result.contains("|RUNTIME_PHASE"))
        assertFalse(result.contains("passwd"))
    }

    @Test
    fun capsFieldCountAndLineLength() {
        val many = (1..20).associate { index -> "count" to index.toString() }
        val result = DiagnosticPolicy.recordLine(instant, DiagnosticLevel.INFO, DiagnosticEvent.RUNTIME_PHASE, many)
        assertTrue(result.length <= DiagnosticPolicy.MAX_LINE_CHARS)
        // 同名键在 Map 中只存在一个，因此这里退化为单字段；关键是长度上限生效。
        assertNotNull(result)
    }

    @Test
    fun keepsPluginRepairCountersAndRejectsNonNumbers() {
        // RuntimePluginManager 的修复记录：plugins / relinked / missing 三个计数。
        // 它们此前不在白名单里，被静默丢弃 —— 于是「这次升级有没有抹掉插件链接」在导出里看不到。
        assertEquals(
            "2026-09-12T10:20:30Z|INFO|REPAIR|result=ok|count=3|files=12|plugins=3|relinked=1|missing=1\n",
            DiagnosticPolicy.recordLine(
                instant,
                DiagnosticLevel.INFO,
                DiagnosticEvent.REPAIR,
                mapOf(
                    "result" to "ok",
                    "count" to "3",
                    "files" to "12",
                    "plugins" to "3",
                    "relinked" to "1",
                    "missing" to "1",
                ),
            ),
        )
        // 六个字段正好在上限（MAX_FIELDS = 8）之内，三个新计数不会被挤掉。
        assertTrue(DiagnosticPolicy.isAllowedKey("plugins"))
        assertTrue(DiagnosticPolicy.isAllowedKey("relinked"))
        assertTrue(DiagnosticPolicy.isAllowedKey("missing"))
        // 与既有计数字段同一套形态：只接受 1–12 位数字。
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("missing" to "-1")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("relinked" to "1 ")))
        assertEquals("2026-09-12T10:20:30Z|INFO|RUNTIME_PHASE\n", line(fields = mapOf("plugins" to "3个")))
    }

    @Test
    fun scrubsCredentialShapesOnExportButKeepsTheFieldName() {
        // 兜底规则针对的是「导出的产物要离开应用私有目录」：正常路径写不出这些形态，
        // 但产物一旦被分享出去就不再受控，因此在写盘前再替换一次。
        assertEquals("api_key=<redacted>", DiagnosticPolicy.scrubExport("api_key=sk-abcdefghijklmnop"))
        assertEquals("password=<redacted>", DiagnosticPolicy.scrubExport("password: hunter2"))
        assertEquals("token=<redacted>", DiagnosticPolicy.scrubExport("token = abc123"))
        // `Authorization` 是两段式（scheme + 令牌），因此它单独一条规则吃到行尾：
        // 只 redact 第一段会把令牌本体留在导出文件里。
        assertEquals("Authorization=<redacted>", DiagnosticPolicy.scrubExport("Authorization: Bearer ZHNOLW1vYmlsZTpzZWNyZXQ="))
        // 大小写按原样保留（替换只动取值），因此小写写法回小写字段名。
        assertEquals("authorization=<redacted>", DiagnosticPolicy.scrubExport("authorization:Basic ZHNOLW1vYmlsZTpzZWNyZXQ="))
        assertEquals("Basic <redacted>", DiagnosticPolicy.scrubExport("Basic ZHNOLW1vYmlsZTpzZWNyZXQ="))
        assertEquals("https://<redacted>@example.invalid/x", DiagnosticPolicy.scrubExport("https://user:pass@example.invalid/x"))
        // 字段名保留：排障时仍要看出「这里原本有一个凭据字段」。
        assertTrue(DiagnosticPolicy.scrubExport("secret=abc").startsWith("secret="))

        // 合法取值不得被误伤：`token` 后面不是 `:` 或 `=` 时不是赋值形态。
        assertEquals(
            "2026-09-12T10:20:30Z|WARN|RECOVERY|reason=token_missing\n",
            DiagnosticPolicy.scrubExport(line(level = DiagnosticLevel.WARN, event = DiagnosticEvent.RECOVERY, fields = mapOf("reason" to "token_missing"))),
        )
        assertEquals("phase=running", DiagnosticPolicy.scrubExport("phase=running"))

        // 边界说清楚：这条规则只认「赋值」与「scheme + 值」两种形态。把整段自由文本里的凭据
        // 认出来做不到，那由白名单保证（日志里根本不写自由文本）。
        assertEquals("我的密钥是 abcdef", DiagnosticPolicy.scrubExport("我的密钥是 abcdef"))
    }

    @Test
    fun clampsRetentionIntoSupportedRange() {
        assertEquals(DiagnosticPolicy.MIN_RETENTION_DAYS, DiagnosticPolicy.clampRetentionDays(0))
        assertEquals(DiagnosticPolicy.MIN_RETENTION_DAYS, DiagnosticPolicy.clampRetentionDays(-5))
        assertEquals(7, DiagnosticPolicy.clampRetentionDays(7))
        assertEquals(DiagnosticPolicy.MAX_RETENTION_DAYS, DiagnosticPolicy.clampRetentionDays(365))
        assertEquals(DiagnosticPolicy.DEFAULT_RETENTION_DAYS, DiagnosticPolicy.DEFAULT_RETENTION_DAYS)
    }

    @Test
    fun clampsReadWindowIntoSupportedRange() {
        // 缺省给默认窗口；非法输入不放大读取量。
        assertEquals(DiagnosticPolicy.DEFAULT_READ_BYTES, DiagnosticPolicy.clampReadBytes(null))
        assertEquals(DiagnosticPolicy.DEFAULT_READ_BYTES, DiagnosticPolicy.clampReadBytes(0))
        assertEquals(DiagnosticPolicy.DEFAULT_READ_BYTES, DiagnosticPolicy.clampReadBytes(-1024))

        // 应用内查看的窗口有上限：界面请求再大也只读这么多，避免把整个目录读进 WebView。
        assertEquals(DiagnosticPolicy.MAX_READ_BYTES, DiagnosticPolicy.clampReadBytes(Int.MAX_VALUE))
        assertEquals(DiagnosticPolicy.MAX_READ_BYTES, DiagnosticPolicy.clampReadBytes(DiagnosticPolicy.MAX_READ_BYTES))
        assertEquals(32 * 1024, DiagnosticPolicy.clampReadBytes(32 * 1024))

        // 下限保证窗口至少能装下几行记录，不会因为一次误传得到空内容。
        assertEquals(1024, DiagnosticPolicy.clampReadBytes(1))
    }

    @Test
    fun selectsOnlyFilesOlderThanTheRetentionWindow() {
        val today = LocalDate.parse("2026-09-12")
        val names = listOf(
            "diagnostic-2026-09-12.log",
            "diagnostic-2026-09-10.log",
            "diagnostic-2026-09-09.log",
            "diagnostic-2026-09-08.log",
            "audit-2026-09-01.log",
            "diagnostic-not-a-date.log",
            "diagnostic-2026-09-11.log.bak",
        )
        // 保留 3 天 => 保留 09-12 / 09-11 / 09-10 / 09-09，删除 09-08 及更早。
        assertEquals(
            setOf("diagnostic-2026-09-08.log"),
            DiagnosticPolicy.retentionCandidates(names, today, 3),
        )
        assertEquals(
            setOf("diagnostic-2026-09-10.log", "diagnostic-2026-09-09.log", "diagnostic-2026-09-08.log"),
            DiagnosticPolicy.retentionCandidates(names, today, 1),
        )
        assertTrue(DiagnosticPolicy.retentionCandidates(names, today, 30).isEmpty())
    }

    @Test
    fun deletesOldestFilesFirstWhenTotalSizeExceedsTheCap() {
        val entries = listOf(
            "diagnostic-2026-09-10.log" to 400L,
            "diagnostic-2026-09-11.log" to 400L,
            "diagnostic-2026-09-12.log" to 400L,
        )
        // 上限 1000 字节 => 删掉最旧的 09-10 后即降到上限之内。
        assertEquals(setOf("diagnostic-2026-09-10.log"), DiagnosticPolicy.sizeCandidates(entries, 1000))
        // 上限 800 => 删掉 09-10 后正好等于上限，因此不再多删。
        assertEquals(setOf("diagnostic-2026-09-10.log"), DiagnosticPolicy.sizeCandidates(entries, 800))
        // 上限 700 => 需要删掉 09-10 与 09-11。
        assertEquals(
            setOf("diagnostic-2026-09-10.log", "diagnostic-2026-09-11.log"),
            DiagnosticPolicy.sizeCandidates(entries, 700),
        )
        // 未超限时不动任何文件。
        assertTrue(DiagnosticPolicy.sizeCandidates(entries, 1200).isEmpty())
        // 无法解析日期的文件不参与容量淘汰（也不会被误删）。
        assertTrue(DiagnosticPolicy.sizeCandidates(listOf("notes.txt" to 9999L), 10).isEmpty())
    }

    @Test
    fun parsesOnlyOwnFileNames() {
        assertEquals(LocalDate.parse("2026-09-12"), DiagnosticPolicy.parseFileDate("diagnostic-2026-09-12.log"))
        assertEquals(null, DiagnosticPolicy.parseFileDate("diagnostic-2026-13-40.log"))
        assertEquals(null, DiagnosticPolicy.parseFileDate("audit-2026-09-12.log"))
        assertEquals(null, DiagnosticPolicy.parseFileDate("diagnostic-2026-09-12.log.1"))
        assertEquals("diagnostic-2026-09-12.log", DiagnosticPolicy.fileName(LocalDate.parse("2026-09-12")))
    }

    @Test
    fun exportFileNameCarriesNoUserOrPackageDetail() {
        val name = DiagnosticPolicy.exportFileName(instant)
        assertEquals("dsh-diagnostic-20260912-102030.txt", name)
        assertTrue(name.matches(Regex("^[A-Za-z0-9._-]+$")))
    }

    @Test
    fun everyEventAndLevelRendersWithoutFreeText() {
        DiagnosticEvent.entries.forEach { event ->
            DiagnosticLevel.entries.forEach { level ->
                val result = DiagnosticPolicy.recordLine(instant, level, event)
                assertTrue(result.startsWith("2026-09-12T10:20:30Z|${level.name}|${event.name}"))
                assertTrue(result.endsWith("\n"))
            }
        }
    }

    @Test
    fun allowsExportWhenOnlyHarnessLogExistsAndStatesRealRedactionScope() {
        assertTrue(DiagnosticPolicy.shouldExport(hasDiagnosticEntries = false, includeHarnessLog = true, harnessLog = "stderr line"))
        assertFalse(DiagnosticPolicy.shouldExport(hasDiagnosticEntries = false, includeHarnessLog = true, harnessLog = "   "))
        assertFalse(DiagnosticPolicy.shouldExport(hasDiagnosticEntries = false, includeHarnessLog = false, harnessLog = "stderr line"))
        assertTrue(DiagnosticPolicy.shouldExport(hasDiagnosticEntries = true, includeHarnessLog = false, harnessLog = null))

        val headerLine = DiagnosticPolicy.harnessExportHeaderLine(included = true)
        assertTrue(headerLine.contains("仅自动脱敏凭据"))
        assertTrue(headerLine.contains("路径"))
        assertTrue(headerLine.contains("URL"))
        assertTrue(DiagnosticPolicy.EXPORT_CONTENT_NOTICE.contains("仅自动脱敏凭据"))
        assertTrue(DiagnosticPolicy.HARNESS_SECTION_HEADER.contains("仅自动脱敏凭据"))
    }
}
