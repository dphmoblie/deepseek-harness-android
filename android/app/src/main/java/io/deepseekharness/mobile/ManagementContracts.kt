package io.deepseekharness.mobile

import io.deepseekharness.mobile.runtime.PageNetworkAccess
import io.deepseekharness.mobile.runtime.RuntimeAutoSnapshotOutcome
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.StorageDirCodes
import org.json.JSONObject

// 管理协议的参数验证、重置回执、终端输出分流不依赖网页桥；两种构建运行同一套契约测试。
internal fun optionalOverlayBallEnabled(data: JSONObject): Boolean? {
    if (!data.has("overlayBallEnabled")) return null
    val value = data.opt("overlayBallEnabled")
    if (value !is Boolean) throw RuntimeFailure("SETTINGS_INVALID", "悬浮球开关格式无效")
    return value
}

/**
 * 「打开应用时预启动服务」参数：省略 `null`，显式布尔才算修改。
 *
 * 与悬浮球同一条约定，理由也一样：这个开关是一次显式选择，不能让一次「只带了部分字段」
 * 的保存把它悄悄改成关闭。非布尔直接拒绝，不猜、不转字符串。
 */
internal fun optionalPrewarmHarness(data: JSONObject): Boolean? {
    if (!data.has("prewarmHarness")) return null
    val value = data.opt("prewarmHarness")
    if (value !is Boolean) throw RuntimeFailure("SETTINGS_INVALID", "预启动设置格式无效")
    return value
}

/**
 * 页面网络访问档位：省略 `null`，显式三档之一才算修改。
 *
 * 与悬浮球、预启动同一条约定：一次「只带了部分字段」的保存不能把用户选的档位打回默认。
 * 未知字符串直接拒绝，不猜、不回落 —— 它会决定 WebView 放行哪些地址，静默兜底等于改权限。
 */
internal fun optionalPageNetworkAccess(data: JSONObject): PageNetworkAccess? {
    if (!data.has("pageNetworkAccess")) return null
    val value = data.opt("pageNetworkAccess")
    if (value !is String) throw RuntimeFailure("SETTINGS_INVALID", "网络访问设置格式无效")
    return PageNetworkAccess.parse(value) ?: throw RuntimeFailure("SETTINGS_INVALID", "网络访问设置格式无效")
}

/**
 * 投递区导出的「指定子目录」参数。
 *
 * 省略、`null` 或空白一律等价于「整个工作区」；**非字符串直接拒绝**（不猜、不转字符串）。
 * 路径本身（绝对路径、`..`、`.` 分段、超长、超深）由 `RuntimeMailboxPolicy.normalizeSubdirectory`
 * 统一校验，这里只管类型，避免两套规则漂移。
 */
internal fun optionalMailboxSubdirectory(data: JSONObject): String? {
    if (!data.has("subdirectory")) return null
    val value = data.opt("subdirectory")
    if (value == null || value == JSONObject.NULL) return null
    if (value !is String) throw RuntimeFailure("MAILBOX_INPUT_INVALID", "投递区导出目标格式无效")
    return value
}

/** 投递区根目录只允许两个固定名称；不把任意路径交给 RuntimeMailbox。 */
internal fun requiredMailboxRoot(data: JSONObject): String {
    val value = data.opt("root") as? String
    if (value != "inbox" && value != "outbox") {
        throw RuntimeFailure("MAILBOX_ROOT_INVALID", "投递区根目录无效")
    }
    return value
}

/** 可选的 outbox 子目录参数；类型必须是字符串，路径策略由 RuntimeMailbox 统一校验。 */
internal fun optionalMailboxDirectory(data: JSONObject, key: String): String? {
    if (!data.has(key)) return null
    val value = data.opt(key)
    if (value == null || value == JSONObject.NULL) return null
    if (value !is String) throw RuntimeFailure("MAILBOX_PATH_INVALID", "投递区目标目录格式无效")
    return value
}

/** 可选的共享目录 `guestPath` 参数；用于把工作区导入/导出与共享目录合并到同一套受控入口。 */
internal fun optionalStorageGuestPath(data: JSONObject): String? {
    if (!data.has("guestPath")) return null
    val value = data.opt("guestPath")
    if (value == null || value == JSONObject.NULL) return null
    if (value !is String || value.isBlank()) {
        throw RuntimeFailure(StorageDirCodes.PATH_INVALID, "共享目录访客路径格式无效")
    }
    return value
}

/** 可选的投递区根目录参数；未传时由调用方决定默认根（导入默认 inbox，导出默认 outbox）。 */
internal fun optionalMailboxRoot(data: JSONObject): String? {
    if (!data.has("root")) return null
    val value = data.opt("root")
    if (value == null || value == JSONObject.NULL) return null
    if (value !is String || (value != "inbox" && value != "outbox")) {
        throw RuntimeFailure("MAILBOX_ROOT_INVALID", "投递区根目录无效")
    }
    return value
}

/**
 * 共享目录的 `guestPath` 参数：`/mnt/user/<序号>`（取自 [storageDirsState] 条目里的同名字段）。
 *
 * 这里只拒绝「缺失 / 空白 / 非字符串」，**形态与序号范围由
 * `RuntimeStorageDirsPolicy.guestDirectoryIndex` 统一校验**（白名单里的序号语义、越界判定都只有
 * 那一份）。错误码用共享目录这一族的 `STORAGE_DIR_PATH_INVALID`，并且不带路径。
 */
internal fun requiredStorageGuestPath(data: JSONObject): String {
    val value = data.opt("guestPath") as? String
    if (value.isNullOrBlank()) throw RuntimeFailure(StorageDirCodes.PATH_INVALID, "共享目录访客路径缺失")
    return value
}

/**
 * 共享目录的 `subdirectory` 参数：语义与投递区**逐字相同**（省略/空白 = 该目录本身）。
 *
 * 这里只做类型检查；路径规则（绝对路径、`..`、`.` 分段、超长、超深）仍旧只有
 * `RuntimeMailboxPolicy.normalizeSubdirectory` 一份——与投递区共用实现，只有错误码族按链路分开
 * （`MAILBOX_INPUT_INVALID` / `STORAGE_DIR_PATH_INVALID` 都是已发布的契约，不能互换）。
 */
internal fun optionalStorageSubdirectory(data: JSONObject): String? {
    if (!data.has("subdirectory")) return null
    val value = data.opt("subdirectory")
    if (value == null || value == JSONObject.NULL) return null
    if (value !is String) throw RuntimeFailure(StorageDirCodes.PATH_INVALID, "存储目录子路径格式无效")
    return value
}

/** 保留旧版重置的顶层状态字段；未尝试备份时不追加回执，也不记快照审计。 */
internal fun <T : JSONObject> T.withResetAutoSnapshot(
    outcome: RuntimeAutoSnapshotOutcome?,
    audit: (RuntimeAutoSnapshotOutcome) -> Unit,
): T = apply {
    if (outcome != null) {
        put("autoSnapshot", outcome.toJs())
        // 审计只走既有脱敏出口。补读快照统计失败不能把已完成的重置报成失败。
        runCatching { audit(outcome) }
    }
}

internal fun dispatchTerminalOutput(
    sessionId: String,
    dataBase64: String,
    suppressPublicOutput: Boolean,
    onDeviceCommandOutput: (sessionId: String, dataBase64: String) -> Unit,
    onPublicOutput: (sessionId: String, dataBase64: String) -> Unit,
) {
    onDeviceCommandOutput(sessionId, dataBase64)
    if (!suppressPublicOutput) onPublicOutput(sessionId, dataBase64)
}
