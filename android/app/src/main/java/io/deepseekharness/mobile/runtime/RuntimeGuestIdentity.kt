package io.deepseekharness.mobile.runtime

import android.os.Process
import android.system.Os
import java.io.File
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.util.UUID

/** Supplies NSS entries for the uid/gids that PRoot preserves from the app process. */
object RuntimeGuestIdentity {
    data class Identity(val uid: Int, val gid: Int, val groups: List<Int>) {
        val allGroups: List<Int> get() = (listOf(gid) + groups).distinct().sorted()
    }

    private val field = Regex("^([A-Za-z]+):\\s*(.*)$")
    private val decimal = Regex("[0-9]+")

    fun readCurrent(): Identity {
        val status = runCatching { File("/proc/self/status").readText(Charsets.US_ASCII) }.getOrDefault("")
        return parseStatus(status, Process.myUid())
    }

    internal fun parseStatus(content: String, fallbackUid: Int): Identity {
        val fields = content.lineSequence().mapNotNull { line ->
            field.matchEntire(line.trim())?.let { it.groupValues[1] to it.groupValues[2] }
        }.toMap()
        val uid = fields["Uid"]?.split(Regex("\\s+"))?.getOrNull(1)?.toIntOrNull()
            ?.takeIf { it >= 0 } ?: fallbackUid.coerceAtLeast(0)
        val gid = fields["Gid"]?.split(Regex("\\s+"))?.getOrNull(1)?.toIntOrNull()
            ?.takeIf { it >= 0 } ?: uid
        val groups = fields["Groups"].orEmpty().split(Regex("\\s+"))
            .mapNotNull { it.toIntOrNull()?.takeIf { id -> id >= 0 } }
            .distinct()
        return Identity(uid, gid, groups)
    }

    internal fun passwdContent(base: String, identity: Identity): String {
        if (baseHasNumericId(base, 2, identity.uid)) return ensureTrailingNewline(base)
        val entry = "${userName(identity.uid)}:x:${identity.uid}:${identity.gid}::/root:/bin/bash"
        return ensureTrailingNewline(base) + entry + "\n"
    }

    internal fun groupContent(base: String, identity: Identity): String {
        val existing = baseHasNumericIds(base, 2)
        val additions = identity.allGroups.filterNot(existing::contains).map { id ->
            "${groupName(id)}:x:$id:"
        }
        if (additions.isEmpty()) return ensureTrailingNewline(base)
        return ensureTrailingNewline(base) + additions.joinToString("\n") + "\n"
    }

    internal fun userName(uid: Int): String {
        val appId = uid % 100000
        return if (uid >= 10000) "u${uid / 100000}_a${(appId - 10000).coerceAtLeast(0)}" else "android_uid_$uid"
    }

    internal fun groupName(gid: Int): String = when (gid) {
        1000 -> "system"
        1001 -> "radio"
        1002 -> "bluetooth"
        1003 -> "graphics"
        1004 -> "input"
        1005 -> "audio"
        1006 -> "camera"
        1007 -> "log"
        1009 -> "mount"
        1010 -> "wifi"
        1013 -> "media"
        1015 -> "sdcard_rw"
        1023 -> "media_rw"
        1028 -> "sdcard_r"
        1077 -> "ext_data_rw"
        1079 -> "ext_obb_rw"
        3003 -> "inet"
        9997 -> "everybody"
        else -> "android_gid_$gid"
    }

    @Synchronized
    fun refresh(passwdFile: File, groupFile: File, baseRoot: File, identity: Identity = readCurrent()) {
        val basePasswd = readBase(File(baseRoot, "etc/passwd"))
        val baseGroup = readBase(File(baseRoot, "etc/group"))
        writeAtomic(passwdFile, passwdContent(basePasswd, identity))
        writeAtomic(groupFile, groupContent(baseGroup, identity))
    }

    private fun readBase(file: File): String = runCatching {
        if (Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS)) file.readText(Charsets.UTF_8) else ""
    }.getOrDefault("")

    private fun baseHasNumericId(content: String, fieldIndex: Int, id: Int): Boolean =
        baseHasNumericIds(content, fieldIndex).contains(id)

    private fun baseHasNumericIds(content: String, fieldIndex: Int): Set<Int> = content.lineSequence()
        .map { it.substringBefore('#') }
        .map { it.split(':') }
        .mapNotNull { parts -> parts.getOrNull(fieldIndex)?.trim()?.takeIf(decimal::matches)?.toIntOrNull() }
        .toSet()

    private fun ensureTrailingNewline(content: String): String =
        if (content.isEmpty() || content.endsWith('\n')) content else "$content\n"

    private fun writeAtomic(destination: File, content: String) {
        val parent = destination.parentFile ?: throw RuntimeFailure("FILESYSTEM_ERROR", "访客身份映射路径无效")
        if (!parent.isDirectory && !parent.mkdirs() && !parent.isDirectory) {
            throw RuntimeFailure("FILESYSTEM_ERROR", "无法创建访客身份映射目录")
        }
        val bytes = content.toByteArray(Charsets.UTF_8)
        if (Files.isRegularFile(destination.toPath(), LinkOption.NOFOLLOW_LINKS) &&
            runCatching { destination.readBytes().contentEquals(bytes) }.getOrDefault(false)
        ) {
            runCatching { Os.chmod(destination.absolutePath, 0x124) }
            return
        }
        val temporary = File(parent, ".${destination.name}.${UUID.randomUUID()}.tmp")
        try {
            FileChannel.open(
                temporary.toPath(),
                StandardOpenOption.CREATE_NEW,
                StandardOpenOption.WRITE,
                LinkOption.NOFOLLOW_LINKS,
            ).use { channel ->
                Channels.newOutputStream(channel).use { output ->
                    output.write(bytes)
                    output.flush()
                    channel.force(true)
                }
            }
            // The guest must read these maps, but must not rewrite the host-side source.
            Os.chmod(temporary.absolutePath, 0x124)
            Os.rename(temporary.absolutePath, destination.absolutePath)
        } catch (error: Throwable) {
            runCatching { temporary.delete() }
            if (error is RuntimeFailure) throw error
            throw RuntimeFailure("FILESYSTEM_ERROR", "无法生成访客身份映射", error)
        }
    }
}
