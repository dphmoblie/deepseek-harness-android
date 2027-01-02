package io.deepseekharness.mobile.runtime

import android.system.ErrnoException
import android.system.Os
import java.io.ByteArrayOutputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import io.deepseekharness.mobile.runtime.diagnostics.TransferFields

class RuntimeInstaller(
    private val store: RuntimeStore,
    private val status: RuntimeStatus,
    private val http: RuntimeHttp = RuntimeHttp(),
    private val extractor: SafeRootfsExtractor = SafeRootfsExtractor(),
    private val externalCancellation: () -> Boolean = { false },
    /** 可用空间读数；只用于失败时写进诊断日志，判据与文案都不依赖它。 */
    private val availableBytes: (File) -> Long? = RuntimeStorageSpace::availableBytes,
) {
    private data class Workspace(
        val stagingRoot: File,
        val stagingManifest: File,
        val archivePart: File,
        val preserveArchiveOnFailure: Boolean,
    )

    private val installLock = ReentrantLock()
    private val cancellationRequested = AtomicBoolean(false)
    private val promotionJournal = File(store.runtimeParent, "promotion.pending")

    /**
     * 残留清扫用的分级删除器（严格删除器 → 兜底删除器）。
     *
     * 与 [deleteRelaxed] 共用同一份实现：清理语义只有一处，避免两条路径对「删不掉的残留怎么办」
     * 给出不同答案。
     */
    private val residueCleanup = RuntimeResidueCleanup()

    /**
     * 本次安装当前所处的步骤名，用于失败时写进诊断日志。
     *
     * 只能是受控 token（诊断字段不允许中文、空格与路径）：原生失败细节从来不进 logcat，
     * 只有这一行能让排障的人知道「安装到底卡在哪一步」。
     */
    private var currentStep: String = "start"

    fun install(source: RuntimeSource, forceReinstall: Boolean = false, expectedRuntimeDigest: String? = null) {
        if (!installLock.tryLock()) throw RuntimeFailure("INSTALL_IN_PROGRESS", "运行时安装正在进行")
        cancellationRequested.set(false)
        var workspace: Workspace? = null
        try {
            currentStep = "runner_check"
            if (!store.runnerAvailable()) {
                throw RuntimeFailure("RUNNER_UNAVAILABLE", "APK 未包含当前架构的受信任运行器")
            }
            currentStep = "parent_prepare"
            prepareRuntimeParent()
            checkCancellation()
            recordRuntimeInventory("parent_prepare")

            val needsRepair = status.snapshot().phase == RuntimePhase.ERROR
            val transferPhase = if (source.isBundled) RuntimePhase.PREPARING else RuntimePhase.DOWNLOADING
            status.update(transferPhase, downloaded = 0, total = 0)
            currentStep = "manifest"
            val manifest = loadManifest(source)
            if (expectedRuntimeDigest != null && manifest.rootfs.sha256 != expectedRuntimeDigest) {
                throw RuntimeFailure("MANIFEST_DIGEST_MISMATCH", "安装包与当前运行时版本不一致")
            }
            checkCancellation()
            if (!forceReinstall && !needsRepair && isCurrent(manifest)) {
                status.update(
                    RuntimePhase.READY,
                    downloaded = manifest.rootfs.compressedBytes,
                    total = manifest.rootfs.compressedBytes,
                    nextHarnessUrl = null,
                )
                // 这次没有换版本，但上一次更新失败留下的 stale-* 残留还在盘上：收尾时顺手回收一次。
                finishRuntimeMaintenance()
                return
            }
            currentStep = "preserve_check"
            RuntimeTerminalPluginBackup.checkNewBackupCapacity(store.currentRoot)
            currentStep = "workspace"
            workspace = createWorkspace(manifest, source.isBundled || source.libraryId != null)
            status.update(transferPhase, downloaded = 0, total = manifest.rootfs.compressedBytes)

            currentStep = "transfer"
            if (source.libraryId != null) {
                RuntimeLibrary(store).copyArchive(source.libraryId, workspace.archivePart)
            } else if (source.isBundled) {
                copyBundledRootfs(workspace.archivePart, manifest.rootfs) { copied ->
                    status.update(
                        RuntimePhase.PREPARING,
                        downloaded = copied,
                        total = manifest.rootfs.compressedBytes,
                    )
                }
            } else {
                http.downloadFile(
                    manifest.rootfs.url,
                    workspace.archivePart,
                    manifest.rootfs.compressedBytes,
                    manifest.rootfs.sha256,
                ) { downloaded, total ->
                    checkCancellation()
                    status.update(RuntimePhase.DOWNLOADING, downloaded = downloaded, total = total)
                }
            }
            checkCancellation()
            currentStep = "verify"
            status.update(
                RuntimePhase.VERIFYING,
                downloaded = manifest.rootfs.compressedBytes,
                total = manifest.rootfs.compressedBytes,
            )
            status.update(
                RuntimePhase.EXTRACTING,
                downloaded = 0,
                total = manifest.rootfs.extractedBytes,
            )
            currentStep = "extract"
            extractor.extract(
                workspace.archivePart,
                workspace.stagingRoot,
                manifest.rootfs.compressedBytes,
                manifest.rootfs.sha256,
                manifest.rootfs.extractedBytes,
                manifest.rootfs.compression,
                ::isCancelled,
            ) { extracted, total ->
                status.update(RuntimePhase.EXTRACTING, downloaded = extracted, total = total)
            }
            checkCancellation()
            currentStep = "verify_links"
            RootfsIntegrity.verifyLinks(workspace.stagingRoot, "ROOTFS_LINKS_CORRUPTED")
            if (!source.isBundled && source.libraryId == null) {
                // 缓存在线安装包，供后续切换和修复离线使用。
                currentStep = "retain"
                RuntimeLibrary(store).retain(manifest, workspace.archivePart)
            }
            store.writeInstalledManifest(workspace.stagingManifest, manifest)
            currentStep = "promote"
            promoteRuntime(workspace.stagingRoot, workspace.stagingManifest)
            store.updateInstalledManifest(manifest)
            currentStep = "cleanup_archive"
            cleanupIfPresent(workspace.archivePart)
            currentStep = "ready"
            status.update(
                RuntimePhase.READY,
                downloaded = manifest.rootfs.compressedBytes,
                total = manifest.rootfs.compressedBytes,
                nextHarnessUrl = null,
            )
            finishRuntimeMaintenance()
        } catch (error: Throwable) {
            // Sample before cleanup releases the space needed to explain this failure.
            val failureAvailableBytes = availableBytes(store.runtimeParent)
            val cleanupFailure = workspace?.let {
                try {
                    cleanupWorkspace(it, preserveArchive = it.preserveArchiveOnFailure)
                    null
                } catch (cleanupError: Throwable) {
                    cleanupError as? RuntimeFailure
                        ?: RuntimeFailure("CLEANUP_FAILED", "无法完整清理安装暂存文件", cleanupError)
                }
            }
            // Cleanup must not leave the public state stuck in a transfer or extraction phase.
            val failure = cleanupFailure ?: if (isCancelled()) {
                RuntimeFailure("INSTALL_CANCELLED", "运行时安装已取消")
            } else {
                error as? RuntimeFailure ?: RuntimeFailure("INSTALL_FAILED", "运行时安装失败", error)
            }
            if (failure.code == "INSTALL_CANCELLED") {
                status.refreshIdle()
            } else {
                status.update(RuntimePhase.ERROR, nextHarnessUrl = null, nextErrorCode = failure.code)
                // 原生失败细节既不进 logcat 也不进审计，只在这里留一行受控记录：
                // code 说明失败类别，reason 说明卡在哪一步（都是 token，不含路径与文本）。
                // transfer 阶段的失败再补字节数与摘要结论：只报「校验没过」无法区分
                // 「读短了」「读到的不是同一份」「空间不够」三种完全不同的故障。
                store.diagnostics.record(
                    DiagnosticLevel.ERROR,
                    DiagnosticEvent.RUNTIME_PHASE,
                    TransferFields.failureFields(
                        code = failure.code,
                        reason = currentStep,
                        availableBytes = failureAvailableBytes,
                        details = failure.details,
                    ),
                )
            }
            throw failure
        } finally {
            installLock.unlock()
        }
    }

    fun cancelInstall() {
        cancellationRequested.set(true)
        http.cancelAll()
    }

    fun resetWorkspace() = RuntimeSharedInbox.withLock {
        if (!installLock.tryLock()) throw RuntimeFailure("INSTALL_IN_PROGRESS", "安装期间不能重置运行时")
        try {
            if (!RuntimeFiles.isDirectoryNoFollow(store.runtimeParent)) {
                ensureDirectory(store.runtimeParent, createParents = true, message = "无法准备运行时目录")
            }
            val pending = if (hasInterruptedPromotion()) runCatching { readPromotionJournal() }.getOrNull() else null
            val nonce = if (pending?.step == RESET_STEP) {
                pending.nonce
            } else {
                // An explicit reset can proceed even when the previous promotion cannot be recovered.
                // Its preserve and terminal backup directories remain available for reinstallation.
                RuntimeTerminalPluginBackup.checkNewBackupCapacity(store.currentRoot)
                UUID.randomUUID().toString().also { recordPromotion(it, RESET_STEP) }
            }
            finishReset(nonce)
        } finally {
            installLock.unlock()
        }
    }

    private fun finishReset(nonce: String) {
        // The same staging directory is reused if the process stopped after moving user data.
        stageUserDataBeforeRemoval(writeEmptyReport = false, nonce = nonce)
        cleanTransientWorkspaces()
        retireStaleResidue()
        cleanResumeFilesExcept(null)
        cleanupIfPresent(store.backupManifest)
        cleanupIfPresent(store.backupRoot)
        cleanupIfPresent(store.retainedManifest)
        cleanupIfPresent(store.retainedRoot)
        cleanupIfPresent(store.currentManifest)
        cleanupIfPresent(store.currentRoot)
        store.updateInstalledManifest(null)
        store.invalidateRetainedManifest()
        status.refreshIdle()
        Files.deleteIfExists(promotionJournal.toPath())
        recordRuntimeInventory("reset")
    }

    /**
     * 切换到保留下来的上一版本（`retained*`）。
     *
     * 实现上就是一次没有下载、没有解压的提升：源目录是上一版本的根目录，访客用户数据照旧跨过去。
     * 成功后原来那一版会被旋转进 `retained*`（见 [retainPreviousRoot]），所以同一个入口可以来回切换，
     * 不需要为「切回去」再写一条独立路径。
     *
     * 调用方（[MobileRuntimeController]）负责保证此刻没有 Harness 或终端在运行。
     */
    fun switchToRetained() {
        if (!installLock.tryLock()) throw RuntimeFailure("INSTALL_IN_PROGRESS", "安装期间不能切换运行时版本")
        try {
            cancellationRequested.set(false)
            prepareRuntimeParent()
            // 先读清单：既能拿到切换后的版本信息，也能在缺清单时提前失败（此时还没动过任何文件）。
            val retainedManifest = store.retainedManifest()
                ?: throw RuntimeFailure("RUNTIME_PREVIOUS_MISSING", "没有可切换的上一版本")
            if (!RuntimeFiles.isDirectoryNoFollow(store.currentRoot) ||
                !RuntimeFiles.existsNoFollow(store.currentManifest)
            ) {
                throw RuntimeFailure("RUNTIME_VERSION_SWITCH_UNAVAILABLE", "当前运行时不可用，无法切换版本")
            }
            RuntimeTerminalPluginBackup.checkNewBackupCapacity(store.currentRoot)
            status.update(RuntimePhase.PREPARING)
            promoteRuntime(store.retainedRoot, store.retainedManifest)
            store.updateInstalledManifest(retainedManifest)
            status.update(RuntimePhase.READY)
        } catch (error: Throwable) {
            status.refreshIdle()
            throw error as? RuntimeFailure
                ?: RuntimeFailure("RUNTIME_VERSION_SWITCH_FAILED", "无法切换到上一版本", error)
        } finally {
            installLock.unlock()
        }
    }

    /**
     * 删除保留下来的上一版本，交还它占用的磁盘空间。
     *
     * 只删 `retained*`：当前运行时不受影响，而且下一次安装仍会重新留下一个回滚点。
     */
    fun deleteRetained() {
        if (!installLock.tryLock()) throw RuntimeFailure("INSTALL_IN_PROGRESS", "安装期间不能删除运行时版本")
        try {
            if (hasInterruptedPromotion()) {
                throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "请先完成运行时恢复，再删除上一版本")
            }
            val hasRoot = RuntimeFiles.existsNoFollow(store.retainedRoot)
            val hasManifest = RuntimeFiles.existsNoFollow(store.retainedManifest)
            if (!hasRoot && !hasManifest) {
                throw RuntimeFailure("RUNTIME_PREVIOUS_MISSING", "没有可删除的上一版本")
            }
            cleanupIfPresent(store.retainedManifest)
            cleanupIfPresent(store.retainedRoot)
            store.invalidateRetainedManifest()
        } finally {
            installLock.unlock()
        }
    }

    /**
     * 指纹比对：目标清单与已安装清单的 rootfs 摘要一致时视为已是最新，
     * 跳过下载与解压（防重复安装，也防内嵌快照覆盖在线更新）。
     */
    private fun isCurrent(manifest: RuntimeManifest): Boolean {
        val installed = store.installedManifest() ?: return false
        if (installed.rootfs.sha256 != manifest.rootfs.sha256) return false
        return try {
            RootfsIntegrity.verifyLinks(store.currentRoot, "ROOTFS_LINKS_CORRUPTED")
            true
        } catch (_: RuntimeFailure) {
            false
        }
    }

    internal fun hasInterruptedPromotion(): Boolean = RuntimeFiles.existsNoFollow(promotionJournal)

    /** 启动只回放该次提升，显式重置或旧回填冲突留下的数据仍由原入口管理。 */
    internal fun recoverPendingPromotion(): Boolean {
        if (!hasInterruptedPromotion()) return false
        if (!installLock.tryLock()) throw RuntimeFailure(RuntimeOperationGate.BUSY_CODE, "运行时安装正在进行")
        try {
            return RuntimeSharedInbox.withLock {
                if (!hasInterruptedPromotion()) return@withLock false
                val (nonce, step) = readPromotionJournal()
                if (step == RESET_STEP) {
                    finishReset(nonce)
                    return@withLock true
                }
                if (step == RETAIN_STEP) {
                    if (!finishRetainingPreviousRoot()) return@withLock false
                    return@withLock true
                }
                val preservedRoot = File(store.runtimeParent, RuntimePreservePolicy.preserveDirectoryName(nonce))
                val terminalBackup = RuntimeTerminalPluginBackup.handle(store.runtimeParent, nonce)
                recoverRuntimePair(File(store.runtimeParent, step))
                if (store.installedManifest() != null) {
                    if (RuntimeFiles.isDirectoryNoFollow(preservedRoot)) restorePreservedWorkspaces(listOf(preservedRoot))
                    RuntimeTerminalPluginBackup.restore(terminalBackup, store.currentRoot, strict = true)
                }
                retainPreviousRoot(nonce)
            }
        } finally {
            installLock.unlock()
        }
    }

    private data class PromotionJournal(val nonce: String, val step: String)

    private fun recordPromotion(nonce: String, step: String) {
        val pending = Files.createTempFile(store.runtimeParent.toPath(), "promotion-", ".tmp")
        try {
            FileChannel.open(pending, StandardOpenOption.WRITE).use { channel ->
                val output = Channels.newOutputStream(channel)
                output.write("$nonce\n$step\n".toByteArray(Charsets.UTF_8))
                output.flush()
                channel.force(true)
            }
            Files.move(pending, promotionJournal.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(pending)
        }
    }

    private fun readPromotionJournal(): PromotionJournal {
        val values = Files.newInputStream(promotionJournal.toPath(), LinkOption.NOFOLLOW_LINKS).use {
            val bytes = ByteArray(256)
            var size = 0
            while (size < bytes.size) {
                val count = it.read(bytes, size, bytes.size - size)
                if (count < 0) break
                size += count
            }
            if (size == bytes.size) throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "运行时更新恢复记录无效")
            bytes.decodeToString(endIndex = size).trimEnd().split('\n')
        }
        val nonce = values.getOrNull(0)
        val step = values.getOrNull(1)
        if (values.size != 2 || nonce == null || !UUID_SUFFIX.matches(nonce) || step == null ||
            (step != RESET_STEP && step != RETAIN_STEP &&
                step != store.retainedManifest.name && !STAGING_MANIFEST_NAME.matches(step))
        ) {
            throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "运行时更新恢复记录无效")
        }
        return PromotionJournal(nonce, step)
    }

    private fun loadManifest(source: RuntimeSource): RuntimeManifest {
        source.libraryId?.let { return RuntimeLibrary(store).manifest(it) }
        if (source.isBundled) {
            val bytes = try {
                store.openBundledManifest().use {
                    readBounded(it, RuntimeLimits.MAX_MANIFEST_BYTES)
                }
            } catch (failure: RuntimeFailure) {
                if (failure.code == "BUNDLED_RUNTIME_MISSING") {
                    throw RuntimeFailure(
                        "RUNTIME_SOURCE_NEEDED",
                        "本 APK 未内置运行时，请在线下载并安装",
                        failure,
                    )
                }
                throw failure
            }
            return RuntimeManifest.parse(bytes)
        }
        val manifestUrl = source.manifestUrl
            ?: throw RuntimeFailure("SOURCE_INCOMPLETE", "运行时来源无效")
        val manifestSha256 = source.manifestSha256
            ?: throw RuntimeFailure("SOURCE_INCOMPLETE", "运行时来源无效")
        val bytes = http.downloadBytes(
            manifestUrl,
            manifestSha256,
            RuntimeLimits.MAX_MANIFEST_BYTES,
        )
        return RuntimeManifest.parse(bytes, manifestUrl.host)
    }

    private fun copyBundledRootfs(
        destination: File,
        artifact: RootfsArtifact,
        onProgress: (Long) -> Unit,
    ) {
        val digest = MessageDigest.getInstance("SHA-256")
        var written = 0L
        try {
            store.openBundledRootfs().use { input ->
                FileChannel.open(
                    destination.toPath(),
                    StandardOpenOption.CREATE_NEW,
                    StandardOpenOption.WRITE,
                    LinkOption.NOFOLLOW_LINKS,
                ).use { channel ->
                    BufferedOutputStream(Channels.newOutputStream(channel), BUFFER_SIZE).use { output ->
                        val buffer = ByteArray(BUFFER_SIZE)
                        while (true) {
                            checkCancellation()
                            val read = input.read(buffer)
                            if (read < 0) break
                            if (read == 0) continue
                            if (written > artifact.compressedBytes - read) {
                                throw RuntimeFailure(
                                    "ARCHIVE_SIZE_MISMATCH",
                                    "APK 内置运行时归档大小无效",
                                    details = TransferFields.of(artifact.compressedBytes, written),
                                )
                            }
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            written += read
                            onProgress(written)
                        }
                        output.flush()
                        channel.force(true)
                    }
                }
            }
        } catch (error: Throwable) {
            // install() samples free space and owns cleanup of this private workspace.
            if (error is RuntimeFailure) {
                if (error.code == "BUNDLED_RUNTIME_MISSING") {
                    throw RuntimeFailure(
                        "RUNTIME_SOURCE_NEEDED",
                        "本 APK 未内置运行时，请在线下载并安装",
                        error,
                    )
                }
                throw error
            }
            // 读资产抛错时也带上已写入的字节数：它是「读到一半才失败」还是「一开始就读不了」的唯一证据。
            throw RuntimeFailure(
                "BUNDLED_RUNTIME_READ_FAILED",
                "无法读取 APK 内置运行时",
                error,
                TransferFields.of(artifact.compressedBytes, written),
            )
        }
        val digestOk = digest.digest().toLowerHex() == artifact.sha256
        if (written != artifact.compressedBytes || !digestOk) {
            throw RuntimeFailure(
                "ARCHIVE_DIGEST_MISMATCH",
                "APK 内置运行时完整性校验失败",
                details = TransferFields.of(artifact.compressedBytes, written, digestOk),
            )
        }
    }

    private fun readBounded(input: InputStream, maximumBytes: Int): ByteArray {
        val output = ByteArrayOutputStream(minOf(maximumBytes, 16 * 1024))
        val buffer = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            checkCancellation()
            val read = input.read(buffer)
            if (read < 0) break
            if (read == 0) continue
            total += read
            if (total > maximumBytes) {
                throw RuntimeFailure("MANIFEST_SIZE_INVALID", "APK 内置运行时清单大小无效")
            }
            output.write(buffer, 0, read)
        }
        if (total == 0) throw RuntimeFailure("MANIFEST_SIZE_INVALID", "APK 内置运行时清单为空")
        return output.toByteArray()
    }

    private fun ByteArray.toLowerHex(): String {
        val digits = "0123456789abcdef"
        val result = CharArray(size * 2)
        forEachIndexed { index, byte ->
            val value = byte.toInt() and 0xff
            result[index * 2] = digits[value ushr 4]
            result[index * 2 + 1] = digits[value and 0x0f]
        }
        return result.concatToString()
    }

    private fun prepareRuntimeParent() = RuntimeSharedInbox.withLock {
        currentStep = "parent_check"
        if (!RuntimeFiles.existsNoFollow(store.runtimeParent)) {
            Files.createDirectory(store.runtimeParent.toPath())
        } else if (!RuntimeFiles.isDirectoryNoFollow(store.runtimeParent)) {
            throw RuntimeFailure("FILESYSTEM_ERROR", "运行时父路径不是目录")
        }
        currentStep = "recovery"
        recoverPendingPromotion()
        if (hasInterruptedPromotion()) {
            throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "上一版本尚未整理完成，请稍后重试")
        }
        recoverInterruptedPromotion()
        prepareSharedInbox()
        currentStep = "transient_cleanup"
        cleanTransientWorkspaces()
        currentStep = "parent_ready"
    }

    private fun createWorkspace(manifest: RuntimeManifest, bundled: Boolean): Workspace {
        val nonce = UUID.randomUUID().toString()
        val stagingRoot = File(store.runtimeParent, "staging-$nonce")
        val stagingManifest = File(store.runtimeParent, "manifest-$nonce.json")
        val resumeName = if (bundled) null else "rootfs-${manifest.rootfs.sha256}.part"
        cleanResumeFilesExcept(resumeName)
        val archivePart = File(store.runtimeParent, resumeName ?: "download-$nonce.part")
        // The extractor itself creates the root with CREATE_NEW-style directory semantics.
        return Workspace(stagingRoot, stagingManifest, archivePart, preserveArchiveOnFailure = !bundled)
    }

    private fun recoverInterruptedPromotion() {
        // 中断的提升可能把用户数据留在 preserve-* 暂存目录里：这些目录不具备"暂存文件"语义，
        // 绝不能被 cleanTransientWorkspaces 之类清理掉，只能回填或原样保留。
        currentStep = "recovery_scan"
        val preservedRoots = preservedWorkspaces()
        val pendingTerminalPlugins = RuntimeTerminalPluginBackup.pending(store.runtimeParent)
        recoverRuntimePair()
        if (store.installedManifest() != null && preservedRoots.isEmpty() && pendingTerminalPlugins.isEmpty()) {
            currentStep = "recovery_drop_backup"
            retireIfPresent(store.backupManifest, "backup_manifest")
            retireIfPresent(store.backupRoot, "backup_root")
        }
        currentStep = "restore_preserved"
        restorePreservedWorkspaces(preservedRoots)
        currentStep = "restore_terminal_plugins"
        restorePendingTerminalPlugins()
        currentStep = "retained_slot"
        reconcileRetainedSlot()
    }

    private fun recoverRuntimePair(promotedManifest: File? = null) {
        val currentRoot = RuntimeFiles.existsNoFollow(store.currentRoot)
        val currentManifest = RuntimeFiles.existsNoFollow(store.currentManifest)
        val backupRoot = RuntimeFiles.existsNoFollow(store.backupRoot)
        val backupManifest = RuntimeFiles.existsNoFollow(store.backupManifest)
        val recovery = RuntimePreservePolicy.interruptedPairRecovery(
            currentRoot, currentManifest, backupRoot, backupManifest,
            journaled = promotedManifest != null,
            promotionManifest = promotedManifest?.let(RuntimeFiles::existsNoFollow) == true,
        )
        try {
            when (recovery) {
                RuntimePreservePolicy.PairRecovery.KEEP -> Unit
                RuntimePreservePolicy.PairRecovery.RESTORE_ROOT -> {
                    currentStep = "recovery_rename_backup"
                    Os.rename(store.backupRoot.absolutePath, store.currentRoot.absolutePath)
                }
                RuntimePreservePolicy.PairRecovery.RESTORE_PAIR -> {
                    currentStep = "recovery_adopt_backup"
                    if (currentRoot) {
                        if (promotedManifest == store.retainedManifest &&
                            !RuntimeFiles.existsNoFollow(store.retainedRoot) &&
                            RuntimeFiles.existsNoFollow(store.retainedManifest)
                        ) {
                            Os.rename(store.currentRoot.absolutePath, store.retainedRoot.absolutePath)
                        } else {
                            retireIfPresent(store.currentRoot, "current_root")
                        }
                    }
                    Os.rename(store.backupRoot.absolutePath, store.currentRoot.absolutePath)
                    Os.rename(store.backupManifest.absolutePath, store.currentManifest.absolutePath)
                }
                RuntimePreservePolicy.PairRecovery.RESTORE_MANIFEST -> {
                    currentStep = "recovery_restore_manifest"
                    Os.rename(store.backupManifest.absolutePath, store.currentManifest.absolutePath)
                }
                RuntimePreservePolicy.PairRecovery.FINISH_PROMOTION -> {
                    currentStep = "recovery_finish_first_install"
                    Os.rename(checkNotNull(promotedManifest).absolutePath, store.currentManifest.absolutePath)
                }
                RuntimePreservePolicy.PairRecovery.CLEAN_INCOMPLETE -> {
                    currentStep = "recovery_clear_all"
                    retireIfPresent(store.currentManifest, "current_manifest")
                    retireIfPresent(store.currentRoot, "current_root")
                    retireIfPresent(store.backupManifest, "backup_manifest")
                    retireIfPresent(store.backupRoot, "backup_root")
                }
            }
        } catch (error: ErrnoException) {
            throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "无法恢复中断的运行时安装", error)
        } finally {
            store.invalidateInstalledManifest()
        }
    }

    /**
     * 让「上一版本槽」自洽：`retained*` 只有在根目录与清单同时存在时才可用。
     *
     * 旋转期间被杀进程可能只留下其中一半（例如根目录已改名、清单还没改名）：这种半份副本
     * 既不能切换，也不该继续占着数百 MB 磁盘，在这里直接丢弃。丢弃是安全的：清单缺失就意味着
     * 这份副本已经无法被提升（提升需要清单里的摘要与入口定义）。
     */
    private fun reconcileRetainedSlot() {
        val hasRoot = RuntimeFiles.existsNoFollow(store.retainedRoot)
        val hasManifest = RuntimeFiles.existsNoFollow(store.retainedManifest)
        if (hasRoot != hasManifest) {
            try {
                cleanupIfPresent(store.retainedManifest)
                cleanupIfPresent(store.retainedRoot)
            } catch (_: Exception) {
                // 清理失败就留到下次启动：半份副本不会被界面当成可用版本。
            }
        }
        store.invalidateRetainedManifest()
    }

    /**
     * 把中断的提升留在 `preserve-*` 里的用户数据放回当前根目录。
     *
     * 冲突判定与提升时完全一致：能放回的全部放回，放不回的原样留在暂存目录里，
     * 并以受控错误码失败——绝不静默丢在一边，也绝不覆盖新运行时里的同名项。
     * 当前根目录不可用时（例如根目录已被清理）不在此处理：接下来的提升会把新根目录
     * 建好，再由提升流程接手这些暂存目录。
     */
    private fun restorePreservedWorkspaces(preservedRoots: List<File>) {
        if (preservedRoots.isEmpty()) return
        if (!RuntimeFiles.isDirectoryNoFollow(store.currentRoot)) return
        for (preservedRoot in preservedRoots) {
            val outcome = restorePreservedDirectory(preservedRoot, store.currentRoot, strict = true)
            if (outcome.unplaced.isNotEmpty()) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", unpreservedMessage(outcome.unplaced))
            }
        }
    }

    /**
     * 把一份已就位的运行时提升为当前运行时，并保证访客用户数据跨版本存活。
     *
     * 两个入口共用它：安装（源是刚解压好的 `staging-*`）与版本切换（源是保留下来的 `retained`）。
     * 两者在文件系统上的形状完全一样——一个根目录加一份清单——所以提升逻辑只应有一份。
     *
     * 顺序（见 `docs/design/运行时更新与数据保留.md` 的实现约定 2）：
     * 1. 备份旧根目录**之前**，先把白名单用户数据移出到 `preserve-<uuid>`；
     * 2. 备份旧根目录与清单，提升新根目录与清单；
     * 3. 把用户数据回填到新根目录的同一相对路径；**只有全部回填成功**才把被换下来的旧版本
     *    旋转到 `retained*`（见 [retainPreviousRoot]）。
     */
    private fun promoteRuntime(sourceRoot: File, sourceManifest: File) = RuntimeSharedInbox.withLock {
        val nonce = UUID.randomUUID().toString()
        recordPromotion(nonce, sourceManifest.name)
        val staged = stageUserDataBeforeRemoval(writeEmptyReport = true, nonce = nonce)
        val preservedRoot = staged.preservedRoot
        val moved = staged.moved
        val terminalBackup = staged.terminalBackup
        val progress = RuntimePreservePolicy.PromotionProgress()

        // 阶段二：备份旧运行时，提升新运行时。
        try {
            if (RuntimeFiles.existsNoFollow(store.currentRoot)) {
                Os.rename(store.currentRoot.absolutePath, store.backupRoot.absolutePath)
                progress.rootBackedUp = true
            }
            if (RuntimeFiles.existsNoFollow(store.currentManifest)) {
                Os.rename(store.currentManifest.absolutePath, store.backupManifest.absolutePath)
                progress.manifestBackedUp = true
            }
            Os.rename(sourceRoot.absolutePath, store.currentRoot.absolutePath)
            progress.rootPromoted = true
            Os.rename(sourceManifest.absolutePath, store.currentManifest.absolutePath)
            progress.manifestPromoted = true
        } catch (error: Throwable) {
            rollbackPromotion(progress, sourceRoot, preservedRoot, moved, terminalBackup)
            throw error as? RuntimeFailure
                ?: RuntimeFailure("RUNTIME_PROMOTION_FAILED", "无法启用新运行时", error)
        }

        // 阶段三：回填用户数据。合并后仍搬不动的项（与文件同名、符号链接）会留下并抛受控错误码，
        // 并保留 backupRoot 供排查或人工取回。
        val unplaced = mutableListOf<String>()
        val restore = restorePreservedDirectory(preservedRoot, store.currentRoot, strict = true)
        unplaced += restore.unplaced
        terminalBackup?.let { RuntimeTerminalPluginBackup.restore(it, store.currentRoot, strict = true) }
        if (unplaced.isNotEmpty()) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", unpreservedMessage(unplaced))
        }
        restorePendingTerminalPlugins(skipDirectory = terminalBackup?.directory)
        // 中断遗留、且恢复流程当时没有可回填根目录的暂存目录，由新根目录一并接手。
        for (leftover in preservedWorkspaces()) {
            if (leftover.absolutePath == preservedRoot.absolutePath) continue
            unplaced += restorePreservedDirectory(leftover, store.currentRoot, strict = true).unplaced
        }
        if (unplaced.isNotEmpty()) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", unpreservedMessage(unplaced))
        }
        retainPreviousRoot(nonce)
        prepareSharedInbox()
    }

    private fun prepareSharedInbox() {
        val sharedInbox = RuntimeSharedInbox(store)
        // 收件箱不可用时保留暂存原件，不把已完成的运行时安装错误标成失败。
        runCatching { sharedInbox.prepareWorkspace() }
        sharedInbox.deliver()
    }

    /**
     * 把刚被换下来的旧运行时从 `previous*`（提升期间瞬时槽）旋转到 `retained*`（上一版本槽）。
     *
     * 这就是「安装成功后旧版本不再被删掉」的位置：安装或切换成功时保留一份可回退的副本，
     * 代价是一份根目录的磁盘占用（约数百 MB），由界面上的「删除上一版本」交还给用户决定。
     *
     * 根目录和清单分别转移。记录保留到两个文件都就位，重试从磁盘上尚未完成的步骤继续。
     */
    private fun retainPreviousRoot(nonce: String): Boolean {
        val hasBackup = RuntimeFiles.existsNoFollow(store.backupRoot) && RuntimeFiles.existsNoFollow(store.backupManifest)
        if (hasBackup) {
            try {
                recordPromotion(nonce, RETAIN_STEP)
            } catch (error: Exception) {
                recordRetainedFailure(error)
                return false
            }
            return finishRetainingPreviousRoot()
        }
        Files.deleteIfExists(promotionJournal.toPath())
        return true
    }

    private fun finishRetainingPreviousRoot(): Boolean {
        try {
            when (RuntimePreservePolicy.retainedRecovery(
                RuntimeFiles.isDirectoryNoFollow(store.backupRoot),
                RuntimeFiles.existsNoFollow(store.backupManifest),
                RuntimeFiles.isDirectoryNoFollow(store.retainedRoot),
                RuntimeFiles.existsNoFollow(store.retainedManifest),
            )) {
                RuntimePreservePolicy.RetainedRecovery.REPLACE -> {
                    cleanupIfPresent(store.retainedManifest)
                    cleanupIfPresent(store.retainedRoot)
                    Os.rename(store.backupRoot.absolutePath, store.retainedRoot.absolutePath)
                    Os.rename(store.backupManifest.absolutePath, store.retainedManifest.absolutePath)
                }
                RuntimePreservePolicy.RetainedRecovery.FINISH_MANIFEST -> {
                    Os.rename(store.backupManifest.absolutePath, store.retainedManifest.absolutePath)
                }
                RuntimePreservePolicy.RetainedRecovery.COMPLETE -> Unit
                RuntimePreservePolicy.RetainedRecovery.INCOMPLETE -> {
                    throw RuntimeFailure("RUNTIME_RECOVERY_FAILED", "上一版本根目录或清单缺失")
                }
            }
            Files.deleteIfExists(promotionJournal.toPath())
            return true
        } catch (error: Exception) {
            recordRetainedFailure(error)
            return false
        } finally {
            store.invalidateRetainedManifest()
        }
    }

    private fun recordRetainedFailure(error: Exception) {
        store.diagnostics.record(
            DiagnosticLevel.WARN,
            DiagnosticEvent.RUNTIME_PHASE,
            mapOf("phase" to "cleanup", "reason" to "retained_slot", "code" to RuntimeRetireTokens.of(error)),
        )
    }

    /**
     * 回滚到提升之前的旧运行时，并把已移出的用户数据放回恢复出来的旧根目录
     * （实现约定 3：否则「回滚」本身就在丢数据）。
     *
     * 该做什么由 [RuntimePreservePolicy.rollbackPlan] 这个纯逻辑函数决定；
     * 本方法只负责把动作落到文件系统上，并且**不得抛出**：它是在提升失败的 catch 分支里调用的，
     * 抛出会掩盖真正的失败原因。
     */
    private fun rollbackPromotion(
        progress: RuntimePreservePolicy.PromotionProgress,
        sourceRoot: File,
        preservedRoot: File,
        moved: List<String>,
        terminalBackup: RuntimeTerminalPluginBackup.Handle?,
    ) {
        val plan = RuntimePreservePolicy.rollbackPlan(progress, moved.size)
        try {
            if (plan.removePromotedRoot) {
                if (sourceRoot == store.retainedRoot) {
                    Os.rename(store.currentRoot.absolutePath, store.retainedRoot.absolutePath)
                } else {
                    cleanupIfPresent(store.currentRoot)
                }
            }
            if (plan.removePromotedManifest) cleanupIfPresent(store.currentManifest)
        } catch (_: Exception) {
            // 清理刚提升上来的新运行时失败：仍然继续尝试恢复旧运行时。
        }
        try {
            if (plan.restoreBackedUpRoot && RuntimeFiles.existsNoFollow(store.backupRoot)) {
                Os.rename(store.backupRoot.absolutePath, store.currentRoot.absolutePath)
            }
            if (plan.restoreBackedUpManifest && RuntimeFiles.existsNoFollow(store.backupManifest)) {
                Os.rename(store.backupManifest.absolutePath, store.currentManifest.absolutePath)
            }
        } catch (_: ErrnoException) {
            // Recovery remains confined to the private runtime parent and is retried by reset/install.
        }
        // 旧根目录恢复成功后，把用户数据和终端插件放回它们原来的位置。
        if (RuntimeFiles.isDirectoryNoFollow(store.currentRoot)) {
            if (plan.restorePreservedItems) {
                try {
                    restorePreservedDirectory(preservedRoot, store.currentRoot, strict = false)
                } catch (_: Exception) {
                    // 回滚已经尽力：暂存目录留在原处，用户数据不会消失，由下次安装或重置处理。
                }
            }
            terminalBackup?.let { runCatching { RuntimeTerminalPluginBackup.restore(it, store.currentRoot, strict = false) } }
        }
    }

    /** 回放设备重启/进程中断或重置留下的终端插件备份；冲突时保留备份并让上层显示受控错误。 */
    private fun restorePendingTerminalPlugins(skipDirectory: File? = null) {
        if (!RuntimeFiles.isDirectoryNoFollow(store.currentRoot)) return
        for (backup in RuntimeTerminalPluginBackup.pending(store.runtimeParent)) {
            if (skipDirectory != null && backup.directory.absolutePath == skipDirectory.absolutePath) continue
            RuntimeTerminalPluginBackup.restore(backup, store.currentRoot, strict = true)
        }
    }

    private fun cleanupWorkspace(workspace: Workspace, preserveArchive: Boolean = false) {
        if (!preserveArchive) cleanupIfPresent(workspace.archivePart)
        cleanupIfPresent(workspace.stagingManifest)
        cleanupIfPresent(workspace.stagingRoot)
    }

    private fun cleanTransientWorkspaces() {
        val children = store.runtimeParent.listFiles() ?: return
        for (child in children) {
            val name = child.name
            if (
                (name.startsWith("staging-") && UUID_SUFFIX.matches(name.removePrefix("staging-"))) ||
                (name.startsWith("manifest-") && name.endsWith(".json") && UUID_SUFFIX.matches(name.removePrefix("manifest-").removeSuffix(".json"))) ||
                (name.startsWith("download-") && name.endsWith(".part") && UUID_SUFFIX.matches(name.removePrefix("download-").removeSuffix(".part")))
            ) {
                retireIfPresent(child, "transient")
            }
        }
        // 注意：`preserve-*` 目录**不在此列**。它装的是用户数据，在更新与重置前均会被暂存保留。
    }

    private data class StagedPreservation(
        val preservedRoot: File,
        val moved: List<String>,
        val terminalBackup: RuntimeTerminalPluginBackup.Handle?,
    )

    /**
     * 在替换或重置旧根目录之前，把白名单用户数据（`root`）与终端插件移出到 `preserve-*` / 终端备份目录。
     * 半途失败时尽力把已移出的数据放回原根目录；放不回的原样留在暂存目录里，绝不删除。
     */
    private fun stageUserDataBeforeRemoval(
        writeEmptyReport: Boolean,
        nonce: String = UUID.randomUUID().toString(),
    ): StagedPreservation {
        val preservedPaths = RuntimePreservePolicy.preservedPaths()
        val preservedRoot = File(
            store.runtimeParent,
            RuntimePreservePolicy.preserveDirectoryName(nonce),
        )
        val moved = mutableListOf<String>()
        var terminalBackup: RuntimeTerminalPluginBackup.Handle? = null
        try {
            terminalBackup = RuntimeTerminalPluginBackup.backup(store.runtimeParent, store.currentRoot, nonce)
            movePreservedItems(store.currentRoot, preservedRoot, moved, preservedPaths)
            if (writeEmptyReport || moved.isNotEmpty()) {
                writePreserveReport(preservedRoot, preservedPaths, restored = 0, merged = 0, conflicts = emptyList())
            }
        } catch (error: Throwable) {
            try {
                restorePreservedDirectory(preservedRoot, store.currentRoot, strict = false)
            } catch (_: Exception) {
                // 放回失败时数据仍在 preserve-* 目录里，比让它随失败一起消失安全得多。
            }
            terminalBackup?.let { runCatching { RuntimeTerminalPluginBackup.restore(it, store.currentRoot, strict = false) } }
            throw error as? RuntimeFailure
                ?: RuntimeFailure("RUNTIME_PLUGIN_BACKUP_FAILED", "无法备份旧运行时中的终端插件", error)
        }
        return StagedPreservation(preservedRoot, moved, terminalBackup)
    }

    /** 运行时父目录下遗留的用户数据暂存目录（中断的提升或重置留下的）。 */
    private fun preservedWorkspaces(): List<File> =
        (store.runtimeParent.listFiles() ?: emptyArray())
            .filter { RuntimePreservePolicy.isPreserveDirectoryName(it.name) }
            .sortedBy { it.name }

    /**
     * 把旧根目录里的白名单用户数据移出到 `preserve-*` 暂存目录。
     * 每条移动成功后才记入 `moved`：半途失败时调用方据此把已移出的数据放回原处。
     */
    private fun movePreservedItems(
        sourceRoot: File,
        preservedRoot: File,
        moved: MutableList<String>,
        paths: Map<String, String>,
    ) {
        if (!RuntimeFiles.isDirectoryNoFollow(sourceRoot)) return
        for ((name, relative) in paths) {
            val source = File(sourceRoot, relative)
            if (!RuntimeFiles.existsNoFollow(source)) continue
            ensureDirectory(preservedRoot, createParents = false, message = "无法创建用户数据暂存目录")
            renameUserData(source, File(preservedRoot, name))
            moved += name
        }
    }

    /** 暂存目录里当前实际存在的白名单条目：不依赖持久化台账，可跨进程中断恢复。 */
    private fun pendingPreservedNames(preservedRoot: File, paths: Map<String, String>): List<String> =
        paths.keys.filter { RuntimeFiles.existsNoFollow(File(preservedRoot, it)) }

    /** 一次回填的结果：整体放回的项数、合并进去的条目数，以及仍留在暂存目录里的项。 */
    private data class RestoreOutcome(
        val unplaced: List<String>,
        val restored: Int = 0,
        val merged: Int = 0,
        val conflicts: List<String> = emptyList(),
    )

    /**
     * 暂存目录对应的槽位清单：优先读它自己带的 `preserve-report.json`。
     *
     * 为什么不能只用当前默认值：扩展工作区槽位（`workspace-2`…）的路径只写在清单里，
     * 按默认清单回填会把它们当成陌生条目永远留在暂存目录。清单读不出来时退回默认清单。
     */
    private fun preservedPathsFor(preservedRoot: File): Map<String, String> {
        val text = try {
            File(preservedRoot, RuntimePreservePolicy.REPORT_FILE_NAME)
                .takeIf { RuntimeFiles.existsNoFollow(it) }
                ?.readText(Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
        return RuntimePreservePolicy.parseReportPaths(text) ?: RuntimePreservePolicy.restoreSlots()
    }

    /** 写回填清单（先写临时文件再原子改名）。清单写不进去不算失败：数据本身已经就位。 */
    private fun writePreserveReport(
        preservedRoot: File,
        paths: Map<String, String>,
        restored: Int,
        merged: Int,
        conflicts: List<String>,
    ) {
        try {
            ensureDirectory(preservedRoot, createParents = true, message = "无法创建用户数据暂存目录")
            val target = File(preservedRoot, RuntimePreservePolicy.REPORT_FILE_NAME)
            val pending = File(preservedRoot, RuntimePreservePolicy.REPORT_FILE_NAME + ".tmp")
            pending.writeText(
                RuntimePreservePolicy.reportJson(paths, restored, merged, conflicts),
                Charsets.UTF_8,
            )
            Os.rename(pending.absolutePath, target.absolutePath)
        } catch (_: Exception) {
            // 清单只是可读性与中断恢复的辅助：写不进去也不能让整次更新失败。
            File(preservedRoot, RuntimePreservePolicy.REPORT_FILE_NAME + ".tmp").delete()
        }
    }

    /**
     * 把单个 `preserve-*` 目录里的用户数据回填到目标根目录。
     *
     * 冲突判定与提升时完全一致：能放回的放回、能合并的逐项合并，搬不动的原样留在暂存目录里，
     * 并把结果写进清单——绝不静默丢在一边，也绝不覆盖新运行时里的同名项。
     */
    private fun restorePreservedDirectory(
        preservedRoot: File,
        targetRoot: File,
        strict: Boolean,
    ): RestoreOutcome {
        val paths = preservedPathsFor(preservedRoot)
        val names = pendingPreservedNames(preservedRoot, paths)
        // 旧版本（或更新版本）留下的、当前清单里没有的条目：**不认领也不删除**。
        // 老版本装出来的 `preserve-*` 没有清单，槽位是老的 7 项——这些都在默认清单里；
        // 反过来，新版本写入的 `workspace-2` 之类被老版本应用接手时才会落进这里。
        // 丢掉它们等于丢用户数据；让更新失败又太苛刻，所以原样留在暂存目录，由「数据保留」页展示。
        val unknown = unknownSlots(preservedRoot, paths)
        if (names.isEmpty() && unknown.isEmpty()) {
            removePreservedDirectoryQuietly(preservedRoot)
            return RestoreOutcome(emptyList())
        }
        // 目标根目录不可用：整个暂存目录原样保留，由调用方决定后续处理。
        if (!RuntimeFiles.isDirectoryNoFollow(targetRoot)) return RestoreOutcome(names)
        val outcome = restorePreservedItems(preservedRoot, targetRoot, names, paths, strict)
        if (outcome.unplaced.isEmpty() && outcome.conflicts.isEmpty() && unknown.isEmpty()) {
            removePreservedDirectoryQuietly(preservedRoot)
        } else {
            // 有搬运不动的项：把结果刷新到清单里，用户/界面据此找到它们。
            writePreserveReport(preservedRoot, paths, outcome.restored, outcome.merged, outcome.conflicts + unknown)
        }
        return outcome
    }

    /** 暂存目录里既不在当前清单、也不是回填清单自身的条目名。 */
    private fun unknownSlots(preservedRoot: File, paths: Map<String, String>): List<String> =
        (preservedRoot.listFiles() ?: emptyArray())
            .map { it.name }
            .filter { it != RuntimePreservePolicy.REPORT_FILE_NAME && !paths.containsKey(it) }
            .sorted()

    /**
     * 按实现约定 4 把暂存目录里的条目回填到目标根目录。
     *
     * 非空同名目录走 `MERGE`：逐项搬移、同名不覆盖；搬不动的那几项留在暂存目录并记进清单。
     * `strict = false` 时把所有失败折算成「未回填」，供回滚等不允许抛出的路径使用。
     */
    private fun restorePreservedItems(
        preservedRoot: File,
        targetRoot: File,
        names: List<String>,
        paths: Map<String, String>,
        strict: Boolean,
    ): RestoreOutcome {
        val unplaced = mutableListOf<String>()
        val conflicts = mutableListOf<String>()
        var restored = 0
        var merged = 0
        for (name in names) {
            val relative = paths[name] ?: continue
            val source = File(preservedRoot, name)
            if (!RuntimeFiles.existsNoFollow(source)) continue
            val target = File(targetRoot, relative)
            val guestHome = name == RuntimePreservePolicy.GUEST_HOME_SLOT
            try {
                val decision = if (guestHome && RuntimeFiles.isDirectoryNoFollow(source) &&
                    (!RuntimeFiles.existsNoFollow(target) || RuntimeFiles.isDirectoryNoFollow(target))) {
                    // 即使新镜像没有预建 root，整树回填也必须经过排除表，不能整体移入旧令牌与脚本。
                    RuntimePreservePolicy.RestoreDecision.MERGE
                } else if (guestHome && !RuntimeFiles.isDirectoryNoFollow(source)) {
                    RuntimePreservePolicy.RestoreDecision.CONFLICT
                } else classifyRestoreTarget(target)
                when (decision) {
                    RuntimePreservePolicy.RestoreDecision.MOVE_IN -> {
                        placePreservedItem(source, target)
                        restored += 1
                    }
                    RuntimePreservePolicy.RestoreDecision.REPLACE_EMPTY_DIRECTORY -> {
                        // 新 rootfs 预建的同名空目录（例如空的 sessions、plugins 目录）：
                        // 删掉空壳后再移入，否则每次正常更新都会被判成冲突而失败。
                        removeEmptyShell(target)
                        placePreservedItem(source, target)
                        restored += 1
                    }
                    RuntimePreservePolicy.RestoreDecision.MERGE -> {
                        // 整树回填时排除旧令牌/旧脚本/死链：它们会被新运行时重建（见 policy 注释）；
                        // 但在丢弃旧 `.dsh/profiles` 前，先把用户在 Harness Web / App 保存的模型供应商配置合并进新 profile。
                        if (guestHome) mergePreservedProfilePatch(source, target)
                        // `.dsh-mobile/plugin-manager` 内含作用域包深层目录与运行时软链，
                        // 整目录原子搬移可避免 PreservedMerge 的 8 层深度上限截断和软链冲突污染。
                        if (guestHome && movePreservedPluginManager(source, target)) restored += 1
                        val result = PreservedMerge.merge(source, target) { relative ->
                            guestHome && RuntimePreservePolicy.shouldRestoreGuestPath(relative)
                        }
                        merged += result.moved
                        conflicts += result.conflicts.map { "$name/$it" }
                        if (guestHome) {
                            // 整树回填**不把冲突当更新失败**：用户要求更新后不需要任何重做，
                            // 同名文件留在暂存目录、「数据保留」页可见即可（新镜像的同名文件优先）。
                            if (result.conflicts.isEmpty() && PreservedMerge.hasOnlySkipped(source) {
                                    relative -> RuntimePreservePolicy.shouldRestoreGuestPath(relative)
                                }
                            ) {
                                cleanupIfPresent(source)
                            }
                        } else if (result.conflicts.isNotEmpty()) {
                            unplaced += name
                        } else if (isEmptyDirectoryNoFollow(source)) {
                            removeEmptyShell(source)
                        }
                    }
                    RuntimePreservePolicy.RestoreDecision.CONFLICT -> {
                        unplaced += name
                        conflicts += name
                    }
                }
            } catch (error: Exception) {
                if (strict) throw error
                unplaced += name
            }
        }
        return RestoreOutcome(unplaced, restored, merged, conflicts)
    }

    /**
     * 原子搬移保留区中的 `.dsh-mobile/plugin-manager` 目录到新 rootfs 的 `/root/.dsh-mobile/plugin-manager`。
     * 仅在源为真实目录、目标尚未存在且父目录均为真实目录（不跟随符号链接）时执行；否则交回常规合并逻辑。
     */
    private fun movePreservedPluginManager(sourceGuestHome: File, targetGuestHome: File): Boolean {
        val srcMobile = File(sourceGuestHome, ".dsh-mobile")
        val srcPm = File(srcMobile, "plugin-manager")
        if (!RuntimeFiles.isDirectoryNoFollow(srcMobile) || !RuntimeFiles.isDirectoryNoFollow(srcPm)) return false
        if (RuntimeFiles.existsNoFollow(targetGuestHome)) {
            if (!RuntimeFiles.isDirectoryNoFollow(targetGuestHome)) return false
        } else {
            ensureDirectory(targetGuestHome, createParents = false, message = "无法创建用户目录以回填插件存储")
        }
        val dstMobile = File(targetGuestHome, ".dsh-mobile")
        if (RuntimeFiles.existsNoFollow(dstMobile)) {
            if (!RuntimeFiles.isDirectoryNoFollow(dstMobile)) return false
        } else {
            ensureDirectory(dstMobile, createParents = false, message = "无法创建插件存储父目录")
        }
        val dstPm = File(dstMobile, "plugin-manager")
        if (RuntimeFiles.existsNoFollow(dstPm)) {
            if (isEmptyDirectoryNoFollow(dstPm)) {
                removeEmptyShell(dstPm)
            } else {
                return false
            }
        }
        renameUserData(srcPm, dstPm)
        return true
    }

    /**
     * 迁移旧 `/root/.dsh/profiles/web/cordis.patch.yml` 中的 `llm-pi-ai` 供应商配置。
     *
     * [sourceGuestHome] 与 [targetGuestHome] 均指向访客 `/root` 目录（而非 rootfs 根），
     * 逐级校验目录不跟随符号链接，失败时抛出受控错误并保留旧暂存目录。
     */
    private fun mergePreservedProfilePatch(sourceGuestHome: File, targetGuestHome: File) {
        val relativeSegments = listOf(".dsh", "profiles", "web")
        var sourceDir = sourceGuestHome
        for (segment in relativeSegments) {
            sourceDir = File(sourceDir, segment)
            if (!RuntimeFiles.existsNoFollow(sourceDir)) return
            if (!RuntimeFiles.isDirectoryNoFollow(sourceDir)) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "旧模型配置目录类型无效")
            }
        }
        val source = File(sourceGuestHome, RuntimePreservePolicy.GUEST_PROFILE_MODEL_PATCH)
        if (!RuntimeFiles.existsNoFollow(source)) return
        if (!RuntimeFiles.isRegularFileNoFollow(source)) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "旧模型配置文件类型无效")
        }
        if (source.length() > HarnessProfilePatchDocument.MAX_DOCUMENT_BYTES.toLong()) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "旧模型配置文件过大")
        }
        val preservedText = source.readText(Charsets.UTF_8)

        var targetDir = targetGuestHome
        var targetPathExists = RuntimeFiles.existsNoFollow(targetDir)
        if (targetPathExists && !RuntimeFiles.isDirectoryNoFollow(targetDir)) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置根目录类型无效")
        }
        for (segment in relativeSegments) {
            targetDir = File(targetDir, segment)
            if (targetPathExists && RuntimeFiles.existsNoFollow(targetDir)) {
                if (!RuntimeFiles.isDirectoryNoFollow(targetDir)) {
                    throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置目录类型无效")
                }
            } else {
                targetPathExists = false
            }
        }
        val target = File(targetGuestHome, RuntimePreservePolicy.GUEST_PROFILE_MODEL_PATCH)
        val existingText = if (targetPathExists && RuntimeFiles.existsNoFollow(target)) {
            if (!RuntimeFiles.isRegularFileNoFollow(target)) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置文件类型无效")
            }
            if (target.length() > HarnessProfilePatchDocument.MAX_DOCUMENT_BYTES.toLong()) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置文件过大")
            }
            target.readText(Charsets.UTF_8)
        } else {
            null
        }

        val outcome = HarnessProfilePatchDocument.mergePreservedLlmPiAi(existingText, preservedText)
        val rendered = outcome.yamlText
            ?: throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "模型配置文件格式无效")
        if (!outcome.changed) return

        var directory = targetGuestHome
        if (!RuntimeFiles.existsNoFollow(directory) && !directory.mkdir()) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "无法创建新模型配置根目录")
        }
        if (!RuntimeFiles.isDirectoryNoFollow(directory)) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置根目录类型无效")
        }
        for (segment in relativeSegments) {
            directory = File(directory, segment)
            if (!RuntimeFiles.existsNoFollow(directory) && !directory.mkdir()) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "无法创建新模型配置目录")
            }
            if (!RuntimeFiles.isDirectoryNoFollow(directory)) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "新模型配置目录类型无效")
            }
        }
        val pending = File(directory, ".cordis.patch.yml.preserve.new")
        try {
            pending.writeText(rendered, Charsets.UTF_8)
            Os.rename(pending.absolutePath, target.absolutePath)
        } catch (error: Throwable) {
            pending.delete()
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "无法写入迁移后的模型配置", error)
        }
    }

    /** 目录是否为空（不跟随符号链接）；读不到内容时按「不空」处理，绝不误删。 */
    private fun isEmptyDirectoryNoFollow(directory: File): Boolean =
        RuntimeFiles.isDirectoryNoFollow(directory) && (directory.listFiles()?.isEmpty() ?: false)

    /** 取样目标同名项的真实形态，交给纯逻辑策略判定（实现约定 4）。 */
    private fun classifyRestoreTarget(target: File): RuntimePreservePolicy.RestoreDecision {
        if (!RuntimeFiles.existsNoFollow(target)) return RuntimePreservePolicy.RestoreDecision.MOVE_IN
        val directory = RuntimeFiles.isDirectoryNoFollow(target)
        // 读不到目录内容时按「有内容」处理：宁可判成冲突，也不覆盖用户数据。
        val childCount = if (directory) (target.listFiles()?.size ?: 1) else 0
        return RuntimePreservePolicy.decideRestore(present = true, isDirectory = directory, childCount = childCount)
    }

    /**
     * 把单条用户数据放进新根目录的同一相对位置。
     * 新 rootfs 可能没有预建 `root/.dsh`，因此先补齐上级目录。
     */
    private fun placePreservedItem(source: File, target: File) {
        val parent = target.parentFile
            ?: throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "用户数据回填路径无效")
        ensureDirectory(parent, createParents = true, message = "无法创建用户数据回填目录")
        renameUserData(source, target)
    }

    /**
     * 删除新 rootfs 预建的同名空目录。
     * 用单层删除而不是递归删除：即使目录在检查之后变成非空，也只会失败而不会误删内容。
     */
    private fun removeEmptyShell(shell: File) {
        try {
            Files.deleteIfExists(shell.toPath())
        } catch (error: IOException) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "无法清理新运行时中的同名空目录", error)
        }
    }

    /** 确保目录存在；失败一律映射为受控错误码。 */
    private fun ensureDirectory(directory: File, createParents: Boolean, message: String) {
        if (RuntimeFiles.existsNoFollow(directory)) {
            if (!RuntimeFiles.isDirectoryNoFollow(directory)) {
                throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "$message：路径不是目录")
            }
            return
        }
        try {
            if (createParents) Files.createDirectories(directory.toPath())
            else Files.createDirectory(directory.toPath())
        } catch (error: IOException) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", message, error)
        }
    }

    /** 私有运行时父目录内的原子移动；跨设备或其它失败统一映射为受控错误码。 */
    private fun renameUserData(source: File, target: File) {
        try {
            Os.rename(source.absolutePath, target.absolutePath)
        } catch (error: ErrnoException) {
            throw RuntimeFailure("RUNTIME_PRESERVE_FAILED", "无法移动运行时用户数据", error)
        }
    }

    /** 删除已经回填干净的暂存目录；删不掉也不影响数据安全，下次恢复流程会再试。 */
    private fun removePreservedDirectoryQuietly(preservedRoot: File) {
        try {
            cleanupIfPresent(preservedRoot)
        } catch (_: RuntimeFailure) {
            // 忽略：目录要么已空，要么留给下次清理。
        }
    }

    /** 未回填清单的可读说明：必须让用户知道数据还在，没有被覆盖也没有被删除。 */
    private fun unpreservedMessage(unplaced: List<String>): String =
        "新运行时中已存在同名条目，未回填：" + unplaced.joinToString("、") +
            "；按需合并已完成，剩余项与旧运行时备份均已保留（回填清单见暂存目录的 " +
            RuntimePreservePolicy.REPORT_FILE_NAME + "），请处理同名项后重试"

    private fun cleanResumeFilesExcept(keepName: String?) {
        val children = store.runtimeParent.listFiles() ?: return
        for (child in children) {
            val name = child.name
            if (RESUME_FILE.matches(name) && name != keepName) retireIfPresent(child, "resume_part")
        }
    }

    /**
     * 清理不再需要的目录：删不掉就改名挪到一边，绝不让清理失败拖垮整次安装。
     *
     * 挪走（而不是留在原地）是必须的：`previous/`、`current/` 这类路径随后要被提升流程改名占用，
     * 只把失败吞掉会让安装换一个地方继续失败。挪到 `stale-*` 后目标路径立即空出来，
     * 磁盘占用随后由 [retireStaleResidue] 回收：用户显式重置环境时会清，
     * 安装成功收尾也会尽力清一次（见 [finishRuntimeMaintenance]），不再是「只挪不清」。
     */
    private fun retireIfPresent(target: File, reason: String) {
        if (!RuntimeFiles.existsNoFollow(target)) return
        val strictFailure = deleteRelaxed(target, reason) ?: return
        // 安装流程随后要用 previous/、current/ 这些固定路径，残留必须离开原位：
        // 删不掉就改名挪到一边，并把原因与失败类别记进诊断日志。
        // 每次尝试留下的是唯一名字，所以旧残留本身就删不掉也不会再挡住下一次安装。
        val leftovers = staleSiblings(target.name)
        leftovers.take(MAX_STALE_RETRIES).forEach { stale ->
            deleteRelaxed(stale, staleReason(target.name))?.let { ignored ->
                recordRetireFailure(ignored, staleReason(target.name), leftovers.size)
            }
        }
        val aside = File(store.runtimeParent, uniqueAsideName(target.name))
        try {
            Os.rename(target.absolutePath, aside.absolutePath)
        } catch (error: Throwable) {
            // 连改名都不行：这才是真正需要用户处理的故障（例如父目录不可写）。
            recordRetireFailure(error, reason, leftovers.size)
            throw strictFailure
        }
        recordRetireFailure(strictFailure, reason, leftovers.size)
        store.diagnostics.record(
            DiagnosticLevel.WARN,
            DiagnosticEvent.RUNTIME_PHASE,
            mapOf(
                "phase" to "cleanup",
                "result" to "skipped",
                "code" to strictFailure.code,
                "reason" to reason,
                "count" to leftovers.size.toString(),
            ),
        )
    }

    /**
     * 先走严格删除器，失败再走不跟随符号链接的兜底删除器（见 [RuntimeFiles.deleteTreeNoFollowFallback]）。
     *
     * 分级删除本身在 [RuntimeResidueCleanup] 里，与残留清扫器共用同一份实现；这里只负责把它翻成
     * 「可继续 / 失败」并保留原有的诊断记录：
     *
     *  - 返回 `null` 表示已经删干净（无论用的哪条路径）；
     *  - 兜底也失败时返回**兜底那次**失败，它才是「为什么还是删不掉」的最终解释。
     *
     * 兜底成功时会记一条 `result=succeeded` + `code=<严格删除器失败类别>`：诊断日志因此既证明残留被回收，
     * 也留下严格删除器在真机上失败的事实，供后续定位。
     */
    private fun deleteRelaxed(target: File, reason: String): RuntimeFailure? =
        when (val outcome = residueCleanup.delete(target, store.runtimeParent)) {
            is ResidueDeleteOutcome.Cleaned -> null

            is ResidueDeleteOutcome.CleanedByFallback -> {
                store.diagnostics.record(
                    DiagnosticLevel.WARN,
                    DiagnosticEvent.RUNTIME_PHASE,
                    mapOf(
                        "phase" to "cleanup",
                        "result" to "succeeded",
                        "code" to outcome.strictCode,
                        "reason" to fallbackReason(reason),
                        "count" to "0",
                    ),
                )
                null
            }

            is ResidueDeleteOutcome.Failed -> outcome.failure
        }

    /** 同一个名字可能对应多份改名残留（每次删除失败都会新增一份），返回它们供尽力清理。 */
    private fun staleSiblings(name: String): List<File> = RuntimeResidueNames.siblingsOf(store.runtimeParent, name)

    private fun uniqueAsideName(name: String): String =
        RuntimeResidueNames.asideName(name, System.currentTimeMillis())

    /** 残留目录的 reason 取值必须匹配诊断日志的 token 规则（超长名字会被截断到 32 字符）。 */
    private fun staleReason(name: String): String = RuntimeResidueNames.reason(name)

    /** 兜底删除成功时的 reason：同样受 token 规则约束（最长 32 字符）。 */
    private fun fallbackReason(reason: String): String =
        ("fallback_" + reason.lowercase().replace(Regex("[^a-z0-9._-]"), "_")).take(32)

    private fun recordRetireFailure(error: Throwable, reason: String, leftovers: Int) {
        store.diagnostics.record(
            DiagnosticLevel.WARN,
            DiagnosticEvent.RUNTIME_PHASE,
            mapOf(
                "phase" to "cleanup",
                "result" to "failed",
                "code" to RuntimeRetireTokens.of(error),
                "reason" to reason,
                "count" to leftovers.toString(),
            ),
        )
    }

    /**
     * 清理指定路径。删不掉时按 [retireIfPresent] 的规则改名挪开并记录原因：
     * 清理只是收尾，绝不该让一次能装上的更新失败（真机上 previous/ 这类整份 rootfs 可能删不掉）。
     */
    private fun cleanupIfPresent(target: File) {
        retireIfPresent(target, "cleanup")
    }

    /**
     * 回收 `stale-*` 残留（删除失败后被改名挪到一边的整份 rootfs），返回回收的份数与字节数。
     *
     * 单独可调：用户显式重置环境会走它（[resetWorkspace]），安装成功收尾也会**尽力而为**走一次
     * （[finishRuntimeMaintenance]）。它自己绝不抛出，失败的每一份都会在诊断日志里留下
     * `result=failed`，所以调用方不必为它加 try：清理失败不该让一次成功的安装变成失败，
     * 但也绝不静默。
     */
    internal fun retireStaleResidue(): RuntimeResidueSweepResult = RuntimeResidueSweeper(
        runtimeParent = store.runtimeParent,
        cleanup = residueCleanup,
        record = { level, fields ->
            store.diagnostics.record(level, DiagnosticEvent.RUNTIME_PHASE, fields)
        },
    ).sweep()

    /**
     * 把运行时父目录的占用盘点写进诊断日志：只记**类别、份数、总字节**，不记任何路径名。
     *
     * 为什么需要它：设备上根本看不见这些目录——容器里只挂载 `current/`，release 包的私有目录
     * 又不可 `run-as` 读取，于是「哪一类占了几份、共多少字节」只能靠日志里的这一行。
     * 盘点只是可观测性，失败也不能影响主流程，所以这里自己兜住异常。
     */
    private fun recordRuntimeInventory(site: String) {
        try {
            RuntimeResidueInventory(store.runtimeParent).lines(site).forEach { line ->
                store.diagnostics.record(line.level, DiagnosticEvent.RUNTIME_PHASE, line.fields)
            }
        } catch (error: Throwable) {
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RUNTIME_PHASE,
                mapOf(
                    "phase" to "inventory",
                    "result" to "failed",
                    "code" to RuntimeRetireTokens.of(error),
                    "reason" to RuntimeResidueTokens.of(site, fallback = "scan"),
                ),
            )
        }
    }

    /**
     * 安装成功后的收尾：尽力回收残留 + 写一条占用盘点。
     *
     * 调用点都在安装结果已经确定之后（[RuntimePhase.READY] 已上报），所以这里发生的任何事都不得
     * 改变安装结果——失败只记一行日志，也不重试：真删不掉时反复重试只会把一次真故障变成静默重试。
     */
    private fun finishRuntimeMaintenance() {
        try {
            retireStaleResidue()
            recordRuntimeInventory("ready")
        } catch (error: Throwable) {
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RUNTIME_PHASE,
                mapOf(
                    "phase" to "cleanup",
                    "result" to "failed",
                    "code" to RuntimeRetireTokens.of(error),
                    "reason" to "runtime_maintenance",
                ),
            )
        }
    }

    private fun checkCancellation() {
        if (isCancelled()) throw RuntimeFailure("INSTALL_CANCELLED", "运行时安装已取消")
    }

    private fun isCancelled(): Boolean = cancellationRequested.get() || externalCancellation()

    companion object {
        private val UUID_SUFFIX = Regex("^[a-f0-9-]{36}$")
        private val STAGING_MANIFEST_NAME = Regex("^manifest-[a-f0-9-]{36}\\.json$")
        private const val RESET_STEP = "reset"
        private const val RETAIN_STEP = "retain"

        /** 断点续传留下的分片文件；占用盘点归类时也要认得它（见 [RuntimeResidueInventory]）。 */
        internal val RESUME_FILE = Regex("^rootfs-[a-f0-9]{64}\\.part$")
        private const val BUFFER_SIZE = 64 * 1024

        /** 每次清理最多重试几份改名残留：真删不掉时也避免每次安装都在几份 rootfs 上白走一遍。 */
        private const val MAX_STALE_RETRIES = 3
    }
}
