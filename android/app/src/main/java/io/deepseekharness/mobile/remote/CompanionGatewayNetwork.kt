package io.deepseekharness.mobile.remote

import android.os.SystemClock
import io.deepseekharness.mobile.runtime.RuntimeFailure
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.Proxy
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.X509TrustManager

/** 与电脑端和中转服务使用同一在线窗口。休眠时间计入有效期，系统校时不延长在线状态。 */
internal class CompanionGatewayPresence(private val now: () -> Long = SystemClock::elapsedRealtime) {
    @Volatile private var onlineUntil = 0L
    private var nextCheck = 0L

    val online: Boolean get() = now() < onlineUntil

    fun authenticated() { onlineUntil = now() + WINDOW_MS }

    fun offline() { onlineUntil = 0L }

    @Synchronized
    fun shouldCheck(): Boolean {
        val time = now()
        if (time < nextCheck) return false
        nextCheck = time + 8_000L
        return true
    }

    fun updateFromRelay(result: JSONObject) {
        val age = when (val value = result.opt("seen_ago_ms")) {
            is Int -> value.toLong()
            is Long -> value
            else -> -1L
        }
        onlineUntil = if (result.opt("online") == true && age in 0L until WINDOW_MS) now() + WINDOW_MS - age else 0L
    }

    private companion object { const val WINDOW_MS = 35_000L }
}

internal class CompanionGatewayNetwork(
    private val endpoint: HttpUrl,
    private val identity: CompanionDeviceIdentity,
    private val peer: CompanionGatewayProtocol.Peer?,
    private val client: OkHttpClient = buildClient(peer?.pin),
) {
    private data class Token(val value: String, val expiresAt: Long)

    @Volatile private var token: Token? = null
    @Volatile var authentications = 0L
        private set
    private val connection = CompanionGatewayPresence()
    val reachable: Boolean get() = connection.online
    private val prefix = if (peer == null) "v1/relay/" else "v1/"
    private val tokenLock = Any()

    fun pair(invitation: CompanionGatewayProtocol.Invitation, agreementKey: String) {
        val local = identity.publicIdentity()
        val remote = invitation.peer
        val agreement = agreementKey.takeIf { remote.agreementKey != null }
        val body = JSONObject().put("code", invitation.code).put("device_id", local.deviceId).put("public_key", local.publicKey)
            .put("proof", identity.proof("pair", remote.deviceId, local.deviceId, invitation.code, agreement, remote.pairingId))
        if (agreement != null) body.put("agreement_key", agreement)
        if (remote.pairingId != null) body.put("pairing_id", remote.pairingId)
        val result = request("v1/pair/accept", body)
        if (result.opt("accepted") != true || result.opt("device_id") != remote.deviceId || result.opt("public_key") != remote.publicKey ||
            CompanionGatewayProtocol.optionalKey(result) != remote.agreementKey || result.opt("pairing_id") != remote.pairingId) {
            throw RuntimeFailure("COMPANION_INVALID_RESPONSE", "电脑网关的配对身份与二维码不一致")
        }
        // 签名挑战通过后才保存配对，确认对端已启用当前设备。
        credential()
    }

    fun send(lane: String, body: JSONObject, verifyRoute: () -> Unit): JSONObject =
        authenticated("frames/$lane", JSONObject().put("body", body), verifyRoute)

    fun receive(lane: String): JSONObject = authenticated("frames/$lane")

    fun verifyRelay() {
        check(peer == null)
        credential()
    }

    fun relayStatus(id: String): JSONObject {
        if (peer != null || !CompanionDeviceIdentity.DEVICE_ID.matches(id)) CompanionGatewayProtocol.invalid()
        return authenticated("peers/$id/status")
    }

    fun acknowledge(lane: String, ids: org.json.JSONArray): JSONObject = authenticated("frames/$lane/ack", JSONObject().put("ids", ids))

    fun close() {
        connection.offline()
        token = null
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
    }

    private fun authenticated(path: String, body: JSONObject? = null, verifyRoute: (() -> Unit)? = null): JSONObject {
        val credential = checkedCredential(verifyRoute)
        val result = try {
            request(prefix + path, body, credential.value)
        } catch (failure: RuntimeFailure) {
            if (failure.code != "COMPANION_UNAUTHENTICATED") throw failure
            synchronized(tokenLock) { if (token == credential) token = null }
            val renewed = checkedCredential(verifyRoute)
            request(prefix + path, body, renewed.value)
        }
        connection.authenticated()
        return result
    }

    private fun checkedCredential(verifyRoute: (() -> Unit)?): Token {
        val current = try {
            credential()
        } catch (failure: RuntimeFailure) {
            // 切网关闭旧连接可能中断认证。此时业务正文尚未提交，允许同一配对改走新线路。
            if (failure.code == "COMPANION_NETWORK_UNAVAILABLE") verifyRoute?.invoke()
            throw failure
        }
        verifyRoute?.invoke()
        return current
    }

    private fun credential(): Token = synchronized(tokenLock) {
        token?.takeIf { it.expiresAt > System.currentTimeMillis() + 1000 }?.let { return@synchronized it }
        val local = identity.publicIdentity()
        val body = JSONObject().put("device_id", local.deviceId)
        if (peer == null) body.put("public_key", local.publicKey)
        val initial = request(prefix + "auth/challenge", body)
        CompanionGatewayProtocol.expiry(initial)
        val challenge = initial.opt("challenge") as? String ?: CompanionGatewayProtocol.invalid()
        if (!CompanionDeviceIdentity.NONCE.matches(challenge)) CompanionGatewayProtocol.invalid()
        val proof = if (peer == null) identity.relayProof(local.deviceId, challenge)
            else identity.proof("auth", peer.deviceId, local.deviceId, challenge)
        val verified = request(prefix + "auth/verify", body.put("challenge", challenge).put("proof", proof))
        val issued = verified.opt("token") as? String ?: CompanionGatewayProtocol.invalid()
        if (!CompanionDeviceIdentity.NONCE.matches(issued)) CompanionGatewayProtocol.invalid()
        Token(issued, CompanionGatewayProtocol.expiry(verified)).also {
            authentications++
            token = it
            connection.authenticated()
        }
    }

    private fun request(path: String, data: JSONObject? = null, bearer: String? = null): JSONObject {
        val url = endpoint.newBuilder().addPathSegments(path).build()
        val request = Request.Builder().url(url).header("Accept", "application/json").apply {
            if (bearer != null) header("Authorization", "Bearer $bearer")
            if (data != null) post(data.toString().toRequestBody(JSON_MEDIA_TYPE))
        }.build()
        try {
            return client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    // 中转拒绝访问单台未登记电脑时，其他设备仍可使用已认证的同一条线路。
                    if (peer != null || bearer == null || response.code == 401 || response.code >= 500) connection.offline()
                    val code = when (response.code) {
                        401 -> "COMPANION_UNAUTHENTICATED"
                        403 -> "COMPANION_DENIED"
                        409 -> "COMPANION_CONFLICT"
                        413 -> "COMPANION_MESSAGE_TOO_LARGE"
                        429 -> "COMPANION_BUSY"
                        else -> "COMPANION_NETWORK_UNAVAILABLE"
                    }
                    throw RuntimeFailure(code, "协同网关拒绝请求")
                }
                val stream = response.body?.byteStream() ?: CompanionGatewayProtocol.invalid()
                stream.use { input ->
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (bytes.size() + count > CompanionGatewayProtocol.MAX_RESPONSE_BYTES) {
                            throw RuntimeFailure("COMPANION_MESSAGE_TOO_LARGE", "协同网关响应超过大小限制")
                        }
                        bytes.write(buffer, 0, count)
                    }
                    CompanionGatewayProtocol.json(bytes.toByteArray())
                }
            }
        } catch (error: SSLException) {
            connection.offline()
            throw RuntimeFailure("COMPANION_TLS_FAILED", "协同网关的证书校验失败", error)
        } catch (error: IOException) {
            connection.offline()
            throw RuntimeFailure("COMPANION_NETWORK_UNAVAILABLE", "暂时无法连接到协同网关", error)
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        fun buildClient(pin: String?): OkHttpClient = OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).proxy(Proxy.NO_PROXY)
            .connectTimeout(2, TimeUnit.SECONDS).readTimeout(3, TimeUnit.SECONDS).callTimeout(4, TimeUnit.SECONDS)
            .apply {
                if (pin != null) {
                    // 扫码绑定当前电脑叶证书的公钥。连接仍由 OkHttp 校验主机名和证书有效期。
                    val expected = CompanionGatewayProtocol.decoded(pin, 32)
                    val trust = object : X509TrustManager {
                        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
                        override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String) =
                            throw CertificateException("不接受客户端证书")
                        override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String) {
                            val leaf = chain.firstOrNull() ?: throw CertificateException("缺少服务证书")
                            leaf.checkValidity()
                            val actual = MessageDigest.getInstance("SHA-256").digest(leaf.publicKey.encoded)
                            if (!MessageDigest.isEqual(expected, actual)) throw CertificateException("服务证书公钥不匹配")
                        }
                    }
                    val sslContext = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
                    sslSocketFactory(sslContext.socketFactory, trust)
                }
            }.build()
    }
}
