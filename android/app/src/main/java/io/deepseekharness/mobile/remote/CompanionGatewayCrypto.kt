package io.deepseekharness.mobile.remote

import android.content.Context
import io.deepseekharness.mobile.runtime.RuntimeCredentialCipher
import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONObject
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** 身份签名和交换密钥各自独立。旧版 Android 的交换私钥使用应用 Keystore 密钥封存。 */
internal class CompanionGatewayCrypto(context: Context) {
    private val preferences = context.getSharedPreferences("dsh-companion-exchange-v1", Context.MODE_PRIVATE)
    private val credentialCipher = RuntimeCredentialCipher()
    private val random = SecureRandom()
    private val pair by lazy { loadPair() }
    val agreementKey: String get() = CompanionDeviceIdentity.encode(pair.public.encoded)

    private fun loadPair(): KeyPair = synchronized(keyLock) {
        try {
            val public = preferences.getString("public", null)
            val wrapped = preferences.getString("private", null)
            if (public != null && wrapped != null) {
                val key = CompanionGatewayProtocol.parseKey(CompanionGatewayProtocol.decoded(public, 160))
                val privateBytes = credentialCipher.decrypt(wrapped)
                try {
                    return@synchronized KeyPair(key, KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(privateBytes)))
                } finally {
                    privateBytes.fill(0)
                }
            }
            check(public == null && wrapped == null)
            val created = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
            val privateBytes = created.private.encoded
            try {
                check(preferences.edit()
                    .putString("public", CompanionDeviceIdentity.encode(created.public.encoded))
                    .putString("private", credentialCipher.encrypt(privateBytes)).commit())
                created
            } finally {
                privateBytes.fill(0)
            }
        } catch (error: Exception) {
            throw RuntimeFailure("COMPANION_IDENTITY_UNAVAILABLE", "协同交换密钥暂不可用", error)
        }
    }

    fun seal(body: JSONObject, lane: String, local: String, peer: CompanionGatewayProtocol.Peer): JSONObject {
        val remoteKey = peer.agreementKey ?: throw RuntimeFailure("COMPANION_REPAIR_REQUIRED", "请重新配对电脑以使用中转")
        val messageId = CompanionGatewayProtocol.messageId(ByteArray(CompanionGatewayProtocol.MESSAGE_ID_BYTES).also(random::nextBytes), peer.pairingId)
        val keyId = fingerprint(agreementKey, remoteKey, peer.pairingId)
        val nonce = ByteArray(12).also(random::nextBytes)
        val ciphertext = transform(Cipher.ENCRYPT_MODE, lane, messageId, keyId, local, peer.deviceId, remoteKey, peer.pairingId, nonce,
            body.toString().toByteArray(Charsets.UTF_8))
        return JSONObject().put("v", 1).put("src_device_id", local).put("dst_device_id", peer.deviceId)
            .put("message_id", messageId).put("key_id", keyId).put("nonce", CompanionDeviceIdentity.encode(nonce))
            .put("ciphertext", CompanionDeviceIdentity.encode(ciphertext))
    }

    fun open(envelope: JSONObject, lane: String, local: String, peer: CompanionGatewayProtocol.Peer): JSONObject {
        val remoteKey = peer.agreementKey ?: CompanionGatewayProtocol.invalid()
        val keyId = fingerprint(remoteKey, agreementKey, peer.pairingId)
        val messageId = envelope.opt("message_id") as? String ?: CompanionGatewayProtocol.invalid()
        CompanionGatewayProtocol.verifyMessageId(messageId, peer.pairingId)
        if (envelope.opt("v") != 1 || envelope.opt("src_device_id") != peer.deviceId || envelope.opt("dst_device_id") != local ||
            envelope.opt("key_id") != keyId || envelope.keys().asSequence().any {
                it !in setOf("v", "src_device_id", "dst_device_id", "message_id", "key_id", "nonce", "ciphertext")
            }) CompanionGatewayProtocol.invalid()
        val nonce = CompanionGatewayProtocol.decoded(envelope.optString("nonce"), 12)
        if (nonce.size != 12) CompanionGatewayProtocol.invalid()
        val ciphertext = CompanionGatewayProtocol.decoded(
            envelope.optString("ciphertext"),
            CompanionGatewayProtocol.frameLimit(lane) + GCM_TAG_BYTES,
        )
        if (ciphertext.size <= GCM_TAG_BYTES) CompanionGatewayProtocol.invalid()
        val plaintext = transform(Cipher.DECRYPT_MODE, lane, messageId, keyId, peer.deviceId, local, remoteKey, peer.pairingId, nonce, ciphertext)
        return CompanionGatewayProtocol.json(plaintext)
    }

    private fun transform(mode: Int, lane: String, messageId: String, keyId: String, source: String, target: String,
                          peerKey: String, pairingId: String?, nonce: ByteArray, data: ByteArray): ByteArray {
        try {
            val shared = KeyAgreement.getInstance("ECDH").run {
                init(pair.private)
                doPhase(CompanionGatewayProtocol.parseKey(CompanionGatewayProtocol.decoded(peerKey, 160)), true)
                generateSecret()
            }
            val mac = Mac.getInstance("HmacSHA256")
            val key = try {
                mac.init(SecretKeySpec("dsh-companion-e2ee-v1".toByteArray(Charsets.UTF_8), "HmacSHA256"))
                val prk = mac.doFinal(shared)
                try {
                    mac.init(SecretKeySpec(prk, "HmacSHA256"))
                    mac.update(listOfNotNull(source, target, pairingId).joinToString("\n").toByteArray(Charsets.UTF_8))
                    mac.doFinal(byteArrayOf(1))
                } finally {
                    prk.fill(0)
                }
            } finally {
                shared.fill(0)
            }
            return try {
                Cipher.getInstance("AES/GCM/NoPadding").run {
                    init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BYTES * 8, nonce))
                    updateAAD("1\n$source\n$target\n$messageId\n$keyId\n$lane".toByteArray(Charsets.UTF_8))
                    doFinal(data)
                }
            } finally {
                key.fill(0)
            }
        } catch (error: Exception) {
            throw RuntimeFailure("COMPANION_ENCRYPTION_FAILED", "协同加密信封验证失败", error)
        }
    }

    private fun fingerprint(first: String, second: String, pairingId: String?): String = CompanionDeviceIdentity.encode(
        MessageDigest.getInstance("SHA-256").digest(listOfNotNull(first, second, pairingId).joinToString("\n").toByteArray(Charsets.UTF_8)),
    )

    private companion object {
        const val GCM_TAG_BYTES = 16
        val keyLock = Any()
    }
}
