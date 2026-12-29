package io.deepseekharness.mobile.runtime

import android.os.Build
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.net.IDN
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

enum class RuntimePhase(val wireValue: String) {
    NOT_INSTALLED("not-installed"),
    PREPARING("preparing"),
    DOWNLOADING("downloading"),
    VERIFYING("verifying"),
    EXTRACTING("extracting"),
    READY("ready"),
    RUNNING("running"),
    STOPPING("stopping"),
    ERROR("error"),
}

enum class ModelProvider(val wireValue: String, val environmentVariable: String) {
    DEEPSEEK("deepseek", "DEEPSEEK_API_KEY"),
    OPENAI("openai", "OPENAI_API_KEY"),
    ANTHROPIC("anthropic", "ANTHROPIC_API_KEY"),
    GOOGLE("google", "GEMINI_API_KEY"),
    OPENROUTER("openrouter", "OPENROUTER_API_KEY"),
    GROQ("groq", "GROQ_API_KEY"),
    XAI("xai", "XAI_API_KEY"),
    MISTRAL("mistral", "MISTRAL_API_KEY"),
    ;

    companion object {
        fun parse(value: String): ModelProvider = entries.firstOrNull { it.wireValue == value }
            ?: throw RuntimeFailure("SETTINGS_INVALID", "模型供应商格式无效")
    }
}

enum class CustomProviderApi(val wireValue: String) {
    OPENAI_COMPLETIONS("openai-completions"),
    OPENAI_RESPONSES("openai-responses"),
    ANTHROPIC_MESSAGES("anthropic-messages"),
    ;

    companion object {
        fun parse(value: String): CustomProviderApi = entries.firstOrNull { it.wireValue == value }
            ?: throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商 API 协议不支持")
    }
}

data class CustomProviderModel(
    val id: String,
    val name: String,
    val contextWindow: Int,
    val maxTokens: Int,
    val input: List<String>? = null,
)

data class CustomModelProvider(
    val id: String,
    val name: String,
    val api: CustomProviderApi,
    val baseUrl: String,
    val models: List<CustomProviderModel>,
) {
    val environmentVariable: String
        get() = "DSH_CUSTOM_PROVIDER_${id.uppercase(Locale.ROOT).replace('-', '_')}_API_KEY"
}

data class RuntimeSource(
    val manifestUrl: URI?,
    val manifestSha256: String?,
    val libraryId: String? = null,
) {
    val isBundled: Boolean get() = manifestUrl == null && manifestSha256 == null && libraryId == null
}

data class RuntimeSettings(
    val manifestUrl: String,
    val manifestSha256: String,
    val keepScreenAwake: Boolean,
    val terminalFontSize: Int,
    val configuredModelProviders: Set<ModelProvider> = emptySet(),
    /** Providers configured in Harness' own credential file; values never leave that file. */
    val harnessConfiguredModelProviders: Set<ModelProvider> = emptySet(),
    /** Presence-only status for the official DeepSeek account grant. */
    val deepSeekAccountConfigured: Boolean = false,
    val customModelProviders: List<CustomModelProvider> = emptyList(),
    val configuredCustomModelProviders: Set<String> = emptySet(),
    val harnessConfiguredCustomModelProviders: Set<String> = emptySet(),
    /**
     * 内置供应商的默认模型 id（每家一个）。
     *
     * 只是本机记录：它是「从上游列表自动选中 / 用户自己改过」的那一项，不写进 Harness
     * 的配置，也不参与运行时启动。没有记录供应商不会出现在这张表里。
     */
    val defaultModels: Map<ModelProvider, String> = emptyMap(),
    /**
     * 后台保持 Harness：运行时启动后启用前台服务，提升本应用进程的存活优先级。
     * 默认 false，旧版本配置没有该键时同样按 false 处理。
     * 该开关不能阻止 Android 或厂商系统杀死进程。
     */
    val keepRuntimeInBackground: Boolean = false,
    /**
     * 设置中的「悬浮球」开关。默认关闭。
     *
     * 与 keepRuntimeInBackground 是两件独立的事：用户可能只想要悬浮球、
     * 不想保持运行时，也可能反过来，因此不合并成一个开关。
     */
    val overlayBallEnabled: Boolean = false,
    /**
     * 「打开应用时后台预启动本机 Harness 服务」开关。
     *
     * 语义是**只把服务启动起来、不打开页面**：开启后前端可以在应用启动后静默调用
     * startHarness，让用户再点「打开 Harness」时直接用上已经跑着的运行时；
     * 它不改变打开页面的时机与方式（页面仍由 openHarness 决定）。
     *
     * 与 keepRuntimeInBackground 也是两件独立的事：那个开关只提升**正在运行**的进程的
     * 存活优先级，这个开关决定**要不要提前把运行时拉起来**，因此不合并。
     *
     * 默认 false，旧版本配置没有该键时同样按 false 处理：预启动会让 Harness 常驻占用
     * CPU、内存与前台服务通知位，属于用户显式选择的能力，不能因为升级就替用户悄悄打开；
     * 关掉时行为与以前完全一致（只在实际启动时才拉起运行时）。
     */
    val prewarmHarness: Boolean = false,
    /**
     * Harness 对话页面的网络访问档位（默认 [PageNetworkAccess.APP]：只连本机）。
     *
     * 与模型供应商的 Base URL 是两件事：那个决定 dsh 进程能连哪里，这个决定**页面**里的
     * 图片、媒体与 fetch 能连哪里。旧版本配置没有该键时按只连本机处理，升级后行为不变。
     */
    val pageNetworkAccess: PageNetworkAccess = PageNetworkAccess.APP,
)

data class RootfsArtifact(
    val url: URI,
    val sha256: String,
    val compressedBytes: Long,
    val extractedBytes: Long,
    val compression: RootfsCompression,
)

enum class RootfsCompression(val wireValue: String) {
    GZIP("gzip"),
    ;

    companion object {
        fun parse(value: String): RootfsCompression = entries.firstOrNull { it.wireValue == value }
            ?: throw RuntimeFailure("ARCHIVE_COMPRESSION_UNSUPPORTED", "运行时归档压缩格式不受支持")
    }
}

data class RuntimeManifest(
    val rawBytes: ByteArray,
    val runtimeId: String,
    val version: String,
    val architecture: String,
    val rootfs: RootfsArtifact,
    val shellArgv: List<String>,
    val harnessArgv: List<String>,
    val harnessUri: URI,
    val harnessPort: Int,
    /**
     * 归档内的 dsh 版本，用于展示与旧格式插件清单的版本比对。
     *
     * 它是清单里的**可选**字段：旧清单没有它，界面就退回「进访客读 package.json」或直接不显示，
     * 因此解析时格式不合规一律按「未声明」处理，绝不因为一个展示字段让整份清单不可用。
     */
    val dshVersion: String? = null,
    /** null 表示旧清单未携带 mobile，空列表表示该清单没有可核实的内置包。 */
    val bundledPluginNames: List<String>? = null,
) {
    internal fun installedMetadataBytes(): ByteArray {
        val bytes = JSONObject()
            .put("schemaVersion", 1)
            .put("runtimeId", runtimeId)
            .put("version", version)
            .put("architecture", architecture)
            .put(
                "rootfs",
                JSONObject()
                    // The signed download URL is deliberately not persisted in guest-visible metadata.
                    .put("url", "https://installed.invalid/rootfs")
                    .put("sha256", rootfs.sha256)
                    .put("compressedBytes", rootfs.compressedBytes)
                    .put("extractedBytes", rootfs.extractedBytes)
                    .put("compression", rootfs.compression.wireValue),
            )
            .put(
                "entrypoints",
                JSONObject()
                    .put("shell", JSONArray(shellArgv))
                    .put("harness", JSONArray(harnessArgv)),
            )
            .put("harnessUrl", harnessUri.toASCIIString())
            .apply {
                bundledPluginNames?.let { names ->
                    val profile = JSONObject().put("bundles", JSONArray(names))
                    put("mobile", JSONObject().put("dsh", JSONObject().put("profile", profile)))
                }
            }
            // 展示字段：装上的是哪个 dsh 版本，版本列表不必进访客读包内 package.json 就能显示。
            .apply { dshVersion?.let { put("dshVersion", it) } }
            .toString()
            .toByteArray(Charsets.UTF_8)
        if (bytes.size > RuntimeLimits.MAX_MANIFEST_BYTES) {
            throw RuntimeFailure("MANIFEST_SIZE_INVALID", "运行时元数据超过限制")
        }
        return bytes
    }

    companion object {
        private val identifierPattern = Regex("^[A-Za-z0-9._-]{1,96}$")
        private val allowedShells = setOf(
            listOf("/bin/bash", "--login"),
            listOf("/bin/sh", "-l"),
        )

        fun parse(bytes: ByteArray, manifestHost: String? = null): RuntimeManifest {
            if (bytes.isEmpty() || bytes.size > RuntimeLimits.MAX_MANIFEST_BYTES) {
                throw RuntimeFailure("MANIFEST_SIZE_INVALID", "运行时清单大小无效")
            }

            val json = try {
                JSONObject(bytes.toString(Charsets.UTF_8))
            } catch (error: JSONException) {
                throw RuntimeFailure("MANIFEST_INVALID", "运行时清单格式无效", error)
            }

            val schemaVersion = json.opt("schemaVersion")
            if (schemaVersion !is Number || schemaVersion.toDouble() != 1.0) {
                throw RuntimeFailure("MANIFEST_SCHEMA_UNSUPPORTED", "不支持的运行时清单版本")
            }

            val runtimeId = requiredIdentifier(json, "runtimeId")
            val version = requiredIdentifier(json, "version")
            val architecture = requiredIdentifier(json, "architecture")
            if (architecture != "arm64-v8a" || !Build.SUPPORTED_ABIS.contains(architecture)) {
                throw RuntimeFailure("ARCHITECTURE_UNSUPPORTED", "运行时架构与设备不匹配")
            }

            val rootfsJson = requiredObject(json, "rootfs")
            val rootfsUri = RuntimeValidation.requireHttpsUri(requiredString(rootfsJson, "url"))
            if (manifestHost != null && !rootfsUri.host.equals(manifestHost, ignoreCase = true)) {
                throw RuntimeFailure("DOWNLOAD_HOST_NOT_ALLOWED", "运行时归档与清单必须使用同一下载主机")
            }
            val rootfs = RootfsArtifact(
                url = rootfsUri,
                sha256 = RuntimeValidation.requireSha256(requiredString(rootfsJson, "sha256")),
                compressedBytes = requiredLong(rootfsJson, "compressedBytes", 1, RuntimeLimits.MAX_COMPRESSED_BYTES),
                extractedBytes = requiredLong(rootfsJson, "extractedBytes", 1, RuntimeLimits.MAX_EXTRACTED_BYTES),
                compression = RootfsCompression.parse(rootfsJson.optString("compression", "gzip")),
            )

            val entrypoints = requiredObject(json, "entrypoints")
            val shellArgv = requiredArgv(entrypoints, "shell", 1, 4)
            if (shellArgv !in allowedShells) {
                throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "Ubuntu Shell 入口不在允许列表中")
            }

            val harnessArgv = requiredArgv(entrypoints, "harness", 6, 6)
            if (
                harnessArgv[0] != "/usr/local/bin/dsh" ||
                harnessArgv[1] != "web" ||
                harnessArgv[2] != "--host" ||
                harnessArgv[3] != "127.0.0.1" ||
                harnessArgv[4] != "--port"
            ) {
                throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "Harness 入口不在允许列表中")
            }
            val port = harnessArgv[5].toIntOrNull()
            if (port == null || port !in 1024..65535 || harnessArgv[5] != port.toString()) {
                throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "Harness 端口无效")
            }

            val harnessUri = validateHarnessUri(requiredString(json, "harnessUrl"), port)
            // 展示字段：形态不合规就当没写（规则见 RuntimeVersionPolicy.DSH_VERSION）。
            val dshVersion = json.optString("dshVersion", "").takeIf { RuntimeVersionPolicy.DSH_VERSION.matches(it) }
            return RuntimeManifest(
                rawBytes = bytes.copyOf(),
                runtimeId = runtimeId,
                version = version,
                architecture = architecture,
                rootfs = rootfs,
                shellArgv = shellArgv,
                harnessArgv = harnessArgv,
                harnessUri = harnessUri,
                harnessPort = port,
                dshVersion = dshVersion,
                bundledPluginNames = installedBundleNames(json),
            )
        }

        internal fun installedBundleNames(manifest: JSONObject): List<String>? =
            if (manifest.has("mobile")) readBundleNames(manifest.optJSONObject("mobile")).orEmpty() else null

        internal fun readBundleNames(profile: JSONObject?): List<String>? {
            val rows = profile?.optJSONObject("dsh")?.optJSONObject("profile")?.optJSONArray("bundles") ?: return null
            if (rows.length() !in 1..64) return null
            val names = (0 until rows.length()).map { index ->
                val name = rows.opt(index) as? String ?: return null
                name.takeIf(PluginInstallLock::isPackageName) ?: return null
            }
            return names.takeIf { it.distinct().size == it.size }
        }

        private fun requiredObject(parent: JSONObject, key: String): JSONObject = try {
            parent.getJSONObject(key)
        } catch (error: JSONException) {
            throw RuntimeFailure("MANIFEST_INVALID", "运行时清单缺少必要对象", error)
        }

        private fun requiredString(parent: JSONObject, key: String): String = try {
            parent.getString(key)
        } catch (error: JSONException) {
            throw RuntimeFailure("MANIFEST_INVALID", "运行时清单缺少必要字段", error)
        }.also {
            if (it.isEmpty() || it.length > RuntimeLimits.MAX_FIELD_CHARS || it.any(Char::isISOControl)) {
                throw RuntimeFailure("MANIFEST_INVALID", "运行时清单字段长度或字符无效")
            }
        }

        private fun requiredIdentifier(parent: JSONObject, key: String): String =
            requiredString(parent, key).also {
                if (!identifierPattern.matches(it)) {
                    throw RuntimeFailure("MANIFEST_INVALID", "运行时清单标识格式无效")
                }
            }

        private fun requiredLong(parent: JSONObject, key: String, minimum: Long, maximum: Long): Long {
            val raw = parent.opt(key)
            if (raw !is Number || !raw.toDouble().isFinite()) {
                throw RuntimeFailure("MANIFEST_INVALID", "运行时清单尺寸字段无效")
            }
            val value = raw.toLong()
            if (raw.toDouble() != value.toDouble()) throw RuntimeFailure("MANIFEST_INVALID", "运行时清单尺寸必须是整数")
            if (value !in minimum..maximum) {
                throw RuntimeFailure("MANIFEST_SIZE_INVALID", "运行时清单尺寸超过限制")
            }
            return value
        }

        private fun requiredArgv(parent: JSONObject, key: String, minimum: Int, maximum: Int): List<String> {
            val array: JSONArray = try {
                parent.getJSONArray(key)
            } catch (error: JSONException) {
                throw RuntimeFailure("MANIFEST_INVALID", "运行时入口格式无效", error)
            }
            if (array.length() !in minimum..maximum) {
                throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "运行时入口参数数量无效")
            }
            return (0 until array.length()).map { index ->
                val argument = try {
                    array.getString(index)
                } catch (error: JSONException) {
                    throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "运行时入口参数类型无效", error)
                }
                if (argument.isEmpty() || argument.length > 256 || argument.any { it == '\u0000' || it == '\r' || it == '\n' }) {
                    throw RuntimeFailure("ENTRYPOINT_NOT_ALLOWED", "运行时入口参数内容无效")
                }
                argument
            }
        }

        private fun validateHarnessUri(raw: String, expectedPort: Int): URI {
            val uri = try {
                URI(raw)
            } catch (error: URISyntaxException) {
                throw RuntimeFailure("HARNESS_URL_INVALID", "Harness 地址格式无效", error)
            }
            if (
                uri.scheme != "http" || uri.host != "127.0.0.1" || uri.port != expectedPort ||
                uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null ||
                (uri.rawPath != null && uri.rawPath != "" && uri.rawPath != "/")
            ) {
                throw RuntimeFailure("HARNESS_URL_INVALID", "Harness 必须使用固定回环地址和端口")
            }
            return URI("http", null, "127.0.0.1", expectedPort, "/", null, null)
        }
    }
}

object RuntimeLimits {
    const val MAX_MANIFEST_BYTES = 256 * 1024
    const val MAX_FIELD_CHARS = 2048
    const val MAX_COMPRESSED_BYTES = 1_610_612_736L
    const val MAX_EXTRACTED_BYTES = 6_442_450_944L
    const val MAX_ARCHIVE_ENTRIES = 250_000
    const val MAX_ARCHIVE_PATH_CHARS = 4096
    const val MAX_ARCHIVE_COMPONENT_CHARS = 255
    const val MAX_TERMINAL_INPUT_BYTES = 256 * 1024
}

object RuntimeValidation {
    private val sha256Pattern = Regex("^[a-f0-9]{64}$")
    private val customProviderIdPattern = Regex("^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
    private val customModelIdPattern = Regex("^[A-Za-z0-9][A-Za-z0-9._:/+\\-]{0,199}$")
    private val reservedProviderIds = ModelProvider.entries.mapTo(mutableSetOf()) { it.wireValue }
        .apply { addAll(listOf("constructor", "prototype", "__proto__")) }

    fun source(url: String?, digest: String?): RuntimeSource {
        val normalizedUrl = url?.trim().orEmpty()
        val normalizedDigest = digest?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (normalizedUrl.isEmpty() && normalizedDigest.isEmpty()) {
            return RuntimeSource(null, null)
        }
        if (normalizedUrl.isEmpty() || normalizedDigest.isEmpty()) {
            throw RuntimeFailure("SOURCE_INCOMPLETE", "运行时清单地址与 SHA-256 必须同时填写或同时留空")
        }
        if (normalizedUrl.length > RuntimeLimits.MAX_FIELD_CHARS) {
            throw RuntimeFailure("URL_INVALID", "运行时清单地址长度无效")
        }
        return RuntimeSource(requireHttpsUri(normalizedUrl, rejectPrivateHost = true), requireSha256(normalizedDigest))
    }

    fun settings(
        url: String?,
        digest: String?,
        keepScreenAwake: Boolean,
        terminalFontSize: Int,
        keepRuntimeInBackground: Boolean = false,
        overlayBallEnabled: Boolean = false,
        prewarmHarness: Boolean = false,
        pageNetworkAccess: PageNetworkAccess = PageNetworkAccess.APP,
    ): RuntimeSettings {
        val source = source(url, digest)
        if (terminalFontSize !in 11..24) {
            throw RuntimeFailure("SETTINGS_INVALID", "终端字号必须在 11 到 24 之间")
        }
        return RuntimeSettings(
            manifestUrl = source.manifestUrl?.toASCIIString().orEmpty(),
            manifestSha256 = source.manifestSha256.orEmpty(),
            keepScreenAwake = keepScreenAwake,
            terminalFontSize = terminalFontSize,
            keepRuntimeInBackground = keepRuntimeInBackground,
            overlayBallEnabled = overlayBallEnabled,
            prewarmHarness = prewarmHarness,
            pageNetworkAccess = pageNetworkAccess,
        )
    }

    fun providerApiKeyUpdates(value: JSONObject?): Map<ModelProvider, String> {
        if (value == null) return emptyMap()
        if (value.length() > ModelProvider.entries.size) {
            throw RuntimeFailure("SETTINGS_INVALID", "模型凭据更新数量无效")
        }
        val result = linkedMapOf<ModelProvider, String>()
        val names = value.keys()
        while (names.hasNext()) {
            val name = names.next()
            val provider = ModelProvider.parse(name)
            val rawKey = value.opt(name)
            if (rawKey !is String) throw RuntimeFailure("SETTINGS_INVALID", "模型凭据必须是字符串")
            result[provider] = requireProviderApiKey(rawKey)
        }
        return result
    }

    fun clearedProviderApiKeys(value: JSONArray?): Set<ModelProvider> {
        if (value == null) return emptySet()
        if (value.length() > ModelProvider.entries.size) {
            throw RuntimeFailure("SETTINGS_INVALID", "模型凭据清除列表格式无效")
        }
        val result = linkedSetOf<ModelProvider>()
        for (index in 0 until value.length()) {
            val rawProvider = value.opt(index)
            if (rawProvider !is String) throw RuntimeFailure("SETTINGS_INVALID", "模型供应商格式无效")
            if (!result.add(ModelProvider.parse(rawProvider))) {
                throw RuntimeFailure("SETTINGS_INVALID", "模型凭据清除列表包含重复供应商")
            }
        }
        return result
    }

    fun requireProviderApiKey(value: String): String {
        val normalized = value.trim()
        if (!providerApiKeyPattern.matches(normalized)) {
            throw RuntimeFailure("SETTINGS_INVALID", "模型凭据包含非法字符或长度无效")
        }
        return normalized
    }

    /** 校验一个模型 id（内置供应商的默认模型也走这里）。 */
    fun requireModelId(value: String): String {
        val normalized = value.trim()
        if (!customModelIdPattern.matches(normalized)) {
            throw RuntimeFailure("SETTINGS_INVALID", "模型 id 格式无效")
        }
        return normalized
    }

    /**
     * 解析「内置供应商默认模型」这张表。
     *
     * `null`（字段缺失）与「空对象」是两件事：前者表示这次保存不碰这份记录，后者表示
     * 用户把唯一一条也清掉了。调用方用 `Map` 而不是 `Map?` 区分：这里永远返回表，
     * 是否写入由插件层根据 `getObject` 是否为 null 决定。
     */
    fun defaultModelIds(value: JSONObject?): Map<ModelProvider, String> {
        if (value == null) return emptyMap()
        if (value.length() > ModelProvider.entries.size) {
            throw RuntimeFailure("SETTINGS_INVALID", "默认模型数量无效")
        }
        val result = linkedMapOf<ModelProvider, String>()
        val names = value.keys()
        while (names.hasNext()) {
            val name = names.next()
            val provider = ModelProvider.parse(name)
            val rawModel = value.opt(name)
            if (rawModel !is String) throw RuntimeFailure("SETTINGS_INVALID", "默认模型必须是字符串")
            result[provider] = requireModelId(rawModel)
        }
        return ModelProvider.entries.mapNotNull { provider -> result[provider]?.let { provider to it } }
            .toMap(linkedMapOf())
    }

    /** Validates IDs received across the JavaScript/native bridge before they select a credential. */
    fun requireModelProviderId(value: String): String {
        val normalized = value.trim()
        if (ModelProvider.entries.any { it.wireValue == normalized }) return normalized
        return requireCustomProviderId(normalized)
    }

    /** Applies the same URL policy to an ad-hoc connectivity probe as to saved settings. */
    fun requireProviderBaseUrl(value: String): String = requireProviderBaseUrlValue(value)

    fun customModelProviders(value: JSONArray?): List<CustomModelProvider> {
        if (value == null) return emptyList()
        if (value.length() > MAX_CUSTOM_PROVIDERS) throw RuntimeFailure("SETTINGS_INVALID", "最多可配置 16 个自定义供应商")
        val ids = linkedSetOf<String>()
        return (0 until value.length()).map { index ->
            val item = value.optJSONObject(index)
                ?: throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商格式无效")
            val id = requireCustomProviderId(item.opt("id"))
            if (!ids.add(id)) throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商标识不能重复")
            val modelsJson = item.optJSONArray("models")
                ?: throw RuntimeFailure("SETTINGS_INVALID", "自定义模型列表格式无效")
            if (modelsJson.length() !in 1..MAX_CUSTOM_MODELS) {
                throw RuntimeFailure("SETTINGS_INVALID", "每个自定义供应商需要 1 到 32 个模型")
            }
            val modelIds = linkedSetOf<String>()
            val models = (0 until modelsJson.length()).map { modelIndex ->
                val model = modelsJson.optJSONObject(modelIndex)
                    ?: throw RuntimeFailure("SETTINGS_INVALID", "自定义模型格式无效")
                val modelId = model.opt("id") as? String
                if (modelId == null || !customModelIdPattern.matches(modelId) || !modelIds.add(modelId)) {
                    throw RuntimeFailure("SETTINGS_INVALID", "自定义模型 ID 格式无效或重复")
                }
                val contextWindow = requireTokenCount(model.opt("contextWindow"), "模型上下文长度")
                val maxTokens = requireTokenCount(model.opt("maxTokens"), "模型最大输出长度")
                if (maxTokens > contextWindow) throw RuntimeFailure("SETTINGS_INVALID", "模型最大输出长度不能超过上下文长度")
                val inputModalities = parseModelInputModalities(model.opt("input"))
                CustomProviderModel(
                    modelId,
                    requireDisplayName(model.opt("name"), 100, "模型名称"),
                    contextWindow,
                    maxTokens,
                    inputModalities,
                )
            }
            CustomModelProvider(
                id,
                requireDisplayName(item.opt("name"), 80, "自定义供应商名称"),
                CustomProviderApi.parse(item.optString("api")),
                requireProviderBaseUrlValue(item.opt("baseUrl")),
                models,
            )
        }
    }

    private val allowedModelInputModalities = setOf("text", "image")

    private fun parseModelInputModalities(value: Any?): List<String>? {
        if (value == null || value === JSONObject.NULL) return null
        val array = value as? JSONArray
            ?: throw RuntimeFailure("SETTINGS_INVALID", "模型输入类型格式无效")
        if (array.length() !in 1..allowedModelInputModalities.size) {
            throw RuntimeFailure("SETTINGS_INVALID", "模型输入类型至少选择一项，且仅支持 text 与 image")
        }
        val result = linkedSetOf<String>()
        for (index in 0 until array.length()) {
            val modality = array.opt(index) as? String
            if (modality == null || modality !in allowedModelInputModalities || !result.add(modality)) {
                throw RuntimeFailure("SETTINGS_INVALID", "模型输入类型仅支持不重复的 text 与 image")
            }
        }
        return result.toList()
    }

    fun customProviderApiKeyUpdates(value: JSONObject?, allowedIds: Set<String>): Map<String, String> {
        if (value == null) return emptyMap()
        if (value.length() > MAX_CUSTOM_PROVIDERS) throw RuntimeFailure("SETTINGS_INVALID", "自定义模型凭据更新数量无效")
        val result = linkedMapOf<String, String>()
        val names = value.keys()
        while (names.hasNext()) {
            val id = requireCustomProviderId(names.next())
            if (id !in allowedIds) throw RuntimeFailure("SETTINGS_INVALID", "凭据更新包含不存在的自定义供应商")
            val rawKey = value.opt(id) as? String ?: throw RuntimeFailure("SETTINGS_INVALID", "自定义模型凭据必须是字符串")
            result[id] = requireProviderApiKey(rawKey)
        }
        return result
    }

    fun clearedCustomProviderApiKeys(value: JSONArray?, allowedIds: Set<String>): Set<String> {
        if (value == null) return emptySet()
        if (value.length() > MAX_CUSTOM_PROVIDERS) throw RuntimeFailure("SETTINGS_INVALID", "自定义模型凭据清除列表格式无效")
        val result = linkedSetOf<String>()
        for (index in 0 until value.length()) {
            val id = requireCustomProviderId(value.opt(index))
            if (id !in allowedIds || !result.add(id)) throw RuntimeFailure("SETTINGS_INVALID", "自定义模型凭据清除列表无效")
        }
        return result
    }

    internal fun requireCustomProviderId(value: Any?): String {
        val id = value as? String
        if (id == null || id.length > 48 || !customProviderIdPattern.matches(id) || id in reservedProviderIds) {
            throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商标识格式无效或与内置供应商重复")
        }
        return id
    }

    private fun requireDisplayName(value: Any?, maximum: Int, label: String): String {
        val normalized = (value as? String)?.trim().orEmpty()
        if (normalized.isEmpty() || normalized.length > maximum || normalized.any { it.isISOControl() || it == '<' || it == '>' }) {
            throw RuntimeFailure("SETTINGS_INVALID", "$label 包含非法字符或长度无效")
        }
        return normalized
    }

    private fun requireTokenCount(value: Any?, label: String): Int {
        val number = value as? Number ?: throw RuntimeFailure("SETTINGS_INVALID", "$label 格式无效")
        val integer = number.toInt()
        if (number.toDouble() != integer.toDouble() || integer !in 1..10_000_000) {
            throw RuntimeFailure("SETTINGS_INVALID", "$label 必须为 1 到 10000000 之间的整数")
        }
        return integer
    }

    internal fun requireProviderBaseUrlValue(value: Any?): String {
        val raw = (value as? String)?.trim().orEmpty()
        if (raw.isEmpty() || raw.length > RuntimeLimits.MAX_FIELD_CHARS || raw.any { it.isISOControl() || it == '\\' }) {
            throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商 Base URL 包含非法字符或长度无效")
        }
        val uri = try { URI(raw).normalize() } catch (error: URISyntaxException) {
            throw RuntimeFailure("SETTINGS_INVALID", "自定义供应商 Base URL 格式无效", error)
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        val host = uri.host?.lowercase(Locale.ROOT)
        if ((scheme != "https" && scheme != "http") || host.isNullOrEmpty() ||
            uri.port !in -1..65535 || uri.port == 0 || uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null
        ) throw RuntimeFailure("SETTINGS_INVALID", "Base URL 必须使用 HTTP 或 HTTPS，且不能包含凭据、查询参数或片段")
        return uri.toASCIIString().removeSuffix("/")
    }

    private const val MAX_CUSTOM_PROVIDERS = 16
    private const val MAX_CUSTOM_MODELS = 32

    fun requireSha256(value: String): String {
        val normalized = value.lowercase(Locale.ROOT)
        if (!sha256Pattern.matches(normalized)) {
            throw RuntimeFailure("DIGEST_INVALID", "SHA-256 必须是 64 位十六进制")
        }
        return normalized
    }

    private val providerApiKeyPattern = Regex("^[\\x21-\\x7E]{1,200}$")

    fun requireHttpsUri(value: String, rejectPrivateHost: Boolean = false): URI {
        if (value.isEmpty() || value.length > RuntimeLimits.MAX_FIELD_CHARS || value.any(Char::isISOControl)) {
            throw RuntimeFailure("URL_INVALID", "下载地址长度或字符无效")
        }
        val uri = try {
            URI(value).normalize()
        } catch (error: URISyntaxException) {
            throw RuntimeFailure("URL_INVALID", "下载地址格式无效", error)
        }
        val host = uri.host
        if (
            !uri.scheme.equals("https", ignoreCase = true) || host.isNullOrBlank() ||
            uri.rawUserInfo != null || uri.rawFragment != null || (uri.port != -1 && uri.port !in 1..65535)
        ) {
            throw RuntimeFailure("URL_INVALID", "下载地址必须是不含凭据和片段的 HTTPS 地址")
        }
        val asciiHost = try {
            IDN.toASCII(host, IDN.USE_STD3_ASCII_RULES).lowercase(Locale.ROOT)
        } catch (error: IllegalArgumentException) {
            throw RuntimeFailure("URL_INVALID", "下载主机名无效", error)
        }
        if (asciiHost.length > 253 || (rejectPrivateHost && isPrivateOrLocal(asciiHost))) {
            throw RuntimeFailure("URL_HOST_NOT_ALLOWED", "下载地址不能指向本机、私网或链路本地地址")
        }
        return uri
    }

    fun requirePublicDestination(host: String) {
        val addresses = try {
            InetAddress.getAllByName(host)
        } catch (error: Exception) {
            throw RuntimeFailure("DOWNLOAD_HOST_UNRESOLVED", "无法解析下载主机", error)
        }
        requirePublicAddresses(addresses.asList())
    }

    fun requirePublicAddresses(addresses: List<InetAddress>) {
        if (addresses.isEmpty() || addresses.any { isPrivateOrLocal(it) }) {
            throw RuntimeFailure("URL_HOST_NOT_ALLOWED", "下载主机解析到了本机、私网或链路本地地址")
        }
    }

    private fun isPrivateOrLocal(host: String): Boolean {
        if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true
        val literal = parseIpLiteral(host) ?: return false
        return isPrivateOrLocal(literal)
    }

    private fun isPrivateOrLocal(address: InetAddress): Boolean {
        if (
            address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
            address.isSiteLocalAddress || address.isMulticastAddress
        ) return true
        if (address is Inet6Address) return (address.address[0].toInt() and 0xfe) == 0xfc
        if (address is Inet4Address) {
            val octets = address.address.map { it.toInt() and 0xff }
            return (octets[0] == 100 && octets[1] in 64..127) ||
                (octets[0] == 198 && octets[1] in 18..19) || octets[0] >= 224
        }
        return true
    }

    private fun parseIpLiteral(host: String): InetAddress? {
        val looksIpv4 = host.all { it.isDigit() || it == '.' } && host.contains('.')
        val looksIpv6 = host.contains(':')
        if (!looksIpv4 && !looksIpv6) return null
        return try {
            val parsed = InetAddress.getByName(host)
            if (looksIpv4 && parsed !is Inet4Address) null else parsed
        } catch (_: Exception) {
            null
        }
    }
}
