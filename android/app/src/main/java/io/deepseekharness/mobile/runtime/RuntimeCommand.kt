package io.deepseekharness.mobile.runtime

import android.content.Context
import java.io.File

data class RuntimeLaunchSpec(
    val argv: List<String>,
    val environment: Map<String, String>,
    /**
     * 本次启动投递的模型凭据**条数**（只记数量，不含变量名与取值）。
     *
     * 修复前这个数字是从 argv 里数 `<PROVIDER>_API_KEY=` 形态得出的；
     * 现在 argv 里不再出现任何凭据赋值，因此改由投递计划给出（见 [RuntimeSecretDelivery]）。
     */
    val modelCredentialCount: Int = 0,
)

data class ProotBindMount(
    val source: String,
    val target: String = source,
)

data class DeviceBridgeAccess(val port: Int, val token: String, val taskRunId: String? = null)

/**
 * 组装一次 PRoot argv 所需的**全部**输入。
 *
 * 这个数据类是「argv 里不出现密钥取值」的**结构性保证**：
 * 除 [secrets] 之外没有第二个字段能携带秘密，而 [secrets] 自身只把取值留在
 * [RuntimeSecretDelivery.environmentValues] 里 —— argv 只允许出现
 * [RuntimeSecretDelivery.guestEnvironmentFile] 这个**路径**。
 *
 * 它是纯数据、不依赖 Android API，因此可以在 JVM 单测里用哨兵取值直接断言 argv 干净
 * （见 `RuntimeCommandSecretTest`）。测试之所以不是空转，是因为取值确实进入了本对象。
 */
internal data class ProotArgvInput(
    val runnerPath: String,
    val rootPath: String,
    val entrypoint: List<String>,
    val bindMounts: List<ProotBindMount> = emptyList(),
    /** 非空的 Harness 会话会额外注入 pid 文件路径与 Node 预载，用于识别 PRoot 退出后的残留子进程。 */
    val harnessPidFilePath: String? = null,
    /** 设备桥端口。**端口不是秘密**，取值本身由访客环境文件承载。 */
    val deviceBridgePort: Int? = null,
    val secrets: RuntimeSecretDelivery = RuntimeSecretDelivery.NONE,
    val moduleResolution: String? = null,
)

object RuntimeCommand {
    const val PROVIDER_PATCH_GUEST_PATH = "/root/.dsh-mobile/launcher-providers.patch.json"

    /**
     * 访客内运行时秘密环境文件的固定路径。
     *
     * 这是 argv 里**唯一**允许与秘密相关的字符串：它是路径，不含任何取值。
     * 宿主侧对应文件见 `RuntimeStore.runtimeSecretFile`。
     */
    const val GUEST_SECRET_ENV_PATH = "/root/.dsh-mobile/runtime-secrets.env"

    /** Node 预载脚本的访客路径（认证门由它在 dsh 的路由挂载前安装）。 */
    private const val MOBILE_AUTH_PRELOAD_GUEST_PATH = "/usr/local/lib/dsh-mobile-auth.cjs"

    /**
     * 访客入口包装脚本（有秘密投递时使用）。
     *
     * 先 source 0600 环境文件注入临时令牌与凭据，再**显式重写 HOME/USER/LOGNAME/SHELL** ——
     * secrets 文件里如果有 unset HOME（或用户误写）会让 Node.js 的 os.homedir() 走 fallback
     * 到 uv_os_get_passwd，在无 /etc/passwd 的 rootfs 上报 ENOENT。这里在 exec 之前强制兜底，
     * 不依赖 env -i 的传递或 secrets 文件的内容。
     */
    internal val GUEST_SECRET_SOURCE_SCRIPT = listOf(
        "if [ -r \"\$1\" ]; then set -a; . \"\$1\"; set +a",
        "else echo dsh-runtime-secret-file-unavailable >&2; exit 1; fi",
        "shift",
        "export HOME=/root USER=root LOGNAME=root SHELL=/bin/bash",
        "exec \"\$@\"",
    ).joinToString("; ")

    /**
     * 无秘密投递时的等价包装：同样在 exec 前显式设置 HOME/USER/LOGNAME/SHELL。
     * env -i HOME=/root ... 是第一道防线，但访客内 `/usr/bin/env` 在某些 rootfs 上
     * 可能行为异常（busybox 兼容差异、路径差异），这层 sh 包装作为第二道防线。
     *
     * **`exec "$@"` 不是 `exec "$0" "$@"`**：`$0` 由调用方作为独立 argv 元素传入且不进入 `$@`，
     * 因此 [GUEST_ENTRYPOINT_ARGV0] 只能当占位，真正的入口必须整份走 `$@`。
     */
    internal val GUEST_ENV_FALLBACK_SCRIPT = "export HOME=/root USER=root LOGNAME=root SHELL=/bin/bash; exec \"\$@\""

    /** `sh -c '脚本' <$0> <argv...>` 里的 `$0`：只用于占位，dsh 看到的是真正的入口。 */
    private const val GUEST_ENTRYPOINT_ARGV0 = "dsh-mobile"

    /**
     * 强制 Harness 不打开系统浏览器：应用内用 WebView 打开 loopback 地址。
     *
     * `--no-open` 是 `web` 应用的参数，不是 dsh 的全局选项；追加到 argv 末尾，
     * 避免它排在 `--patch` 等全局选项之前被 Commander 当成未知选项透传。
     */
    fun withNoOpen(entrypoint: List<String>): List<String> {
        if (entrypoint.isEmpty() || entrypoint[0] != "/usr/local/bin/dsh") return entrypoint
        if ("--no-open" in entrypoint) return entrypoint
        return entrypoint + "--no-open"
    }

    fun withProviderPatch(entrypoint: List<String>, patchPath: String?): List<String> {
        if (patchPath != null && patchPath != PROVIDER_PATCH_GUEST_PATH) {
            throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "Harness 启动配置无效")
        }
        return withPatch(entrypoint, patchPath)
    }

    /**
     * 把 `--patch` 插到 dsh 的全局选项区，并补上 dsh 需要的 `--profile <name>`。
     *
     * `dsh --patch file web` 会被 Commander 当成「首参数是选项」，不会走
     * `first !== "-" ? ["--profile", ...argv]` 的隐式 profile 补全，于是直接报
     * `error: --profile <name> is required`。带补丁时必须显式写成：
     *
     *     dsh --profile web --patch file --host ...
     *
     * `--patch` 可重复出现，provider patch 与 plugin patch 因此可以叠加。
     */
    fun withPatch(entrypoint: List<String>, patchPath: String?): List<String> {
        if (patchPath == null) return entrypoint.toList()
        if (entrypoint.isEmpty() || entrypoint[0] != "/usr/local/bin/dsh") {
            throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "Harness 启动配置无效")
        }
        val explicitProfile = entrypoint.indexOf("--profile")
        val base: List<String>
        val profileValueIndex: Int
        if (explicitProfile >= 0) {
            if (explicitProfile + 1 >= entrypoint.size) {
                throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "Harness 启动配置无效")
            }
            base = entrypoint
            profileValueIndex = explicitProfile + 1
        } else {
            val webIndex = entrypoint.indexOf("web")
            if (webIndex != 1) {
                throw RuntimeFailure("RUNTIME_CONFIG_FAILED", "Harness 启动配置无效")
            }
            base = buildList(entrypoint.size + 2) {
                add(entrypoint[0])
                add("--profile")
                add("web")
                addAll(entrypoint.drop(2))
            }
            profileValueIndex = 2
        }
        val insertAt = profileValueIndex + 1
        return buildList(base.size + 2) {
            addAll(base.take(insertAt))
            add("--patch")
            add(patchPath)
            addAll(base.drop(insertAt))
        }
    }

    /**
     * 从 [RuntimeStore] 取出组装 argv 所需的非敏感输入。
     *
     * 保留这一层是因为启动前置校验（运行器可用、根目录存在）必须只有一道门：
     * 所有启动路径（Harness、终端、探测、自检）都经过这里。
     *
     * @param secrets 秘密的**载体描述**。由 `RuntimeStore.prepareRuntimeSecrets` 在调用本方法
     *   **之前**写好文件并返回；本方法只把其中的路径放进 argv。
     */
    internal fun prootArgv(
        store: RuntimeStore,
        entrypoint: List<String>,
        bindMounts: List<ProotBindMount> = emptyList(),
        secrets: RuntimeSecretDelivery = RuntimeSecretDelivery.NONE,
        harnessSession: Boolean = false,
        moduleResolution: String? = null,
        deviceBridgePort: Int? = null,
    ): List<String> {
        if (!store.runnerAvailable()) {
            throw RuntimeFailure("RUNNER_UNAVAILABLE", "APK 未包含当前架构的受信任运行器")
        }
        if (!store.currentRoot.isDirectory) {
            throw RuntimeFailure("RUNTIME_NOT_INSTALLED", "Ubuntu 运行时尚未安装")
        }
        return prootArgv(
            ProotArgvInput(
                runnerPath = store.launchRunnerFile.absolutePath,
                rootPath = store.currentRoot.absolutePath,
                entrypoint = entrypoint,
                bindMounts = bindMounts,
                harnessPidFilePath = store.harnessPidFile.absolutePath.takeIf { harnessSession },
                deviceBridgePort = deviceBridgePort,
                secrets = secrets,
                moduleResolution = moduleResolution,
            ),
        )
    }

    /**
     * 组装 argv 的**纯函数**本体。
     *
     * 安全校验点：`env -i` 之后注入的每一项要么是固定常量，要么是**路径**或受控枚举
     * （端口）。秘密取值一律经由 [RuntimeSecretDelivery] 描述的访客文件传入，
     * 本函数只输出该文件的路径；回归单测用哨兵取值固定这一点。
     *
     * 两层防护确保 HOME 在最终 exec 前一定被正确设置：
     *  - 第一层：`env -i HOME=/root ...` 清空宿主 env 再注入受控变量；
     *  - 第二层：`/bin/sh -c 'export HOME=/root ...; exec "$@"'` 在 exec 前显式重写，
     *    即便 env 二进制或 secrets 文件有问题也能兜底。
     */
    internal fun prootArgv(input: ProotArgvInput): List<String> = buildList {
        val secretsPath = input.secrets.guestEnvironmentFile
        add(input.runnerPath)
        add("-r")
        add(input.rootPath)
        add("-w")
        add("/root")
        input.bindMounts.forEach { mount ->
            validateBindMount(mount)
            add("-b")
            add(if (mount.source == mount.target) mount.source else "${mount.source}:${mount.target}")
        }
        add("/usr/bin/env")
        add("-i")
        add("HOME=/root")
        add("USER=root")
        add("LOGNAME=root")
        add("LANG=C.UTF-8")
        add("TERM=xterm-256color")
        add("SHELL=/bin/bash")
        add("PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")
        // 端口不是秘密：同 uid 的访客本来就能从 /proc/net/tcp 看到它。
        input.deviceBridgePort?.let { add("DSH_DEVICE_BRIDGE_PORT=$it") }
        input.harnessPidFilePath?.let { pidFilePath ->
            // pid 文件路径同样是路径而非取值；RuntimeSupervisor 用完整环境条目
            // 识别 PRoot 退出后被重新挂父进程的 Harness 子进程。
            add("DSH_PIDFILE=$pidFilePath")
            add("NODE_OPTIONS=--require=$MOBILE_AUTH_PRELOAD_GUEST_PATH")
            // env -i 清空了宿主环境。仅向 Harness 传固定标记，供插件在硬链接被拒时选择回退，不挂载 /system。
            add("ANDROID_ROOT=/system")
            // 只有固定学习标记或宿主认可的公开文件摘要；不传缓存路径或凭据。
            input.moduleResolution?.takeIf { it == "record" || it.matches(Regex("[0-9a-f]{64}")) }?.let {
                add("DSH_MOBILE_RESOLUTION=$it")
            }
            // 官方插件页通过 pnpm 下载约 100 MiB 的平台组件。超时后可选依赖被跳过但安装仍会成功。
            // 仅给 Harness 会话内的 pnpm 延长单次请求时间，独立版本安装使用自己的 npm 环境。
            add("PNPM_CONFIG_FETCH_TIMEOUT=270000")
        }
        if (input.secrets.isEmpty || secretsPath == null) {
            // 同样用 sh 包装：env -i HOME=/root 是第一道防线，这里显式 export 是第二道。
            add("/bin/sh")
            add("-c")
            add(GUEST_ENV_FALLBACK_SCRIPT)
            add(GUEST_ENTRYPOINT_ARGV0)
            addAll(input.entrypoint)
        } else {
            // argv 里与秘密相关的全部内容就是这一个路径；取值在别处、在这个列表之外。
            add("/bin/sh")
            add("-c")
            add(GUEST_SECRET_SOURCE_SCRIPT)
            add(GUEST_ENTRYPOINT_ARGV0)
            add(secretsPath)
            addAll(input.entrypoint)
        }
    }

    fun hostEnvironment(
        context: Context,
        store: RuntimeStore,
        disableSeccomp: Boolean = false,
    ): Map<String, String> {
        if (!store.runnerAvailable()) {
            throw RuntimeFailure("RUNNER_UNAVAILABLE", "APK 未包含当前架构的受信任运行器")
        }
        val temporary = File(context.cacheDir, RuntimeCacheEntries.PROOT_TMP)
        if (!temporary.exists() && !temporary.mkdirs()) {
            throw RuntimeFailure("FILESYSTEM_ERROR", "无法创建运行器临时目录")
        }
        return mutableMapOf(
            "ANDROID_DATA" to "/data",
            "ANDROID_ROOT" to "/system",
            "HOME" to context.filesDir.absolutePath,
            "LANG" to "C.UTF-8",
            "LD_LIBRARY_PATH" to "",
            "PROOT_LOADER" to store.launchLoaderPath(),
            "PROOT_TMP_DIR" to temporary.absolutePath,
            "TMPDIR" to temporary.absolutePath,
        ).apply {
            if (disableSeccomp) put("PROOT_NO_SECCOMP", "1")
        }
    }

    private fun validateBindMount(mount: ProotBindMount) {
        if (!isSafeAbsolutePath(mount.source) || !isSafeAbsolutePath(mount.target)) {
            throw RuntimeFailure("RUNNER_ARGUMENT_INVALID", "PRoot 挂载路径无效")
        }
    }

    /**
     * 绑定路径的字符白名单（`/` 开头的绝对路径，分段不含 `.` / `..`）。
     *
     * 提到 `internal` 是因为**用户目录白名单必须用同一个判定**：那里如果放行一个
     * 这里会拒绝的路径（例如含空格或中文的目录名），失败会以「PRoot 起不来」的形式出现，
     * 而不是在选择的当下被拒绝。判定只有一份，两处才不会漂移。
     *
     * 放行 `~` 与 `=` 是**必需的**，不是放宽：Android 把应用装进
     * `/data/app/~~<随机串>==/<包名>-<签名串>==/`，`nativeLibraryDir` 因此带这两个字符，
     * 而它现在是移动端沙箱运行器的绑定来源（见 [RuntimeSandboxRunner]）。
     * 这两个字符在这里是惰性的：路径作为 argv 元素由 `ProcessBuilder` 直接交给 PRoot，
     * 不经过 shell（没有波浪号展开），`=` 也不参与 `-b <源>[:<目标>]` 的分隔（分隔符是 `:`）。
     */
    internal fun isSafeAbsolutePath(value: String): Boolean {
        if (value.length !in 2..MAX_ABSOLUTE_PATH_LENGTH || !SAFE_ABSOLUTE_PATH.matches(value)) return false
        return value.drop(1).split('/').all { segment ->
            segment.isNotEmpty() && segment != "." && segment != ".."
        }
    }

    private val SAFE_ABSOLUTE_PATH = Regex("^/[A-Za-z0-9._~=/-]+$")
    private const val MAX_ABSOLUTE_PATH_LENGTH = 4096
}
