package io.deepseekharness.mobile

import android.app.KeyguardManager
import android.content.Context
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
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
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import io.deepseekharness.mobile.runtime.RuntimeSharedInbox
import io.deepseekharness.mobile.runtime.RuntimeStore
import io.deepseekharness.mobile.runtime.SharedFileImportBatch
import io.deepseekharness.mobile.runtime.SharedFileImportBatch.Status as ImportResult
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.Executors
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import io.deepseekharness.mobile.launcher.LauncherConsent
import io.deepseekharness.mobile.launcher.LauncherRoot
import io.deepseekharness.mobile.launcher.LauncherViewModel

/** 语言、条款和首次引导均由原生入口完成。打开网页不再是管理本机服务的前置条件。 */
class MainActivity : FragmentActivity() {
    private val model by viewModels<LauncherViewModel>()
    private var activated = false
    private var pendingImport: Intent? = null
    private var appearance by mutableIntStateOf(0)
    private var pendingPowerPrompt: BiometricPrompt? = null
    private var pendingPowerAction: Pair<String, (String) -> Unit>? = null
    private var pendingPowerError: ((String) -> Unit)? = null
    @Volatile internal var highRiskSettingsVisible = true
        private set

    private val sharedImports by lazy { ViewModelProvider(this)[SharedImports::class.java] }
    private val fallbackFilePicker = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNotEmpty()) sharedImports.enqueue(applicationContext, uris, null)
    }
    private val deviceCredentialLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val pending = pendingPowerAction
        val onError = pendingPowerError
        pendingPowerAction = null
        pendingPowerError = null
        if (pending == null) return@registerForActivityResult
        if (result.resultCode == RESULT_OK) pending.second(pending.first)
        else onError?.invoke("POWER_CONFIRM_CANCELLED")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppOrientationPreference.apply(this)
        AppWindowInsets.apply(this)
        if (savedInstanceState?.getBoolean("importConsumed") != true) pendingImport = intent
        setContent {
            LauncherRoot(this, appearance, ::activate, { highRiskSettingsVisible = it })
        }
    }

    /** 只有原生确认完成才获取运行时租约、消费分享文件和恢复后台预启动。 */
    private fun activate(): LauncherViewModel {
        if (!activated) {
            check(LauncherConsent.approvedVersion(this) != null)
            activated = true
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                model.resume()
                io.deepseekharness.mobile.shizuku.RootApprovalCoordinator.presentIfPending(this)
            }
            pendingImport?.let(::handleExternalFileIntent)
            pendingImport = null
        }
        return model
    }

    override fun onSaveInstanceState(state: Bundle) {
        state.putBoolean("importConsumed", pendingImport == null)
        super.onSaveInstanceState(state)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (activated) handleExternalFileIntent(intent)
        else if (intent.action in setOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE, Intent.ACTION_VIEW)) {
            setIntent(intent)
            pendingImport = intent
        }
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
        appearance++
        if (activated) model.resume()
        AppOrientationPreference.apply(this)
        NavigationBarPreference.apply(this)
        // 兼容管理页和系统均可能在后台修改主题。
        AppThemePreference.applySafely(this)
        // 用户已经回到应用，界面本身就会显示运行时状态：任务通知在这里没有存在价值（登记册 §5.5）。
        io.deepseekharness.mobile.runtime.TaskNotification.clear(this)
        // 若有等待应用内确认的高危/极危 Root 命令，用户回到应用时立即打开警告确认页。
        if (activated) io.deepseekharness.mobile.shizuku.RootApprovalCoordinator.presentIfPending(this)
    }

    override fun onPause() {
        val prompt = pendingPowerPrompt
        pendingPowerPrompt = null
        prompt?.cancelAuthentication()
        if (activated) model.pause()
        AppForeground.onActivityPaused(this)
        super.onPause()
    }

    override fun onDestroy() {
        val prompt = pendingPowerPrompt
        pendingPowerPrompt = null
        prompt?.cancelAuthentication()
        pendingPowerAction = null
        pendingPowerError = null
        super.onDestroy()
    }

    /** 手动快捷电源操作：经系统生物识别或锁屏凭据确认后回调执行编译期常量命令，绝不交给 AI。 */
    internal fun requestDevicePowerAction(
        action: String,
        onAuthenticated: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        if (action != "reboot" && action != "powerOff") {
            onError("DEVICE_POWER_ACTION_INVALID")
            return
        }
        if (io.deepseekharness.mobile.shizuku.RootEngineAccess.mode(this) !=
            io.deepseekharness.mobile.shizuku.RootEngineAccess.Mode.READ_WRITE
        ) {
            onError("ROOT_ENGINE_UNAVAILABLE")
            return
        }
        val label = if (action == "reboot") "重启设备" else "关机"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val manager = BiometricManager.from(this)
            val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
            if (manager.canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) {
                onError("POWER_CONFIRM_UNAVAILABLE")
                return
            }
            val previousPrompt = pendingPowerPrompt
            pendingPowerPrompt = null
            previousPrompt?.cancelAuthentication()
            lateinit var prompt: BiometricPrompt
            prompt = BiometricPrompt(
                this,
                ContextCompat.getMainExecutor(this),
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        if (pendingPowerPrompt !== prompt) return
                        pendingPowerPrompt = null
                        if (isFinishing || isDestroyed || !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
                        onAuthenticated(action)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (pendingPowerPrompt !== prompt) return
                        pendingPowerPrompt = null
                        if (isFinishing || isDestroyed) return
                        val code = if (errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                            errorCode == BiometricPrompt.ERROR_CANCELED
                        ) "POWER_CONFIRM_CANCELLED" else "POWER_CONFIRM_UNAVAILABLE"
                        onError(code)
                    }
                },
            )
            pendingPowerPrompt = prompt
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle("确认$label")
                .setSubtitle("通过后立即$label；此操作不会交给 AI")
                .setAllowedAuthenticators(authenticators)
                .build()
            prompt.authenticate(info)
        } else {
            val keyguard = getSystemService(KeyguardManager::class.java)
            @Suppress("DEPRECATION")
            val intent = keyguard?.createConfirmDeviceCredentialIntent(
                "确认$label",
                "通过后立即$label；此操作不会交给 AI",
            )
            if (intent == null) {
                onError("POWER_CONFIRM_UNAVAILABLE")
                return
            }
            pendingPowerAction = action to onAuthenticated
            pendingPowerError = onError
            try {
                deviceCredentialLauncher.launch(intent)
            } catch (_: Throwable) {
                pendingPowerAction = null
                pendingPowerError = null
                onError("POWER_CONFIRM_UNAVAILABLE")
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // `uiMode` 在 configChanges 列表里，系统切换深色**不会重建本 Activity**，
        // 所以这里必须自己重算：否则「跟随系统」时状态栏会一直停在旧配色。
        AppThemePreference.applySafely(this)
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

        // 只从明确分享的流和剪贴项中取 content URI；忽略格式不合法的外部载荷。
        val uris = buildList<Uri> {
            when (action) {
                Intent.ACTION_VIEW -> intent.data?.let(::add)
                Intent.ACTION_SEND -> runCatching {
                    @Suppress("DEPRECATION")
                    (intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri)?.let(::add)
                }
                Intent.ACTION_SEND_MULTIPLE -> runCatching {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.filterIsInstance<Uri>()?.let(::addAll)
                }
            }
            if (action != Intent.ACTION_VIEW) intent.clipData?.let { clips ->
                repeat(clips.itemCount) { clips.getItemAt(it).uri?.let(::add) }
            }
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
