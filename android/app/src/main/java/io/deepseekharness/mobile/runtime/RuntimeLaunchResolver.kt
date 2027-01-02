package io.deepseekharness.mobile.runtime

import android.content.Context
import android.os.Build
import io.deepseekharness.mobile.BuildConfig
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.InputStream
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import java.util.concurrent.TimeUnit

/**
 * Stable, non-reversible device-build token used only for launch-cache invalidation.
 *
 * The Android build fingerprint is public ROM metadata rather than a secret, but it
 * does not need to be persisted verbatim in SharedPreferences or guest-verification
 * tokens.  Keep the cache semantics while avoiding raw build strings in local state.
 * The Android Keystore HMAC key prevents offline dictionary matching of a known ROM
 * fingerprint; the plain SHA-256 fallback is only for devices where Keystore is
 * temporarily unavailable and still preserves cache invalidation semantics.
 */
internal fun runtimeDeviceFingerprintToken(raw: String): String {
    synchronized(RuntimeDeviceFingerprintKey.lock) {
        if (RuntimeDeviceFingerprintKey.cachedRaw == raw) {
            RuntimeDeviceFingerprintKey.cachedToken?.let { return it }
        }
    }
    val input = raw.toByteArray(Charsets.UTF_8)
    val hmacDigest = runCatching {
        synchronized(RuntimeDeviceFingerprintKey.lock) {
            RuntimeDeviceFingerprintKey.loadOrCreate()?.let { key ->
                Mac.getInstance("HmacSHA256").apply { init(key) }.doFinal(input)
            }
        }
    }.getOrNull()
    val digest = hmacDigest ?: MessageDigest.getInstance("SHA-256").digest(input)
    val hex = digest.joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    val token = "device-fp-v1:$hex"
    if (hmacDigest != null) {
        synchronized(RuntimeDeviceFingerprintKey.lock) {
            RuntimeDeviceFingerprintKey.cachedRaw = raw
            RuntimeDeviceFingerprintKey.cachedToken = token
        }
    }
    return token
}

private object RuntimeDeviceFingerprintKey {
    const val ALIAS = "dsh-runtime-profile-hmac-v1"
    val lock = Any()
    var cachedRaw: String? = null
    var cachedToken: String? = null

    fun loadOrCreate(): SecretKey? {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!store.containsAlias(ALIAS)) {
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").apply {
                init(
                    KeyGenParameterSpec.Builder(
                        ALIAS,
                        KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
                    ).setDigests(KeyProperties.DIGEST_SHA256).build(),
                )
                generateKey()
            }
        }
        return store.getKey(ALIAS, null) as? SecretKey
    }
}

internal data class ProotLaunchProfile(
    val disableSeccomp: Boolean,
    val bindMounts: List<ProotBindMount>,
)

internal data class ProcessProbeResult(
    val exitCode: Int?,
    val timedOut: Boolean,
    val output: String,
    val startError: Throwable? = null,
) {
    val succeeded: Boolean get() = startError == null && !timedOut && exitCode == 0
}

internal data class ClassifiedFailure(val code: String, val message: String)

internal fun prootProfileFallbacks(
    profile: ProotLaunchProfile,
    result: ProcessProbeResult,
    commandCanFail: Boolean,
): List<ProotLaunchProfile> {
    val fallbacks = mutableListOf<ProotLaunchProfile>()
    if (!profile.disableSeccomp && RuntimeDiagnostics.shouldRetryWithoutSeccomp(result)) {
        fallbacks += profile.copy(disableSeccomp = true)
    }
    // 投递区与用户目录白名单同属可选绑定：宿主目录不可访问时本来就不会追加（见 preferredProfile），
    // 而一旦 PRoot 因为其中任何一个绑定失败，必须**按类**整体撤掉它们 —— 可选能力不能拖垮会话启动。
    // 归类判定只有一份（OptionalBindGroup），顺序即 profileKey 里的顺序，也即用户看到的顺序。
    OptionalBindGroup.entries.forEach { group ->
        val included = profile.bindMounts.any { group.owns(it.target) }
        if (included && (!commandCanFail || RuntimeDiagnostics.prootFailure(result) != null)) {
            fallbacks += profile.copy(bindMounts = profile.bindMounts.filterNot { group.owns(it.target) })
        }
    }
    return fallbacks.distinct()
}

class RuntimeLaunchResolver(
    context: Context,
    private val store: RuntimeStore,
    private val includeCredentials: Boolean = true,
    private val selectHarness: Boolean = true,
    private val harnessVersion: String? = null,
) {
    private data class CachedProfile(val key: String, val profile: ProotLaunchProfile)

    /** [resolveProfileForVerification] 的结果：光有 profile 不够，还要知道它是不是来自缓存。 */
    private data class ProfileLookup(val profile: CachedProfile, val fromCache: Boolean)

    private data class ProfileProbeOutcome(
        val profile: ProotLaunchProfile?,
        val failureResults: List<ProcessProbeResult>,
    )

    private val appContext = context.applicationContext
    private val profilePreferences = appContext.getSharedPreferences(PROFILE_PREFERENCES, Context.MODE_PRIVATE)
    private val lock = Any()
    private var cachedProfile: CachedProfile? = null

    /**
     * 「上次完整启动成功」的缓存判定。
     *
     * 懒初始化：本解析器也用于终端、插件管理、运行时自检这些不涉及启动自检的路径，
     * 没必要为它们读一次偏好。真正的读写都在本类的锁内（见各调用的 synchronized）。
     */
    private val guestVerification: RuntimeGuestVerification by lazy {
        RuntimeGuestVerification.from(appContext)
    }

    /** 一次启动内「准备运行时」的去重状态；事务边界由 `RuntimeSupervisor.startHarness` 给出。 */
    private val preparationReuse = RuntimePreparationReuse()
    private var moduleCache: RuntimeModuleCache? = null
    private var prefetchedModuleInventory: java.util.concurrent.Future<RuntimeModuleCache.PrefetchedInventory>? = null
    private var prefetchedModuleKey: String? = null
    private var prefetchedBundledVerified: Boolean? = null

    /**
     * ≤8 目录白名单门面。
     *
     * 与投递区并列，是**访客可见目录的唯一来源**：原先的 `/sdcard` 整体绑定已被它取代
     * （见 `docs/design/存储权限与导入落点.md` §3.1）。懒初始化：构造它要读偏好，而本解析器
     * 每次启动都会新建，没必要为「不涉及启动」的调用付这份代价。
     */
    private val storageDirs: RuntimeStorageDirs by lazy {
        RuntimeStorageDirs.from(appContext, store) { level, fields ->
            // 诊断日志自己吞掉全部异常，这里不再包一层；路径不进日志（只进受控码与计数）。
            store.diagnostics.record(level, DiagnosticEvent.STORAGE_DIRS, fields)
        }
    }

    fun launch(
        entrypoint: List<String>,
        harnessAuthToken: String? = null,
        browserToken: String? = null,
        deviceBridgeAccess: DeviceBridgeAccess? = null,
        externalCancellation: () -> Boolean = { false },
    ): RuntimeLaunchSpec = synchronized(lock) {
        val resolved = resolveProfile(externalCancellation)
        throwIfStartCancelled(externalCancellation)
        buildLaunch(resolved.profile, entrypoint, harnessAuthToken, browserToken, deviceBridgeAccess)
    }

    /** 只替换本次安装的挂载副本，不污染启动档缓存、普通会话、插件和终端。 */
    internal fun launchInstaller(entrypoint: List<String>, files: HarnessInstallFiles): RuntimeLaunchSpec = synchronized(lock) {
        check(!includeCredentials && !selectHarness)
        val profile = resolveProfile { false }.profile
        buildLaunch(profile.copy(bindMounts = files.mounts(profile.bindMounts)), entrypoint)
    }

    fun verifyGuest(
        entrypoint: List<String>,
        errorCode: String,
        message: String,
        timeoutSeconds: Long,
        externalCancellation: () -> Boolean = { false },
    ) = synchronized(lock) {
        // The real preflight doubles as profile validation. A separate `bash -c exit 0`
        // process here adds a full PRoot startup to every cold launch without increasing safety.
        val lookup = resolveProfileForVerification(externalCancellation)
        // 缓存命中必须同时满足两件事：
        //  1. 启动档来自缓存（fromCache）：首选档必须真的是上一次探测成功的那份，
        //     而不是本次现拼出来的初稿；
        //  2. 缓存值逐字等于当前 profileKey：运行时清单/rootfs/设备/可选绑定任何一项变化都会失配。
        // 命中时，`dsh --version` 的结论已经被上一次**完整**启动证明过（见 markGuestVerified），
        // 这里再跑一次只会把 1~3 秒的 PRoot 冷启动重新付一遍。
        if (lookup.fromCache && guestVerification.allowsSkip(lookup.profile.key)) {
            // 把跳过一次记录进诊断时间线：导出日志时能区分「自检跑了并通过」与「按缓存跳过」，
            // 否则排障时会把「跳过」误读成「自检没跑/没有记录」。字段均在白名单内。
            store.diagnostics.record(
                DiagnosticLevel.INFO,
                DiagnosticEvent.RUNTIME_PHASE,
                mapOf("phase" to "preflight", "result" to "skipped", "reason" to "guest_verified"),
            )
            return@synchronized
        }
        val outcome = probeProfiles(
            lookup.profile,
            entrypoint,
            timeoutSeconds,
            commandCanFail = true,
            externalCancellation,
        )
        if (outcome.profile != null) return@synchronized

        // 探测失败本身就是「运行时可能已经坏了」的直接证据：先让缓存失效，
        // 下一次启动必须照旧探测，而不是继续信任上一次的成功。
        guestVerification.invalidate()
        val failure = RuntimeDiagnostics.guestFailure(
            outcome.failureResults,
            errorCode,
            message,
        )
        // Keep a bounded, redacted probe tail for device diagnostics. Probe commands do not
        // print credentials, but redaction protects against future dependency error messages.
        android.util.Log.w(
            "dsh-runtime",
            "guest probe failed code=${failure.code} exit=${outcome.failureResults.firstOrNull()?.exitCode} " +
                "timeout=${outcome.failureResults.firstOrNull()?.timedOut} output=" +
                redactDiagnosticOutput(outcome.failureResults.firstOrNull()?.output.orEmpty()),
        )
        val cause = outcome.failureResults.firstNotNullOfOrNull { it.startError }
        throw RuntimeFailure(failure.code, failure.message, cause)
    }

    private fun resolveProfile(externalCancellation: () -> Boolean): CachedProfile {
        throwIfStartCancelled(externalCancellation)
        val manifest = prepareRuntime()
        val key = profileKey(manifest)
        existingProfile(key)?.let { return it }
        val initial = CachedProfile(key, preferredProfile())
        val outcome = probeProfiles(
            initial,
            GUEST_PROBE_ENTRYPOINT,
            GUEST_PROBE_TIMEOUT_SECONDS,
            commandCanFail = false,
            externalCancellation,
        )
        val profile = outcome.profile ?: throw guestStartFailure(outcome.failureResults)
        return CachedProfile(key, profile)
    }

    private fun resolveProfileForVerification(externalCancellation: () -> Boolean): ProfileLookup {
        throwIfStartCancelled(externalCancellation)
        val manifest = prepareRuntime()
        val key = profileKey(manifest)
        val cached = existingProfile(key)
        return if (cached != null) {
            ProfileLookup(cached, fromCache = true)
        } else {
            ProfileLookup(CachedProfile(key, preferredProfile()), fromCache = false)
        }
    }

    /**
     * 启动事务开始：允许本次启动内复用「运行时准备」的结果。
     *
     * 由 `RuntimeSupervisor.startHarness` 在拿到启动权之后调用，`endStart` 在 finally 里成对调用。
     * 事务之外的 resolver 调用（终端、插件管理、自检）从不经过这里，因此行为与改动前一致。
     */
    fun beginStart() = synchronized(lock) {
        preparationReuse.begin()
    }

    /** 启动事务结束：清掉本次复用状态，下一次启动重新准备（尤其是 DNS/hosts）。 */
    fun endStart() = synchronized(lock) {
        preparationReuse.end()
        moduleCache = null
        prefetchedModuleInventory?.cancel(false)
        prefetchedModuleInventory = null
        prefetchedModuleKey = null
        prefetchedBundledVerified = null
    }

    /**
     * 在 `verifyGuest` 完成后、`prepareProviderPatch` / `prepareRuntimeSecrets` 运行期间，
     * 后台只读预计算 `ModuleInventory.fingerprint`，与 Keystore 解密及配置文件落盘重叠执行。
     */
    fun prefetchModuleInventory(bundledPluginsVerified: Boolean?) = synchronized(lock) {
        prefetchedBundledVerified = bundledPluginsVerified
        val key = cachedProfile?.key ?: return@synchronized
        val mounts = HarnessVersions.mounts(store, selectHarness, harnessVersion)
        if (mounts.any { it.target == "/opt/dsh" }) return@synchronized
        prefetchedModuleInventory?.cancel(false)
        prefetchedModuleKey = key
        prefetchedModuleInventory = modulePrefetchExecutor.submit<RuntimeModuleCache.PrefetchedInventory> {
            runCatching {
                RuntimeModuleCache.prefetchFingerprint(appContext, store, key, bundledPluginsVerified)
            }.getOrDefault(RuntimeModuleCache.PrefetchedInventory(eligible = false, fingerprintComputed = true, fingerprint = null))
        }
    }

    /**
     * 记录「当前启动档刚完成过一次完整启动」。
     *
     * 只由 `RuntimeSupervisor.startHarness` 在拿到鉴权入口、阶段切到 RUNNING 之后调用；
     * 自检探测通过**不算**（见 [verifyGuest] 与 [RuntimeGuestVerification] 的说明）。
     *
     * 刻意不抛异常：缓存是纯优化，写不进去最多让下次多探测一次，绝不能把一次已经成功的启动
     * 判成失败。
     */
    fun markGuestVerified() = synchronized(lock) {
        val resolved = cachedProfile ?: return@synchronized
        guestVerification.markVerified(resolved.key)
    }

    fun confirmModuleCache(password: String) = synchronized(lock) {
        val cache = moduleCache ?: return@synchronized
        val result = runCatching { cache.confirm(password) }.getOrDefault("miss")
        store.diagnostics.record(DiagnosticLevel.INFO, DiagnosticEvent.RUNTIME_PHASE,
            mapOf("phase" to "module_cache", "reason" to result))
    }

    /** 任何一次启动失败后调用：下一次启动必须重新走 PRoot 自检。 */
    fun invalidateGuestVerification() = synchronized(lock) {
        guestVerification.invalidate()
    }

    private fun prepareRuntime(): RuntimeManifest {
        val manifest = store.installedManifest()
            ?: throw RuntimeFailure("RUNTIME_NOT_INSTALLED", "Ubuntu 运行时尚未安装")
        // 一次启动里 verifyGuest 与 launch 会各要一次「准备运行时」。同一份运行时（指纹一致）
        // 在同一事务内准备两遍没有意义：第二遍只会在几毫秒后重复写 DNS/hosts、重刷沙箱脚本、
        // 重新实测执行 loader。指纹含运行时根路径 + 清单身份，安装/切换版本会让它失配并照常重做。
        val fingerprint = runtimeFingerprint(manifest)
        if (preparationReuse.canReuse(fingerprint)) return manifest
        if (!store.currentRoot.isDirectory) {
            throw RuntimeFailure("RUNTIME_NOT_INSTALLED", "Ubuntu 运行时尚未安装")
        }
        store.prepareLaunchFiles()
        // 运行时可以独立于 APK 更新/回退；认证预载必须跟 APK 走，否则旧 rootfs 里的抓取逻辑
        // 会继续覆盖外置浏览器交接令牌。每次启动事务只做一次，原子替换固定文件。
        MobileAuthPreload.install(store.currentRoot) {
            appContext.assets.open(MobileAuthPreload.ASSET_PATH)
        }
        // 保留上次可用的设备插件。只记录固定模块标识，不把资源路径或异常内容写进诊断。
        MobileAuthPreload.refreshDevicePlugin(store.currentRoot, appContext.assets::open) { reason ->
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RUNTIME_PHASE,
                mapOf("phase" to "device-plugin", "result" to "failed", "reason" to reason),
            )
        }
        HarnessVersions.prepareDirectories(store)
        // 沙箱运行器脚本随每次启动刷新：脚本必须与当前 APK 的 Kotlin 侧常量同版本
        // （访客路径、绑定点、失败签名都在两边各写了一份）。
        RuntimeSandboxRunner.prepare(appContext, store)
        // `/sdcard` 整体绑定的旧开关已被目录白名单取代：主动删掉这个键，而不是留着不读。
        // 留一个没人读的键比删掉更糟——后来者会以为还存在「一键把共享存储整体绑进访客」的开关。
        // 旧的 profile_key 缓存也会因为键串内容变化而失配，从而自动重跑一次兼容性探测。
        profilePreferences.edit().remove(LEGACY_KEY_PROFILE_INCLUDE_SDCARD).apply()
        RuntimeDns.refresh(appContext, store.resolverFile)
        RuntimeDns.refreshHosts(store.hostsFile)
        RuntimeGuestIdentity.refresh(store.passwdFile, store.groupFile, store.currentRoot)
        preparationReuse.markPrepared(fingerprint)
        return manifest
    }

    /**
     * 运行时准备指纹：只表达「准备出来的东西会不会变」。
     *
     * 运行时根路径、清单身份与 rootfs 摘要一变，落盘的 DNS/脚本/链接都必须重做；
     * 设备指纹与可选绑定不参与，因为它们不影响这几个文件的内容（可选绑定在每次解析启动档时
     * 实时重算，见 [preferredProfile]）。
     */
    private fun runtimeFingerprint(manifest: RuntimeManifest): String = listOf(
        store.currentRoot.absolutePath,
        manifest.runtimeId,
        manifest.version,
        manifest.rootfs.sha256,
    ).joinToString(":")

    private fun preferredProfile(): ProotLaunchProfile {
        val required = listOf(
            ProotBindMount(store.resolverFile.absolutePath, "/etc/resolv.conf"),
            ProotBindMount(store.hostsFile.absolutePath, "/etc/hosts"),
            ProotBindMount(store.passwdFile.absolutePath, "/etc/passwd"),
            ProotBindMount(store.groupFile.absolutePath, "/etc/group"),
            *SYSTEM_BIND_MOUNTS.toTypedArray(),
        )
        for (mount in required) {
            val guestTarget = File(store.currentRoot, mount.target.removePrefix("/"))
            if (!File(mount.source).exists() || !guestTarget.exists()) {
                throw requiredBindFailure()
            }
        }
        val mounts = required.toMutableList()
        // 移动端沙箱运行器的绑定：把 APK 的 `nativeLibraryDir`（**`PROOT_LOADER` 的真实路径**）
        // 暴露到访客固定路径。访客里不会物化这个目录（PRoot 的绑定是虚拟的），所以它不像上面
        // 那些必需绑定那样能检查访客目标是否存在，只能检查宿主来源。
        // 它**不属于任何可选绑定类**：缺了它，受限执行会以 125 失败（见 RuntimeSandboxRunner），
        // 因此不能被按类回退撤掉 —— prootProfileFallbacks 只撤可选组。
        if (!RuntimeFiles.isDirectoryNoFollow(store.nativeLibraryDirectory)) {
            throw RuntimeFailure("RUNNER_ARGUMENT_INVALID", "运行时运行器目录不可用")
        }
        mounts += RuntimeSandboxRunner.bindMount(store)
        // 可选绑定（投递区 + 用户目录白名单）：**只在宿主侧确实可访问时才追加**。
        // 不可访问（无「所有文件访问」、目录不可写、ROM 限制）时一个都不加：
        // 绑定一个不存在的宿主路径会让 PRoot 直接起不来，那比「这个能力不可用」严重得多。
        // 这条分支与 §4.5 的分层一致——不可用时落到 T0（控制台上传），不是故障。
        // **`/sdcard` 整体绑定已在这里被取代**：整体绑定让「App 有什么权限」直接等价于
        // 「访客能看到什么」，用户没有任何表达机会（§3.1）。旧偏好键的处置见 prepareRuntime。
        // 顺序即 [optionalBinds] 的顺序，也即 profileKey 里缓存键片段的顺序。
        optionalBinds.forEach { mounts.addAll(it.bindMounts()) }
        return ProotLaunchProfile(disableSeccomp = false, bindMounts = mounts)
    }

    /** 投递区门面；只用于追加可选绑定与判断可用性，不接触凭据路径。 */
    private fun mailbox(): RuntimeMailbox = RuntimeMailbox(store)

    /** 整卡直挂可选绑定提供者：仅在显式开启高危开关 `STORAGE_FULL_SDCARD_MOUNT` 时将共享存储根挂入 `/mnt/sdcard`。 */
    private val fullSdcardBind: RuntimeFullSdcardBindProvider by lazy {
        RuntimeFullSdcardBindProvider.from(appContext, store)
    }

    /**
     * 可选绑定提供者，**顺序即绑定顺序**：投递区（`/mnt/inbox`、`/mnt/outbox`）在前，
     * 用户目录白名单（`/mnt/user/<序号>`）居中，整卡直挂（`/mnt/sdcard`，默认关闭）在后。
     *
     * 三条链路在「不可用返回空列表」「可用性/内容折进缓存键」上共用同一个接口
     * （见 `OptionalBindProvider`），这里只负责把它们按固定顺序摆好；顺序变了，
     * 启动档里的挂载顺序与缓存键都会跟着变，因此不要随手调整。
     */
    private val optionalBinds: List<OptionalBindProvider>
        get() = listOf(mailbox(), storageDirs, fullSdcardBind)

    private fun probeProfiles(
        initial: CachedProfile,
        entrypoint: List<String>,
        timeoutSeconds: Long,
        commandCanFail: Boolean,
        externalCancellation: () -> Boolean,
    ): ProfileProbeOutcome {
        val pending = ArrayDeque<ProotLaunchProfile>().apply { add(initial.profile) }
        val attempted = linkedSetOf<ProotLaunchProfile>()
        val failures = mutableListOf<ProcessProbeResult>()
        while (pending.isNotEmpty()) {
            throwIfStartCancelled(externalCancellation)
            val profile = pending.removeFirst()
            if (!attempted.add(profile)) continue
            val result = ProcessProbe.run(
                buildLaunch(profile, entrypoint, includeCredentials = false),
                store.currentRoot,
                timeoutSeconds,
                externalCancellation,
            )
            if (result.succeeded) {
                rememberProfile(CachedProfile(initial.key, profile))
                return ProfileProbeOutcome(profile, failures)
            }
            // Newer attempts are more compatible, so keep their classified failure first.
            failures.add(0, result)
            prootProfileFallbacks(profile, result, commandCanFail).forEach { fallback ->
                if (fallback !in attempted) pending.addLast(fallback)
            }
        }
        return ProfileProbeOutcome(null, failures)
    }

    private fun existingProfile(key: String): CachedProfile? {
        cachedProfile?.takeIf { it.key == key }?.let { return it }
        val storedKey = try {
            profilePreferences.getString(KEY_PROFILE_KEY, null)
        } catch (_: ClassCastException) {
            null
        }
        if (storedKey != key) return null
        val preferred = preferredProfile()
        val disableSeccomp = try {
            profilePreferences.getBoolean(KEY_PROFILE_DISABLE_SECCOMP, false)
        } catch (_: ClassCastException) {
            return null
        }
        val excludedNames = try {
            profilePreferences.getStringSet(KEY_PROFILE_EXCLUDED_GROUPS, null).orEmpty()
        } catch (_: ClassCastException) {
            return null
        }
        val excludedGroups = excludedNames.mapNotNull { name -> OptionalBindGroup.entries.firstOrNull { it.name == name } }
        val filteredMounts = if (excludedGroups.isEmpty()) preferred.bindMounts
        else preferred.bindMounts.filterNot { mount -> excludedGroups.any { it.owns(mount.target) } }
        // 挂载集合必须按**当下**的可选绑定可用性重建，并沿用上次探测已排除的失败可选组。
        return CachedProfile(key, ProotLaunchProfile(disableSeccomp, filteredMounts))
            .also { cachedProfile = it }
    }

    private fun rememberProfile(resolved: CachedProfile) {
        cachedProfile = resolved
        val excludedGroups = OptionalBindGroup.entries
            .filter { group -> resolved.profile.bindMounts.none { group.owns(it.target) } }
            .mapTo(linkedSetOf()) { it.name }
        profilePreferences.edit()
            .putString(KEY_PROFILE_KEY, resolved.key)
            .putBoolean(KEY_PROFILE_DISABLE_SECCOMP, resolved.profile.disableSeccomp)
            .putStringSet(KEY_PROFILE_EXCLUDED_GROUPS, excludedGroups)
            .apply()
    }

    /**
     * 启动档缓存键。
     *
     * 末尾两个片段来自 [optionalBinds]（顺序即此处的顺序）：
     * - 投递区：**可用性**变化（用户授予/撤销「所有文件访问」）会让绑定集合变化，缓存必须失效；
     * - 用户目录白名单：**内容**（条数与路径摘要）一变就必须失效 —— 与投递区同一机制，
     *   只是白名单还要看「用户选了什么」，不能只看可用性。
     * **键串必须逐字不变**：它存在应用私有偏好里，改了就等于让所有设备重跑一次兼容性探测。
     *
     * [PROFILE_KEY_SANDBOX_BIND] 是这条规矩的**唯一有意例外**：加入沙箱运行器绑定那一次，
     * 缓存过的档里没有这个绑定，不换键串就会一直复用旧档、沙箱永远拿不到授权。
     * 以后再加绑定，同样必须动这个键串（VERSION_CODE 也会变，但那要靠发版，不能指望）。
     */
    private fun profileKey(manifest: RuntimeManifest): String = (
        listOf(
            BuildConfig.VERSION_CODE,
            Build.VERSION.SDK_INT,
            runtimeDeviceFingerprintToken(Build.FINGERPRINT),
            manifest.runtimeId,
            manifest.version,
            manifest.rootfs.sha256,
            PROFILE_KEY_SANDBOX_BIND,
        ) + optionalBinds.mapNotNull { it.cacheToken().takeIf(String::isNotEmpty) }
        ).joinToString(":")

    private fun throwIfStartCancelled(externalCancellation: () -> Boolean) {
        if (externalCancellation()) {
            throw RuntimeFailure(RuntimeSupervisor.START_CANCELLED_CODE, "Harness 启动已取消")
        }
    }

    private fun guestStartFailure(results: List<ProcessProbeResult>): RuntimeFailure {
        val failure = results.firstNotNullOfOrNull(RuntimeDiagnostics::prootFailure)
            ?: ClassifiedFailure("PROOT_GUEST_START_FAILED", "PRoot 无法启动 Ubuntu 用户空间")
        val cause = results.firstNotNullOfOrNull { it.startError }
        return RuntimeFailure(failure.code, failure.message, cause)
    }

    private fun requiredBindFailure(cause: Throwable? = null): RuntimeFailure {
        val failure = RuntimeDiagnostics.requiredBindFailure()
        return RuntimeFailure(failure.code, failure.message, cause)
    }

    /**
     * 组装一次 PRoot 启动参数。
     *
     * `includeCredentials` 默认取本解析器的构造参数，但**探测与自检必须显式传 false**：
     * 那些进程只跑 `node --version`、`dsh --version` 一类的命令，不需要模型凭据，
     * 让凭据落在它们的投递路径上属于无谓的暴露面（最小权限）。
     *
     * 秘密的落地顺序不能颠倒：先由 [RuntimeStore.prepareRuntimeSecrets] 把取值写进 0600 文件，
     * 再把**只有路径**的投递描述交给 [RuntimeCommand.prootArgv]。argv 里因此不会出现任何取值。
     */
    private fun buildLaunch(
        profile: ProotLaunchProfile,
        entrypoint: List<String>,
        harnessAuthToken: String? = null,
        browserToken: String? = null,
        deviceBridgeAccess: DeviceBridgeAccess? = null,
        includeCredentials: Boolean = this.includeCredentials,
    ): RuntimeLaunchSpec {
        val secrets = if (includeCredentials) {
            store.prepareRuntimeSecrets(harnessAuthToken, browserToken, deviceBridgeAccess)
        } else {
            RuntimeSecretDelivery.NONE
        }
        val mounts = HarnessVersions.mounts(store, selectHarness, harnessVersion)
        val harnessSession = includeCredentials && harnessAuthToken != null
        val pluginWorkspace = if (harnessSession && appContext.packageName == PluginLinkPrototype.PACKAGE) {
            val manifest = store.installedManifest()
            val eligible = PluginLinkPrototype.enabled(appContext.packageName, manifest?.version, manifest?.rootfs?.sha256,
                mounts.none { it.target == "/opt/dsh" })
            val mount = if (eligible) PluginLinkPrototype.workspaceMount(store.currentRoot.toPath()) else null
            android.util.Log.i("DSHPluginLab", if (mount == null) "workspace=original" else "workspace=copy_bind_requested")
            mount
        } else null
        val moduleResolution = if (harnessSession) runCatching {
            val key = cachedProfile?.key ?: return@runCatching null
            val bundled = mounts.none { it.target == "/opt/dsh" }
            val prefetched = if (bundled && prefetchedModuleKey == key) {
                prefetchedModuleInventory?.let { future ->
                    prefetchedModuleInventory = null
                    prefetchedModuleKey = null
                    try {
                        future.get(2, TimeUnit.SECONDS)
                    } catch (_: Exception) {
                        future.cancel(true)
                        // 超时或异常不再于主启动路径上二次全量遍历，本轮直接回退原生解析。
                        RuntimeModuleCache.PrefetchedInventory(eligible = false, fingerprintComputed = true, fingerprint = null)
                    }
                }
            } else {
                null
            }
            RuntimeModuleCache.begin(
                context = appContext,
                store = store,
                key = key,
                bundled = bundled,
                verified = guestVerification.allowsSkip(key),
                precomputedBundledEligible = prefetched?.eligible ?: prefetchedBundledVerified,
                precomputedInventory = prefetched,
            )?.let { (cache, mode) ->
                moduleCache = cache
                mode
            }
        }.getOrNull() else null
        return RuntimeLaunchSpec(
            argv = RuntimeCommand.prootArgv(
                store = store,
                entrypoint = entrypoint,
                bindMounts = if (pluginWorkspace == null) profile.bindMounts + mounts else profile.bindMounts + mounts + pluginWorkspace,
                secrets = secrets,
                harnessSession = harnessSession,
                moduleResolution = moduleResolution,
                deviceBridgePort = deviceBridgeAccess?.takeIf { includeCredentials }?.port,
            ),
            environment = RuntimeCommand.hostEnvironment(appContext, store, profile.disableSeccomp),
            modelCredentialCount = secrets.modelCredentialCount,
        )
    }

    private companion object {
        private val modulePrefetchExecutor = java.util.concurrent.Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "dsh-module-inventory-prefetch").apply { isDaemon = true }
        }
        val GUEST_PROBE_ENTRYPOINT = listOf("/bin/bash", "--noprofile", "--norc", "-c", "exit 0")
        val SYSTEM_BIND_MOUNTS = listOf(ProotBindMount("/dev"), ProotBindMount("/proc"))
        const val GUEST_PROBE_TIMEOUT_SECONDS = 12L
        const val PROFILE_PREFERENCES = "runtime_launch_profile"
        const val KEY_PROFILE_KEY = "profile_key"
        const val KEY_PROFILE_DISABLE_SECCOMP = "disable_seccomp"
        const val KEY_PROFILE_EXCLUDED_GROUPS = "excluded_bind_groups"

        /**
         * 旧的整体 `/sdcard` 绑定开关。**保留常量只为了把它从偏好里删掉**（见 prepareRuntime），
         * 一旦设备上都跑过至少一次新版，这个常量就可以连同删除语句一起去掉。
         */
        const val LEGACY_KEY_PROFILE_INCLUDE_SDCARD = "include_sdcard"

        /**
         * 沙箱运行器绑定引入时的缓存键 token：见 [profileKey] 的说明。
         * 取值只需要「与上一个版本不同」，不需要表达语义。
         */
        const val PROFILE_KEY_SANDBOX_BIND = "sandbox-bind-v1"

        private fun redactDiagnosticOutput(value: String): String = value
            .replace(Regex("(?i)(api[_-]?key|token|password|secret)=?\\s*[^\\s]+"), "$1=<redacted>")
            .takeLast(4096)
    }
}

internal object RuntimeDiagnostics {
    fun runnerFailure(result: ProcessProbeResult): ClassifiedFailure = when {
        result.startError != null -> ClassifiedFailure(
            "PROOT_RUNNER_START_FAILED",
            "Android 无法执行 APK 内的 PRoot 运行器",
        )
        result.timedOut -> ClassifiedFailure("PROOT_RUNNER_TIMEOUT", "PRoot 运行器自检超时")
        else -> ClassifiedFailure("PROOT_RUNNER_REJECTED", "PRoot 运行器未通过启动自检")
    }

    fun prootFailure(result: ProcessProbeResult): ClassifiedFailure? {
        if (result.succeeded) return null
        if (result.startError != null) {
            return ClassifiedFailure("PROOT_RUNNER_START_FAILED", "Android 无法执行 APK 内的 PRoot 运行器")
        }
        if (result.timedOut) return ClassifiedFailure("PROOT_PROBE_TIMEOUT", "PRoot 启动 Ubuntu 时超时")
        // 进程已经退出但没有留下可识别文本时，按执行失败处理；不能把一次已完成的崩溃
        // 误报为超时，超时只由 ProcessProbe 的 timedOut 字段决定。
        if (result.exitCode != null && result.exitCode != 0 && result.output.isBlank()) {
            return ClassifiedFailure("PROOT_GUEST_EXEC_FAILED", "PRoot 无法加载 Ubuntu 程序")
        }
        val output = result.output.lowercase()
        return when {
            "ptrace" in output && ("operation not permitted" in output || "permission denied" in output) ->
                ClassifiedFailure("PROOT_PTRACE_DENIED", "系统内核拒绝 PRoot 所需的 ptrace 操作")
            "seccomp" in output && ("not supported" in output || "operation not permitted" in output) ->
                ClassifiedFailure("PROOT_SECCOMP_UNAVAILABLE", "系统内核的 seccomp 策略与 PRoot 不兼容")
            isProotExecFailureOutput(output) ->
                ClassifiedFailure("PROOT_GUEST_EXEC_FAILED", "PRoot 无法加载 Ubuntu 程序")
            else -> null
        }
    }

    fun shouldRetryWithoutSeccomp(result: ProcessProbeResult): Boolean =
        prootFailure(result)?.code == "PROOT_SECCOMP_UNAVAILABLE"

    fun requiredBindFailure(): ClassifiedFailure = ClassifiedFailure(
        "PROOT_REQUIRED_BIND_FAILED",
        "PRoot 无法挂载 Ubuntu 必需的系统路径",
    )

    fun guestFailure(
        results: List<ProcessProbeResult>,
        fallbackCode: String,
        fallbackMessage: String,
    ): ClassifiedFailure {
        results.forEach { result ->
            prootFailure(result)?.let { return it }
            val output = result.output.lowercase()
            when {
                "illegal instruction" in output ->
                    return ClassifiedFailure("NODE_CPU_UNSUPPORTED", "设备 CPU 无法执行内置 Node.js")
                "err_module_not_found" in output || "cannot find module" in output ->
                    return ClassifiedFailure("HARNESS_MODULE_MISSING", "Harness 运行模块不完整")
                "err_dlopen_failed" in output || "node-pty" in output && "error" in output ->
                    return ClassifiedFailure("HARNESS_NATIVE_MODULE_FAILED", "Harness 原生模块无法在当前设备运行")
            }
        }
        return ClassifiedFailure(fallbackCode, fallbackMessage)
    }

    fun harnessFailure(output: String): ClassifiedFailure {
        val normalized = output.lowercase()
        return when {
            "eaddrinuse" in normalized || "address already in use" in normalized ->
                ClassifiedFailure("HARNESS_PORT_IN_USE", "Harness 本机端口已被占用")
            "err_module_not_found" in normalized || "cannot find module" in normalized ->
                ClassifiedFailure("HARNESS_MODULE_MISSING", "Harness 运行模块不完整")
            "err_dlopen_failed" in normalized || "node-pty" in normalized && "error" in normalized ->
                ClassifiedFailure("HARNESS_NATIVE_MODULE_FAILED", "Harness 原生模块无法在当前设备运行")
            "illegal instruction" in normalized ->
                ClassifiedFailure("NODE_CPU_UNSUPPORTED", "设备 CPU 无法执行内置 Node.js")
            isProotExecFailureOutput(normalized) ->
                ClassifiedFailure("PROOT_GUEST_EXEC_FAILED", "PRoot 无法加载 Ubuntu 程序")
            else -> ClassifiedFailure("HARNESS_EXITED", "Harness 在完成启动前已退出")
        }
    }

    /**
     * 仅匹配 PRoot 自身的加载失败特征，不能匹配泛化的 `loader` 子串：
     * Node/Cordis 的任何告警堆栈都包含 `@deepseek-ai+cordis-plugin-loader` 或 `esm/loader`，
     * 泛化匹配会把普通插件告警误判为 `PROOT_GUEST_EXEC_FAILED`。
     */
    private fun isProotExecFailureOutput(normalized: String): Boolean =
        "proot error" in normalized ||
            "execve(" in normalized ||
            "proot_loader" in normalized ||
            "libdsh_proot_loader" in normalized
}

internal object ProcessProbe {
    fun run(
        spec: RuntimeLaunchSpec,
        workingDirectory: File,
        timeoutSeconds: Long,
        externalCancellation: () -> Boolean = { false },
        processStarter: (RuntimeLaunchSpec, File) -> Process = ::startProcess,
        outputLimit: Int = 16 * 1024,
        phaseDeadlineNanos: (() -> Long?)? = null,
        onLine: ((String) -> Unit)? = null,
    ): ProcessProbeResult {
        throwIfStartCancelled(externalCancellation)
        val process = try {
            processStarter(spec, workingDirectory)
        } catch (error: Throwable) {
            return ProcessProbeResult(null, false, "", error)
        }
        val output = ProcessOutputTail.drain(process, "dsh-runtime-probe", outputLimit = outputLimit, onLine = onLine)
        val completed = try {
            waitForExit(process, timeoutSeconds, externalCancellation, phaseDeadlineNanos)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            terminate(process)
            output.close()
            throw RuntimeFailure("RUNTIME_START_INTERRUPTED", "运行时启动自检被中断", error)
        } catch (failure: RuntimeFailure) {
            terminate(process)
            output.close()
            throw failure
        }
        // waitForExit 到达截止时间时，进程可能恰好在最后一次轮询后退出。
        // 先重读存活状态，避免把已经结束的崩溃误标为 timeout；只有仍在运行才执行终止。
        val timedOut = !completed && process.isAlive
        if (timedOut) terminate(process)
        output.awaitClosed(OUTPUT_DRAIN_TIMEOUT_MS)
        val result = ProcessProbeResult(
            exitCode = if (process.isAlive) null else process.exitValue(),
            timedOut = timedOut,
            output = output.snapshot(),
        )
        output.close()
        return result
    }

    private fun startProcess(spec: RuntimeLaunchSpec, workingDirectory: File): Process =
        ProcessBuilder(spec.argv)
            .directory(workingDirectory)
            .redirectErrorStream(true)
            .also { builder ->
                builder.environment().clear()
                builder.environment().putAll(spec.environment)
            }
            .start()

    internal fun waitForExit(
        process: Process,
        timeoutSeconds: Long,
        externalCancellation: () -> Boolean,
        phaseDeadlineNanos: (() -> Long?)? = null,
    ): Boolean {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds)
        while (true) {
            throwIfStartCancelled(externalCancellation)
            val now = System.nanoTime()
            val remainingNanos = (phaseDeadlineNanos?.invoke() ?: deadline) - now
            if (remainingNanos <= 0) return false
            val waitMillis = minOf(
                PROBE_CANCEL_POLL_MS,
                TimeUnit.NANOSECONDS.toMillis(remainingNanos).coerceAtLeast(1L),
            )
            if (process.waitFor(waitMillis, TimeUnit.MILLISECONDS)) return true
        }
    }

    private fun throwIfStartCancelled(externalCancellation: () -> Boolean) {
        if (externalCancellation()) {
            throw RuntimeFailure(RuntimeSupervisor.START_CANCELLED_CODE, "Harness 启动已取消")
        }
    }

    private fun terminate(process: Process) {
        process.destroy()
        try {
            if (!process.waitFor(PROBE_STOP_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                process.destroyForcibly()
                process.waitFor(PROBE_STOP_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            }
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            process.destroyForcibly()
        }
    }

    private const val PROBE_STOP_TIMEOUT_MS = 500L
    private const val PROBE_CANCEL_POLL_MS = 100L
    private const val OUTPUT_DRAIN_TIMEOUT_MS = 750L
}

internal class ProcessOutputTail private constructor(
    process: Process,
    threadName: String,
    harnessPort: Int?,
    outputLimit: Int,
    private val onLine: ((String) -> Unit)? = null,
) {
    private val buffer = TailBuffer(outputLimit.coerceIn(1024, 256 * 1024))
    private val pendingLine = StringBuilder()
    private val webAuth = harnessPort?.let(::HarnessWebAuthCapture)
    private val signal = Object()
    @Volatile private var readerClosed = false
    private var closeSignalConsumed = false
    private val input: InputStream = process.inputStream
    private val reader = Thread({
        try {
            input.use {
                val chunk = ByteArray(4096)
                while (true) {
                    val count = input.read(chunk)
                    if (count < 0) break
                    if (count > 0) {
                        val capturedUrl = webAuth?.append(chunk, count) == true
                        buffer.append(chunk, count)
                        if (capturedUrl) {
                            synchronized(signal) { signal.notifyAll() }
                        }
                        if (onLine != null) consumeLines(chunk, count, onLine)
                    }
                }
            }
        } catch (_: Throwable) {
            // Process shutdown normally closes the pipe.
        } finally {
            synchronized(signal) {
                readerClosed = true
                signal.notifyAll()
            }
        }
    }, threadName).apply {
        isDaemon = true
        start()
    }

    /**
     * 按行回调上层：Harness 包安装用它上报阶段。进度行是纯 ASCII 的 JSON，分片边界不会
     * 切断字符；其余输出（npm 日志）也照常切行，由调用方按前缀丢弃。长时间不换行的输出
     * 最多留 [MAX_PENDING_LINE] 个字符，避免没有上限地增长。
     */
    private fun consumeLines(chunk: ByteArray, count: Int, onLine: (String) -> Unit) {
        pendingLine.append(String(chunk, 0, count, Charsets.UTF_8))
        while (true) {
            val index = pendingLine.indexOf("\n")
            if (index < 0) break
            val line = pendingLine.substring(0, index).trimEnd('\r')
            pendingLine.delete(0, index + 1)
            if (line.isNotEmpty()) runCatching { onLine(line) }
        }
        if (pendingLine.length > MAX_PENDING_LINE) pendingLine.setLength(0)
    }

    fun snapshot(): String = buffer.text()

    fun harnessLaunchUrl(): String? = webAuth?.url()

    /**
     * 等待捕获到启动 URL 或输出流首次关闭，最长 [timeoutMillis] 毫秒。
     *
     * 让 `RuntimeSupervisor.waitForHarness` 在 `dsh` 打印鉴权地址的瞬间立即醒来，
     * 不必白等剩下的 100~200ms 轮询间隔；若输出流已关闭但进程尚未退出，仅首次关闭唤醒一次，
     * 后续调用仍按 [timeoutMillis] 休眠，避免进程关闭标准输出后在退出前发生 CPU 空转。
     */
    @Throws(InterruptedException::class)
    fun awaitLaunchSignal(timeoutMillis: Long) {
        if (timeoutMillis <= 0L) return
        synchronized(signal) {
            if (webAuth?.url() != null) return
            if (readerClosed) {
                if (!closeSignalConsumed) {
                    closeSignalConsumed = true
                    return
                }
                signal.wait(timeoutMillis)
                return
            }
            signal.wait(timeoutMillis)
            if (readerClosed) {
                closeSignalConsumed = true
            }
        }
    }

    fun awaitClosed(timeoutMillis: Long) {
        try {
            reader.join(timeoutMillis)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    fun close() {
        try {
            input.close()
        } catch (_: Throwable) {
            // The reader may already own a closed process pipe.
        }
        awaitClosed(READER_CLOSE_TIMEOUT_MS)
        buffer.clear()
        webAuth?.clear()
    }

    companion object {
        fun drain(
            process: Process,
            threadName: String,
            harnessPort: Int? = null,
            outputLimit: Int = MAX_OUTPUT_BYTES,
            onLine: ((String) -> Unit)? = null,
        ): ProcessOutputTail = ProcessOutputTail(process, threadName, harnessPort, outputLimit, onLine)
        private const val MAX_OUTPUT_BYTES = 16 * 1024
        private const val MAX_PENDING_LINE = 8192
        private const val READER_CLOSE_TIMEOUT_MS = 750L
    }
}

private class TailBuffer(private val capacity: Int) {
    private val bytes = ByteArray(capacity)
    private var size = 0

    @Synchronized
    fun append(source: ByteArray, count: Int) {
        if (count >= capacity) {
            source.copyInto(bytes, 0, count - capacity, count)
            size = capacity
            return
        }
        val overflow = (size + count - capacity).coerceAtLeast(0)
        if (overflow > 0) {
            bytes.copyInto(bytes, 0, overflow, size)
            size -= overflow
        }
        source.copyInto(bytes, size, 0, count)
        size += count
    }

    @Synchronized
    fun text(): String = bytes.copyOf(size).toString(Charsets.UTF_8)

    @Synchronized
    fun clear() {
        bytes.fill(0)
        size = 0
    }
}
