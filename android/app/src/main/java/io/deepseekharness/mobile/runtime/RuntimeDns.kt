package io.deepseekharness.mobile.runtime

import android.content.Context
import android.net.ConnectivityManager
import android.system.Os
import java.io.BufferedOutputStream
import java.io.File
import java.net.InetAddress
import java.net.Inet4Address
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.util.UUID

object RuntimeDns {
    private val safeAddress = Regex("^[0-9A-Fa-f:.%A-Za-z_-]{1,96}$")
    private val fallbackAddresses = listOf("223.5.5.5", "119.29.29.29", "1.1.1.1", "8.8.8.8")

    fun refresh(context: Context, destination: File) {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val addresses = manager?.activeNetwork
            ?.let(manager::getLinkProperties)
            ?.dnsServers
            .orEmpty()
        val content = formatConfig(addresses).toByteArray(Charsets.US_ASCII)
        val parent = destination.parentFile
            ?: throw RuntimeFailure("FILESYSTEM_ERROR", "DNS 配置路径无效")
        if (hasSameContent(destination, content)) {
            runCatching { Os.chmod(destination.absolutePath, 0x180) }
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
                BufferedOutputStream(Channels.newOutputStream(channel), 4096).use { output ->
                    output.write(content)
                    output.flush()
                    channel.force(true)
                }
            }
            Os.chmod(temporary.absolutePath, 0x180)
            Os.rename(temporary.absolutePath, destination.absolutePath)
        } catch (error: Throwable) {
            temporary.delete()
            if (error is RuntimeFailure) throw error
            throw RuntimeFailure("FILESYSTEM_ERROR", "无法生成 Ubuntu DNS 配置", error)
        }
    }

    private const val LOCAL_HOSTS = "127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n"

    /** Android 私人 DNS 不能靠复制 DNS 服务器 IP 传给 glibc。安装期间仍按原域名做 TLS 校验。 */
    internal fun npmHosts(address: InetAddress?): ByteArray? {
        // 访客的 IPv6 可达性与宿主不同，无法确认时沿用正常 DNS，不强制绑定 IPv6。
        if (address !is Inet4Address) return null
        RuntimeValidation.requirePublicAddresses(listOf(address))
        val ip = address.address.joinToString(".") { (it.toInt() and 0xff).toString() }
        return (LOCAL_HOSTS + "$ip registry.npmjs.org\n").toByteArray(Charsets.US_ASCII)
    }

    /** Keep localhost resolution reliable even when the embedded rootfs ships an empty hosts file. */
    fun refreshHosts(destination: File) {
        val content = LOCAL_HOSTS.toByteArray(Charsets.US_ASCII)
        val parent = destination.parentFile
            ?: throw RuntimeFailure("FILESYSTEM_ERROR", "hosts 配置路径无效")
        if (hasSameContent(destination, content)) {
            runCatching { Os.chmod(destination.absolutePath, 0x180) }
            return
        }
        val temporary = File(parent, ".${destination.name}.${UUID.randomUUID()}.tmp")
        try {
            FileChannel.open(temporary.toPath(), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { channel ->
                BufferedOutputStream(Channels.newOutputStream(channel), 256).use { output ->
                    output.write(content); output.flush(); channel.force(true)
                }
            }
            Os.chmod(temporary.absolutePath, 0x180)
            Os.rename(temporary.absolutePath, destination.absolutePath)
        } catch (error: Throwable) {
            temporary.delete()
            throw RuntimeFailure("FILESYSTEM_ERROR", "无法生成 Ubuntu hosts 配置", error)
        }
    }

    internal fun formatConfig(addresses: List<InetAddress>): String {
        val normalized = addresses.asSequence()
            .filterNot { it.isAnyLocalAddress || it.isLoopbackAddress || it.isMulticastAddress }
            .mapNotNull { it.hostAddress }
            .filter { safeAddress.matches(it) }
            .distinct()
            .take(MAX_DNS_SERVERS)
            .toList()
            .ifEmpty { fallbackAddresses }
        return buildString {
            normalized.forEach { append("nameserver ").append(it).append('\n') }
            append("options timeout:2 attempts:3\n")
        }
    }

    internal fun hasSameContent(destination: File, expected: ByteArray): Boolean = try {
        val path = destination.toPath()
        java.nio.file.Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) &&
            java.nio.file.Files.size(path) == expected.size.toLong() &&
            java.nio.file.Files.readAllBytes(path).contentEquals(expected)
    } catch (_: Throwable) {
        false
    }

    private const val MAX_DNS_SERVERS = 4
}
