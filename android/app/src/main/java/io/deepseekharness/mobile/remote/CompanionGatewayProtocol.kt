package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.KeyFactory
import java.security.interfaces.ECPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

internal object CompanionGatewayProtocol {
    const val VERSION = 1
    const val COMMAND = "companionGateway"
    const val CONTROL_BYTES = 64 * 1024
    const val DATA_BYTES = 512 * 1024
    const val MESSAGE_ID_BYTES = 18
    const val REPLAY_WINDOW_MS = 16 * 60_000L
    const val MAX_RESPONSE_BYTES = 1024 * 1024 + 8192
    private const val INVITE_PREFIX = "dsh-companion:"
    private const val MAX_INVITE_BYTES = 4096
    val ID = Regex("^[A-Za-z0-9_-]{1,128}$")
    val FRAME_ID = Regex("^[A-Za-z0-9_-]{16,64}$")
    val PIN = Regex("^[A-Za-z0-9_-]{43}$")
    val FRAME_LANES = setOf("control", "data")

    /** 网关持锁读取。每条新线路首次认证已计入切换，只有后续认证才可能伴随中转队列丢失。 */
    class TransportRevision {
        private var revision = 0L
        private var observed = 1L

        fun current(authentications: Long): Long {
            val count = authentications.coerceAtMost(MAX_SAFE_INTEGER)
            if (count > observed) {
                revision = (revision + count - observed).coerceAtMost(MAX_SAFE_INTEGER)
                observed = count
            }
            return revision
        }

        fun switchRoute(previousAuthentications: Long) {
            revision = (current(previousAuthentications) + 1).coerceAtMost(MAX_SAFE_INTEGER)
            observed = 1L
        }

        private companion object { const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L }
    }

    fun requireRoute(paired: Boolean, active: Boolean) {
        if (!paired) throw RuntimeFailure("COMPANION_PEER_UNKNOWN", "该设备配对已更换")
        if (!active) throw RuntimeFailure("COMPANION_ROUTE_CHANGED", "协同线路已切换")
    }

    /** 由网关持锁调用。接收回执与配对、通道和消息标识绑定，切换线路时继续生效。 */
    class Receipts(private val now: () -> Long = System::currentTimeMillis) {
        private val accepted = LinkedHashMap<String, Long>()

        // 回执绑定配对代际和通道。线路只影响网络确认的去向，切网不影响本机去重。
        fun confirm(generation: String, current: String?, lane: String, id: String, expiresAt: Long) {
            if (generation != current || expiresAt <= now()) {
                throw RuntimeFailure("COMPANION_FRAME_UNKNOWN", "协同帧已经失效或没有领取")
            }
            remember("$generation/$lane/$id")
        }

        fun contains(key: String): Boolean {
            val time = now()
            val entries = accepted.entries.iterator()
            while (entries.hasNext()) {
                if (entries.next().value > time) break
                entries.remove()
            }
            return key in accepted
        }

        fun remember(key: String) {
            if (contains(key)) return
            if (accepted.size >= 32_768) throw RuntimeFailure("COMPANION_BUSY", "协同接收队列等待确认")
            accepted[key] = now() + REPLAY_WINDOW_MS
        }

        // 仅向该配对回送当前通道已消费的编号，过滤失效、未验证和其他设备的帧。
        fun relayAck(generation: String, lane: String, ids: List<String>): JSONObject? {
            val confirmed = ids.filter { contains("$generation/$lane/$it") }
            if (confirmed.isEmpty()) return null
            return JSONObject().put("v", 1).put("kind", "gateway.ack").put("ids", JSONArray(confirmed))
        }
    }

    data class Peer(
        val deviceId: String,
        val endpoint: HttpUrl,
        val pin: String,
        val publicKey: String,
        val agreementKey: String?,
        val pairingId: String? = null,
    ) {
        fun stored(): JSONObject = JSONObject().put("device_id", deviceId).put("url", endpoint.toString())
            .put("pin", pin).put("public_key", publicKey).put("agreement_key", agreementKey).put("pairing_id", pairingId)
    }

    data class Invitation(val peer: Peer, val code: String)

    fun invitation(value: String, now: Long = System.currentTimeMillis()): Invitation {
        val text = value.trim()
        if (text.length > MAX_INVITE_BYTES || !text.startsWith(INVITE_PREFIX)) invalid()
        val input = json(decoded(text.removePrefix(INVITE_PREFIX), MAX_INVITE_BYTES))
        if (input.opt("v") != VERSION || input.opt("mode") != "lan") invalid()
        val length = expiry(input, now) - now
        if (length !in 1..(15 * 60 * 1000)) invalid()
        val code = input.opt("code") as? String ?: invalid()
        if (!CompanionDeviceIdentity.NONCE.matches(code)) invalid()
        return Invitation(peer(input), code)
    }

    fun peer(input: JSONObject): Peer {
        val (publicKey, id) = identity(input)
        val pin = input.opt("pin") as? String ?: invalid()
        if (!PIN.matches(pin) || decoded(pin, 32).size != 32) invalid()
        // 二维码分别绑定 HTTPS 证书公钥与设备签名公钥，两把密钥各自独立。
        val agreementKey = optionalKey(input)
        if (agreementKey == publicKey) invalid()
        val pairingId = if (input.has("pairing_id")) {
            val value = input.opt("pairing_id") as? String ?: invalid()
            if (agreementKey == null || decoded(value, 32).size != 32) invalid()
            value
        } else null
        return Peer(id, endpoint(input.opt("url") as? String ?: invalid()), pin, publicKey, agreementKey, pairingId)
    }

    /** 消息标识前六字节为大端毫秒时间，后十二字节为随机数。旧配对沿用全随机标识。 */
    fun messageId(random: ByteArray, pairingId: String?, now: Long = System.currentTimeMillis()): String {
        if (random.size != MESSAGE_ID_BYTES) invalid()
        if (pairingId != null) {
            for (index in 0 until 6) random[index] = (now ushr (40 - index * 8)).toByte()
        }
        return CompanionDeviceIdentity.encode(random)
    }

    fun verifyMessageId(value: String, pairingId: String?, now: Long = System.currentTimeMillis()) {
        val bytes = decoded(value, MESSAGE_ID_BYTES)
        if (bytes.size != MESSAGE_ID_BYTES) invalid()
        if (pairingId == null) return
        var issuedAt = 0L
        for (index in 0 until 6) issuedAt = (issuedAt shl 8) or (bytes[index].toLong() and 0xff)
        if (issuedAt <= now - 15 * 60_000L || issuedAt > now + 60_000L) invalid()
    }

    fun identity(input: JSONObject): Pair<String, String> {
        val publicKey = input.opt("public_key") as? String ?: invalid()
        val bytes = decoded(publicKey, 160)
        parseKey(bytes)
        val id = input.opt("device_id") as? String ?: invalid()
        if (id != CompanionDeviceIdentity.deviceIdFor(bytes)) invalid()
        return publicKey to id
    }

    fun optionalKey(input: JSONObject): String? {
        if (!input.has("agreement_key")) return null
        val key = input.opt("agreement_key") as? String ?: invalid()
        parseKey(decoded(key, 160))
        return key
    }

    fun expiry(objectValue: JSONObject, now: Long = System.currentTimeMillis()): Long {
        val value = when (val raw = objectValue.opt("expires_at")) {
            is Int -> raw.toLong()
            is Long -> raw
            else -> invalid()
        }
        if (value <= now) throw RuntimeFailure("COMPANION_EXPIRED", "配对或认证已过期")
        return value
    }

    fun endpoint(value: String): HttpUrl {
        val result = value.takeIf { it.length <= 240 }?.toHttpUrlOrNull() ?: invalid()
        if (!result.isHttps || result.username.isNotEmpty() || result.password.isNotEmpty() ||
            result.encodedPath != "/" || result.query != null || result.fragment != null) invalid()
        return result
    }

    fun frameLimit(lane: String): Int = when (lane) {
        "control" -> CONTROL_BYTES
        "data" -> DATA_BYTES
        else -> invalid()
    }

    fun json(bytes: ByteArray): JSONObject = try {
        val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        JSONObject(decoder.decode(ByteBuffer.wrap(bytes)).toString())
    } catch (_: Exception) {
        invalid()
    }

    fun decoded(text: String, maxBytes: Int): ByteArray {
        if (text.isEmpty() || text.length > (maxBytes * 4 + 2) / 3 || !text.all { it.isAsciiBase64Url() }) invalid()
        val result = runCatching { Base64.getUrlDecoder().decode(text) }.getOrElse { invalid() }
        if (result.size > maxBytes || CompanionDeviceIdentity.encode(result) != text) invalid()
        return result
    }

    fun parseKey(bytes: ByteArray): ECPublicKey {
        val key = runCatching { KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(bytes)) as ECPublicKey }
            .getOrElse { invalid() }
        // 校验 P-256 的阶与编码，避免同长度异曲线公钥进入握手。
        if (key.params.order.toString(16) != "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551" ||
            !key.encoded.contentEquals(bytes)) invalid()
        return key
    }

    fun invalid(): Nothing = throw RuntimeFailure("COMPANION_INVALID_REQUEST", "协同网关数据格式无效")

    private fun Char.isAsciiBase64Url(): Boolean = this in 'A'..'Z' || this in 'a'..'z' || this in '0'..'9' || this == '_' || this == '-'
}
