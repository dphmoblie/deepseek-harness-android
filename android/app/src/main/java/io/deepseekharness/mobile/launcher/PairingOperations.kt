package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.remote.CompanionDeviceIdentity
import io.deepseekharness.mobile.remote.CompanionGateway
import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONObject

internal data class PairedDevice(val id: String, val online: Boolean, val mode: String)
internal data class PairingStatus(val mode: String, val keepAlive: Boolean, val peers: List<PairedDevice>)

/** 新旧入口共用操作锁。不将二维码、中继地址、本机标识或原始响应交给界面状态。 */
internal object PairingOperations {
    val lock = Any()

    fun summary(json: JSONObject): PairingStatus {
        val rows = json.getJSONArray("peers")
        val devices = List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            val id = row.getString("device_id").also { require(CompanionDeviceIdentity.DEVICE_ID.matches(it)) }
            PairedDevice(id, row.getBoolean("online"), row.getString("mode"))
        }
        return PairingStatus(json.getString("mode"), json.getBoolean("keep_alive"), devices)
    }

    fun perform(gateway: CompanionGateway, action: String, value: String?): PairingStatus = synchronized(lock) {
        val result = when (action) {
            "refresh" -> gateway.status()
            "pair" -> gateway.pair(value?.trim()?.takeIf { it.length in 20..4096 } ?: invalid())
            "keep" -> gateway.setKeepAlive(value?.toBooleanStrictOrNull() ?: invalid())
            "revoke" -> {
                val peer = summary(gateway.status()).peers.singleOrNull { it.id == value } ?: invalid()
                gateway.revoke(peer.id)
            }
            "lan" -> gateway.setMode("lan", null)
            // 空值表示沿用已保存的中继；网关会拒绝未配置或未通过验证的中继。
            "relay" -> gateway.setMode("relay", value?.also { if (it.length !in 1..240 || it.any(Char::isISOControl)) invalid() })
            else -> invalid()
        }
        summary(result)
    }

    private fun invalid(): Nothing = throw RuntimeFailure("COMPANION_INVALID_REQUEST", "协同请求无效")
}
