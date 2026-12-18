package io.deepseekharness.mobile.remote

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.deepseekharness.mobile.runtime.RuntimeFailure
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/** 设备身份随 Android 应用密钥保留，协同线路和旧服务登记均有各自的记录。 */
internal class CompanionDeviceIdentity {
    data class PublicIdentity(val deviceId: String, val publicKey: String)

    fun publicIdentity(): PublicIdentity = withKey { entry ->
        val spki = entry.certificate.publicKey.encoded
        PublicIdentity(deviceIdFor(spki), encode(spki))
    }

    /** 只签固定协同握手域和已校验字段，签名接口留在原生层。 */
    fun proof(domain: String, peerId: String, localId: String, nonce: String, agreementKey: String? = null,
              pairingId: String? = null): String {
        require(domain == "pair" || domain == "auth")
        require(DEVICE_ID.matches(peerId) && DEVICE_ID.matches(localId) && NONCE.matches(nonce))
        if (agreementKey != null) {
            require(domain == "pair")
            CompanionGatewayProtocol.parseKey(CompanionGatewayProtocol.decoded(agreementKey, 160))
        }
        if (pairingId != null) require(agreementKey != null && CompanionGatewayProtocol.decoded(pairingId, 32).size == 32)
        val payload = listOfNotNull("dsh-companion-$domain-v1", peerId, localId, nonce, agreementKey, pairingId).joinToString("\n")
        return sign(localId, payload)
    }

    fun relayProof(localId: String, nonce: String): String {
        require(DEVICE_ID.matches(localId) && NONCE.matches(nonce))
        return sign(localId, "dsh-companion-relay-auth-v1\n$localId\n$nonce")
    }

    private fun sign(localId: String, payload: String): String {
        return withKey { entry ->
            check(deviceIdFor(entry.certificate.publicKey.encoded) == localId)
            encode(Signature.getInstance("SHA256withECDSA").run {
                initSign(entry.privateKey)
                update(payload.toByteArray(Charsets.UTF_8))
                sign()
            })
        }
    }

    private fun <T> withKey(action: (KeyStore.PrivateKeyEntry) -> T): T {
        try {
            val entry = synchronized(keyLock) {
                val store = KeyStore.getInstance(KEY_STORE).apply { load(null) }
                if (!store.containsAlias(KEY_ALIAS)) {
                    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEY_STORE).apply {
                        initialize(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
                            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                            .setDigests(KeyProperties.DIGEST_SHA256)
                            .build())
                        generateKeyPair()
                    }
                }
                checkNotNull(store.getEntry(KEY_ALIAS, null) as? KeyStore.PrivateKeyEntry)
            }
            return action(entry)
        } catch (error: Exception) {
            throw RuntimeFailure("COMPANION_IDENTITY_UNAVAILABLE", "安卓设备身份暂不可用", error)
        }
    }

    companion object {
        private const val KEY_STORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "dsh-companion-signing-p256-v1"
        private val keyLock = Any()
        val DEVICE_ID = Regex("^dev_[A-Za-z0-9_-]{43}$")
        val NONCE = Regex("^[A-Za-z0-9_-]{16,128}$")

        fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

        fun deviceIdFor(spki: ByteArray): String = "dev_" + encode(MessageDigest.getInstance("SHA-256").digest(spki))
    }
}
