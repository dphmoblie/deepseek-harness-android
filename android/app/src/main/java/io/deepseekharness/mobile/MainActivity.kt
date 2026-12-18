package io.deepseekharness.mobile

import android.content.Context
import android.content.Intent
import android.content.res.AssetFileDescriptor
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewDatabase
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient
import io.deepseekharness.mobile.accessibility.AccessibilityAutomationPolicy
import io.deepseekharness.mobile.runtime.RuntimeSharedInbox
import io.deepseekharness.mobile.runtime.RuntimeStore
import io.deepseekharness.mobile.runtime.SharedFileImportBatch
import io.deepseekharness.mobile.runtime.SharedFileImportBatch.Status as ImportResult
import io.deepseekharness.mobile.runtime.diagnostics.ClientIncidentLog
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import java.util.concurrent.ForkJoinPool
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Capacitor 外壳 Activity，承载管理界面（`src/` 的 React 页面）。
 *
 * 返回键语义与外壳的浏览器历史严格配合：
 *  - WebView 还有可回退的历史 → 先回退历史。外壳每次切换视图都会 `pushState`，
 *    回退后由页面的 `popstate` 把视图恢复成上一级（设置二级页 → 设置一级 → 主视图）；
 *  - 历史已经见底（外壳主视图）→ 把任务退到后台，而不是 `finish()` 掉 Activity：
 *    用户按返回只是要离开当前界面，不希望应用被结束掉，更不希望正在跑的本机运行时被拆掉。
 *
 * 关于「双重处理」：Capacitor 7.4.3 的 `BridgeActivity` 没有实现 `onBackPressed`，
 * 也不注册任何 `OnBackPressedCallback`（已核对上游源码），因此这里注册的回调是返回键的
 * 唯一处理路径。回调被消费后不会再落到 AppCompat 默认的 `finish()`；本类也刻意不重写
 * `onBackPressed()`，避免「既 goBack 又 finish」的两条路径同时生效。
 */
class MainActivity : BridgeActivity() {
    private var bridgeCreated = false
    @Volatile
    internal var highRiskSettingsVisible = false
        private set

    private val sharedImports by lazy { ViewModelProvider(this)[SharedImports::class.java] }
    private val fallbackFilePicker = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNotEmpty()) sharedImports.enqueue(applicationContext, uris, null)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // 尽早在后台线程预热 WebView 提供方，与下面的桥接初始化、布局 inflate 并行。
        warmUpWebView()
        registerPlugin(MobileRuntimePlugin::class.java)
        super.onCreate(savedInstanceState)
        bridgeCreated = true
        bridge?.let { shellBridge ->
            val localUrl = shellBridge.localUrl
            // 外壳的 pushState 和前进/后退共用地址片段，滚动时也能识别当前页。
            shellBridge.setWebViewClient(object : BridgeWebViewClient(shellBridge) {
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    highRiskSettingsVisible = AccessibilityAutomationPolicy.isHighRiskSettingsAddress(url, localUrl)
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    super.onReceivedError(view, request, error)
                    val mainFrame = request?.isForMainFrame == true
                    val errCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.errorCode else null
                    val desc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.description?.toString() else null
                    val path = request?.url?.path?.take(64).orEmpty()
                    recordShellWebViewError(
                        level = if (mainFrame) DiagnosticLevel.ERROR else DiagnosticLevel.WARN,
                        code = if (mainFrame) "SHELL_LOAD_FAILED" else "SHELL_RESOURCE_FAILED",
                        reason = if (mainFrame) "main_load_error" else "sub_load_error",
                        status = errCode?.let { kotlin.math.abs(it) },
                        detail = listOf(path, desc.orEmpty()).filter { it.isNotEmpty() }.joinToString(" - "),
                    )
                }

                override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    val statusCode = errorResponse?.statusCode ?: return
                    if (statusCode < 400) return
                    val path = request?.url?.path?.take(64).orEmpty()
                    recordShellWebViewError(
                        level = if (statusCode >= 500) DiagnosticLevel.ERROR else DiagnosticLevel.WARN,
                        code = "SHELL_HTTP_$statusCode",
                        reason = if (request?.isForMainFrame == true) "main_http_error" else "sub_http_error",
                        status = statusCode,
                        detail = "HTTP $statusCode $path",
                    )
                }

                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.didCrash() == true else true
                    recordShellWebViewError(
                        level = DiagnosticLevel.ERROR,
                        code = "SHELL_RENDERER_GONE",
                        reason = if (crashed) "did_crash" else "killed_by_system",
                        status = null,
                        detail = if (crashed) "Shell WebView renderer crashed" else "Shell WebView renderer killed by system",
                    )
                    return super.onRenderProcessGone(view, detail)
                }
            })
            highRiskSettingsVisible = AccessibilityAutomationPolicy.isHighRiskSettingsAddress(shellBridge.webView.url, localUrl)
        }
        AppOrientationPreference.apply(this)
        AppWindowInsets.apply(this)
        if (savedInstanceState == null) handleExternalFileIntent(intent)
        applySystemFontScale()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView != null && webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                // 历史见底：整个任务退到后台。不调用 finish()，也不回调 super（那会走默认的 finish），
                // 这样 Activity、WebView 历史与本机运行时原样保留，用户从最近任务回来还是原来的界面。
                moveTaskToBack(true)
            }
        })

        /*
         * 外壳壁纸可能是视频：WebView 默认 `mediaPlaybackRequiresUserGesture = true`。
         * 用户刚选完壁纸时那次手势还能放行播放，但冷启动后没有任何用户手势，
         * AppBackground 里的 muted autoplay 会被拦下，壁纸就只剩一层底色。
         * 外壳只加载本仓库打包的本地页面，这里放开自动播放不会引入外部内容。
         */
        bridge?.webView?.settings?.mediaPlaybackRequiresUserGesture = false
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // BridgeActivity.load() 也会转发启动 Intent，该次分享由 onCreate 处理。
        if (bridgeCreated) handleExternalFileIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        sharedImports.observe(::showImportResult)
        AppForeground.onActivityStarted()
        io.deepseekharness.mobile.runtime.TaskNotification.clear(this)
    }

    override fun onStop() {
        sharedImports.observe(null)
        AppForeground.onActivityStopped()
        io.deepseekharness.mobile.runtime.TaskNotification.refreshTaskStatus(this)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        AppForeground.onActivityResumed(this)
        AppOrientationPreference.apply(this)
        NavigationBarPreference.apply(this)
        // 主题可能刚在 Web 侧被改过，系统深色模式也可能在后台切换过；每次回到前台重算一次状态栏，
        // 比在每条改动路径上分别通知可靠。
        AppThemePreference.applySafely(this)
        // 用户已经回到应用，界面本身就会显示运行时状态：任务通知在这里没有存在价值（登记册 §5.5）。
        io.deepseekharness.mobile.runtime.TaskNotification.clear(this)
        // 若有等待应用内确认的高危/极危 Root 命令，用户回到应用时立即打开警告确认页。
        io.deepseekharness.mobile.shizuku.RootApprovalCoordinator.presentIfPending(this)
    }

    override fun onPause() {
        AppForeground.onActivityPaused(this)
        super.onPause()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // `uiMode` 在 configChanges 列表里，系统切换深色**不会重建本 Activity**，
        // 所以这里必须自己重算：否则「跟随系统」时状态栏会一直停在旧配色。
        AppThemePreference.applySafely(this)
    }

    /**
     * 管理界面的字号跟随系统字号（登记册 5.6-I）。
     *
     * 外壳的 CSS 已经把字号全部 rem 化、根字号也不写死，但 **WebView 不会因为系统字号变大
     * 就改变 rem 基准**——只有 `WebSettings.textZoom` 能带上这件事。不接这一步，
     * 用户在系统设置里把字体调到最大，应用内文字仍然纹丝不动。
     *
     * 时机：`fontScale` **不在** `configChanges` 列表里（见 AndroidManifest 的 MainActivity），
     * 所以系统改字号会重建 Activity，在 `onCreate` 里读一次就够；不需要额外监听。
     * `bridge` 在 `super.onCreate` 之后才可用，因此调用点放在那之后。
     */
    private fun applySystemFontScale() {
        val settings = bridge?.webView?.settings ?: return
        settings.textZoom = AppTextScale.percentOf(resources.configuration.fontScale)
    }

    /**
     * 在后台线程预热 WebView 提供方。
     *
     * 冷启动时第一个 WebView 实例化会触发系统 WebView APK 加载与 native 库初始化，
     * 这是主线程上的固定大头。[WebViewDatabase.getInstance] 内部同样会加载 WebView
     * provider，而该 API 官方允许在后台线程调用；在 onCreate 最早期发起后，它与
     * Capacitor 的桥接初始化并行，provider 初始化全局只发生一次，随后管理界面与
     * Harness 会话页创建 WebView 时直接复用。异常静默回退到系统默认的懒加载路径。
     */
    private fun recordShellWebViewError(
        level: DiagnosticLevel,
        code: String,
        reason: String,
        status: Int?,
        detail: String?,
    ) {
        val app = applicationContext
        ForkJoinPool.commonPool().execute {
            runCatching {
                val store = RuntimeStore(app)
                val fields = buildMap {
                    put("component", "shell_webview")
                    put("reason", reason)
                    put("code", code)
                    if (status != null && status > 0) put("status", status.toString())
                }
                store.diagnostics.record(level, DiagnosticEvent.WEBVIEW_ERROR, fields)
                if (store.diagnostics.enabled()) {
                    ClientIncidentLog(app).record(
                        level = level,
                        source = "webview",
                        code = code,
                        component = "shell_webview",
                        action = reason,
                        status = status,
                        detail = detail,
                    )
                }
            }
        }
    }

    private fun warmUpWebView() {
        webViewWarmupExecutor.execute {
            runCatching { WebViewDatabase.getInstance(applicationContext) }
        }
    }

    /** 从外部 Intent 拿到用户选中的 content URI，复制进私有 inbox 目录。 */
    private fun handleExternalFileIntent(intent: Intent) {
        // 普通桌面启动使用 ACTION_MAIN（或没有 action），不属于外部文件导入。
        // 只有系统明确发起的查看/分享 Intent 才进入 URI 校验，否则每次打开应用都会
        // 因为没有 URI 错误地弹出“仅支持通过系统文件提供方导入文件”。
        val action = intent.action ?: return
        if (action != Intent.ACTION_VIEW &&
            action != Intent.ACTION_SEND &&
            action != Intent.ACTION_SEND_MULTIPLE
        ) return

        val uris = when (intent.action) {
            Intent.ACTION_VIEW -> listOfNotNull(intent.data)
            Intent.ACTION_SEND -> listOfNotNull(
                @Suppress("DEPRECATION")
                (intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri)
                    ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri,
            )
            Intent.ACTION_SEND_MULTIPLE -> {
                @Suppress("DEPRECATION")
                (intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: arrayListOf<Uri>())
                    .filterIsInstance<Uri>()
                    .ifEmpty {
                        val clips = intent.clipData
                        (0 until (clips?.itemCount ?: 0)).mapNotNull { clips?.getItemAt(it)?.uri }
                    }
            }
            else -> emptyList()
        }
        val acceptedUris = uris.asSequence()
            .filter { it.scheme == "content" }
            .distinct()
            .toList()
        if (acceptedUris.isEmpty()) {
            Toast.makeText(this, "仅支持通过系统文件提供方导入文件", Toast.LENGTH_SHORT).show()
            return
        }
        sharedImports.enqueue(applicationContext, acceptedUris, acceptedMimeTypes(intent))
    }

    private fun showImportResult(completed: SharedImports.Completed) {
        val (result, fallbackMimeTypes) = completed
        val omitted = result.omittedCount
        fun report(message: String) {
            showImportToast(if (omitted == 0) message else "$message，另有 $omitted 个文件超出单次导入上限")
        }
        val partial = result.acceptedCount > 0 && result.status != ImportResult.SUCCESS && result.status != ImportResult.STAGED
        if (partial) {
            val received = if (result.deliveryComplete) "已导入" else "已暂存"
            val failure = when (result.status) {
                ImportResult.PERMISSION_DENIED -> "其余无读取权限"
                ImportResult.DESTINATION_UNAVAILABLE -> "其余无法保存"
                ImportResult.NO_SPACE -> "存储空间不足，其余文件无法保存"
                else -> "其余来源不可读"
            }
            // 已接收的文件不再用选择器整批重试，避免用户重复导入。
            report("$received ${result.acceptedCount} 个；$failure")
            return
        }
        when (result.status) {
            ImportResult.SUCCESS -> report("已导入 ${result.acceptedCount} 个文件到应用收件箱")
            ImportResult.STAGED -> report(when (result.delivery) {
                RuntimeSharedInbox.Delivery.NO_SPACE -> "已暂存 ${result.acceptedCount} 个文件，存储空间不足，无法投递到工作区"
                RuntimeSharedInbox.Delivery.UNAVAILABLE -> "已暂存 ${result.acceptedCount} 个文件，暂时无法投递到工作区"
                else -> "已暂存 ${result.acceptedCount} 个文件，运行时准备完成后可在工作区 inbox 中使用"
            })
            ImportResult.PERMISSION_DENIED -> {
                if (fallbackMimeTypes != null) launchPermissionFallback(fallbackMimeTypes)
                else report("无法读取所选文件，请更换文件提供方")
            }
            ImportResult.SOURCE_UNREADABLE -> report("文件来源不可读，请重新选择")
            ImportResult.DESTINATION_UNAVAILABLE -> report("应用收件箱不可写，导入失败")
            ImportResult.NO_SPACE -> report("存储空间不足，无法导入文件")
        }
    }

    internal class SharedImports : ViewModel() {
        data class Completed(val result: SharedFileImportBatch.Result, val fallbackMimeTypes: Array<String>?)

        private val executor = Executors.newSingleThreadExecutor()
        private val main = Handler(Looper.getMainLooper())
        private val pending = ArrayDeque<Completed>()
        private var observer: ((Completed) -> Unit)? = null
        private var cleared = false

        fun observe(listener: ((Completed) -> Unit)?) {
            observer = listener
            drain()
        }

        fun enqueue(context: Context, uris: List<Uri>, fallbackMimeTypes: Array<String>?) {
            executor.execute {
                val result = try {
                    importFiles(context, uris)
                } catch (_: Exception) {
                    SharedFileImportBatch.Result(ImportResult.SOURCE_UNREADABLE)
                }
                main.post {
                    if (!cleared) {
                        pending.addLast(Completed(result, fallbackMimeTypes))
                        drain()
                    }
                }
            }
        }

        private fun drain() {
            while (pending.isNotEmpty()) {
                val listener = observer ?: return
                listener(pending.removeFirst())
            }
        }

        override fun onCleared() {
            cleared = true
            observer = null
            pending.clear()
            executor.shutdownNow()
        }

        private fun importFiles(context: Context, uris: List<Uri>): SharedFileImportBatch.Result {
            val store = RuntimeStore(context)
            val sharedInbox = RuntimeSharedInbox(store)
            val inbox = try {
                sharedInbox.stagingDirectory()
            } catch (_: Exception) {
                return SharedFileImportBatch.Result(ImportResult.DESTINATION_UNAVAILABLE)
            }

            return SharedFileImportBatch.run(uris, importOne = { index, uri ->
                val name = context.queryDisplayName(uri) ?: "shared-file-$index"
                val safeName = name.take(MAX_SOURCE_NAME_LENGTH)
                    .replace(Regex("[^A-Za-z0-9._-]"), "_")
                    .take(MAX_FILE_NAME_LENGTH)
                    .ifEmpty { "shared-file-$index" }
                val target = File(inbox, "${UUID.randomUUID()}-$safeName")
                try {
                    sharedInbox.withPendingFile { pending ->
                        val result = context.copySharedFile(uri, pending)
                        if (result != ImportResult.SUCCESS) result
                        else {
                            RuntimeSharedInbox.withLock {
                                Files.move(pending.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
                            }
                            ImportResult.SUCCESS
                        }
                    }
                } catch (_: Exception) {
                    ImportResult.DESTINATION_UNAVAILABLE
                }
            }, deliver = sharedInbox::deliver)
        }

        private fun Context.copySharedFile(uri: Uri, target: File): ImportResult {
            val input = try {
                openSharedInputStream(uri)
            } catch (_: SecurityException) {
                return ImportResult.PERMISSION_DENIED
            } catch (_: IOException) {
                return ImportResult.SOURCE_UNREADABLE
            }

            return try {
                input.use { source ->
                    try {
                        val flags = OsConstants.O_WRONLY or OsConstants.O_TRUNC or OsConstants.O_NOFOLLOW
                        val closeOnExec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                            OsConstants.O_CLOEXEC
                        } else {
                            // Android 8.0 的内核支持该标志，Java 常量从 8.1 起才对外公开。
                            LINUX_O_CLOEXEC
                        }
                        val output = Os.open(
                            target.absolutePath,
                            flags or closeOnExec,
                            0,
                        )
                        try {
                            val buffer = ByteArray(COPY_BUFFER_BYTES)
                            while (true) {
                                if (Thread.currentThread().isInterrupted) return ImportResult.SOURCE_UNREADABLE
                                val read = try {
                                    source.read(buffer)
                                } catch (_: SecurityException) {
                                    return ImportResult.PERMISSION_DENIED
                                } catch (_: IOException) {
                                    return ImportResult.SOURCE_UNREADABLE
                                }
                                if (read < 0) break
                                var offset = 0
                                while (offset < read) {
                                    val written = Os.write(output, buffer, offset, read - offset)
                                    if (written <= 0) return ImportResult.DESTINATION_UNAVAILABLE
                                    offset += written
                                }
                            }
                            Os.fsync(output)
                        } finally {
                            Os.close(output)
                        }
                    } catch (error: ErrnoException) {
                        return when (error.errno) {
                            OsConstants.ENOSPC, OsConstants.EDQUOT -> ImportResult.NO_SPACE
                            else -> ImportResult.DESTINATION_UNAVAILABLE
                        }
                    } catch (_: SecurityException) {
                        return ImportResult.DESTINATION_UNAVAILABLE
                    } catch (_: IOException) {
                        return ImportResult.DESTINATION_UNAVAILABLE
                    }
                }
                ImportResult.SUCCESS
            } catch (_: SecurityException) {
                ImportResult.PERMISSION_DENIED
            } catch (_: IOException) {
                ImportResult.SOURCE_UNREADABLE
            }
        }

        /** 部分云文档服务只通过 typed asset 暴露虚拟文件，openInputStream 拿不到。 */
        @Throws(IOException::class, SecurityException::class)
        private fun Context.openSharedInputStream(uri: Uri): InputStream {
            try {
                contentResolver.openInputStream(uri)?.let { return it }
            } catch (_: FileNotFoundException) {
                // 普通 openInputStream 失败后回退到 openTypedAssetFileDescriptor（云文档虚拟文件走这里）。
            }
            val mimeType = try {
                contentResolver.getType(uri)
            } catch (_: Exception) {
                null
            }
                ?.takeIf(::isValidMimeType)
                ?: ANY_MIME_TYPE
            val descriptor: AssetFileDescriptor = contentResolver.openTypedAssetFileDescriptor(
                uri,
                mimeType,
                null,
            ) ?: throw FileNotFoundException("content provider returned no file descriptor")
            return try {
                descriptor.createInputStream()
            } catch (error: Exception) {
                descriptor.close()
                throw error
            }
        }

        private fun Context.queryDisplayName(uri: Uri): String? = try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun acceptedMimeTypes(intent: Intent): Array<String> {
        val types = buildList {
            intent.type?.takeIf(::isValidMimeType)?.let(::add)
            val description = intent.clipData?.description
            if (description != null) {
                for (index in 0 until description.mimeTypeCount) {
                    description.getMimeType(index)?.takeIf(::isValidMimeType)?.let(::add)
                }
            }
        }.distinct().take(MAX_MIME_TYPES)
        return types.takeIf { it.isNotEmpty() }?.toTypedArray() ?: arrayOf(ANY_MIME_TYPE)
    }

    private fun launchPermissionFallback(fallbackMimeTypes: Array<String>) {
        showImportToast("文件来源未授予读取权限，请在系统选择器中重新选择")
        try {
            fallbackFilePicker.launch(fallbackMimeTypes)
        } catch (_: RuntimeException) {
            showImportToast("无法打开系统文件选择器")
        }
    }

    private fun showImportToast(message: String) {
        Toast.makeText(applicationContext, message, Toast.LENGTH_SHORT).show()
    }

    companion object {
        /**
         * WebView 提供方预热专用线程：进程级单线程、守护线程，不随 Activity 销毁关闭。
         */
        private val webViewWarmupExecutor = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "dsh-webview-warmup").apply { isDaemon = true }
        }

        private fun isValidMimeType(value: String): Boolean =
            value.length in 3..MAX_MIME_TYPE_LENGTH &&
                value.contains('/') &&
                value.none { it.isISOControl() }

        private const val ANY_MIME_TYPE = "*/*"
        private const val COPY_BUFFER_BYTES = 16 * 1024
        private const val LINUX_O_CLOEXEC = 0x80000
        private const val MAX_FILE_NAME_LENGTH = 120
        private const val MAX_SOURCE_NAME_LENGTH = 512
        private const val MAX_MIME_TYPES = 16
        private const val MAX_MIME_TYPE_LENGTH = 127
    }

}
