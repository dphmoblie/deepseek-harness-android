package io.deepseekharness.mobile.runtime

import java.io.File
import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Path

/** 使用固定的目录句柄发布文件，避免访客换掉路径或并发创建同名文件。 */
internal object RuntimeSharedFilePublisher {
    private val available = try {
        System.loadLibrary("dsh_pty")
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    fun publish(
        sourceDirectory: Path?,
        sourceName: Path,
        runtimeAnchor: Path,
        targetDirectories: List<String>,
        targetName: Path,
    ): RuntimeSharedInbox.Delivery {
        if (!available) return RuntimeSharedInbox.Delivery.UNAVAILABLE
        return when (publishNative(
            sourceDirectory?.toString()?.toByteArray(),
            sourceName.toString().toByteArray(),
            runtimeAnchor.toString().toByteArray(),
            targetDirectories.joinToString("/").toByteArray(),
            targetName.toString().toByteArray(),
        )) {
            0 -> RuntimeSharedInbox.Delivery.DELIVERED
            1 -> RuntimeSharedInbox.Delivery.STAGED
            2 -> RuntimeSharedInbox.Delivery.NO_SPACE
            3 -> throw FileAlreadyExistsException(targetName.toString())
            else -> RuntimeSharedInbox.Delivery.UNAVAILABLE
        }
    }

    fun publishSnapshot(temporary: File, target: File, sessionRoot: File) {
        val anchor = sessionRoot.toPath().toAbsolutePath().normalize().parent
        val directory = target.toPath().toAbsolutePath().normalize().parent
        require(temporary.parentFile == target.parentFile && directory.startsWith(anchor))
        val outcome = publish(
            null, temporary.toPath().fileName, anchor, anchor.relativize(directory).map(Path::toString), target.toPath().fileName,
        )
        if (outcome != RuntimeSharedInbox.Delivery.DELIVERED) throw IOException("Cannot publish restored file: $outcome")
    }

    fun exchangeMailbox(source: Path, destination: Path) {
        val anchor = source.toAbsolutePath().normalize().parent
        val workspace = destination.toAbsolutePath().normalize().parent
        if (!available || workspace == anchor || !workspace.startsWith(anchor) ||
            !exchangeMailboxNative(
                anchor.toString().toByteArray(),
                source.fileName.toString().toByteArray(),
                anchor.relativize(workspace).joinToString("/").toByteArray(),
                destination.fileName.toString().toByteArray(),
            )
        ) {
            throw RuntimeFailure(MailboxCodes.FILESYSTEM_ERROR, "无法原子替换投递区导入目录")
        }
    }

    private external fun exchangeMailboxNative(
        anchor: ByteArray,
        stagingName: ByteArray,
        workspace: ByteArray,
        destinationName: ByteArray,
    ): Boolean

    private external fun publishNative(
        sourceDirectory: ByteArray?,
        sourceName: ByteArray,
        runtimeAnchor: ByteArray,
        targetDirectories: ByteArray,
        targetName: ByteArray,
    ): Int
}
