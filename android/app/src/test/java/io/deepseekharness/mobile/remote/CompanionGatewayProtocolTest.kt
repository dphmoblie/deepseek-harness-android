package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.DeviceBridgeServer
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.shizuku.DeviceCommandRunner
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class CompanionGatewayProtocolTest {
    @Test
    fun `两路收件确认和文件发送占满时仍可发送会话信令`() {
        val token = UUID.randomUUID().toString()
        val occupied = CountDownLatch(4)
        val release = CountDownLatch(1)
        val pool = Executors.newFixedThreadPool(4)
        val bridge = DeviceBridgeServer(null, DeviceCommandRunner { _, _ -> error("协同请求不能执行命令") }, token,
            companionGateway = { text ->
                val request = JSONObject(text)
                if (request.getString("method") == "gateway.ack" || request.getJSONObject("params").getString("lane") == "data") {
                    occupied.countDown()
                    check(release.await(8, TimeUnit.SECONDS))
                }
                JSONObject().put("ok", true)
            },
        )
        fun post(method: String, lane: String): JSONObject {
            val param = JSONObject().put("method", method).put("params", JSONObject().put("lane", lane))
            val payload = JSONObject().put("command", CompanionGatewayProtocol.COMMAND).put("param", param.toString())
            val connection = URL("http://127.0.0.1:${bridge.localPort}/device-command").openConnection() as HttpURLConnection
            try {
                connection.readTimeout = 5000
                connection.connectTimeout = 2000
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.doOutput = true
                connection.outputStream.use { it.write(payload.toString().toByteArray()) }
                return connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
            } finally {
                connection.disconnect()
            }
        }
        bridge.start()
        try {
            val requests = listOf("control", "data").flatMap { lane ->
                listOf(pool.submit<JSONObject> { post("gateway.ack", lane) }, pool.submit<JSONObject> { post("gateway.send", "data") })
            }
            assertTrue(occupied.await(3, TimeUnit.SECONDS))
            assertEquals("COMPANION_BUSY", post("gateway.send", "data").getString("errorCode"))
            assertTrue(post("gateway.send", "control").getBoolean("ok"))
            release.countDown()
            requests.forEach { assertTrue(it.get(3, TimeUnit.SECONDS).getBoolean("ok")) }
            assertTrue(post("gateway.send", "data").getBoolean("ok"))
        } finally {
            release.countDown()
            bridge.stop()
            pool.shutdownNow()
        }
    }

    @Test
    fun rejectsExpiredOrWrongModeInvitation() {
        val key = key()
        val encoded = CompanionDeviceIdentity.encode(key.public.encoded)
        val id = CompanionDeviceIdentity.deviceIdFor(key.public.encoded)
        val tlsKey = key()
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        val pin = CompanionDeviceIdentity.encode(digest.digest(tlsKey.public.encoded))
        assertNotEquals(CompanionDeviceIdentity.encode(digest.digest(key.public.encoded)), pin)
        val invitation = JSONObject()
            .put("v", 1).put("mode", "lan").put("url", "https://computer.example/")
            .put("pin", pin).put("device_id", id).put("public_key", encoded)
            .put("code", "a".repeat(16)).put("expires_at", System.currentTimeMillis() + 60_000)
        val base = "dsh-companion:" + CompanionDeviceIdentity.encode(invitation.toString().toByteArray(Charsets.UTF_8))
        val accepted = CompanionGatewayProtocol.invitation(base).peer
        assertEquals(id, accepted.deviceId)
        assertEquals(pin, accepted.pin)
        assertEquals(encoded, accepted.publicKey)
        assertThrows(Exception::class.java) { CompanionGatewayProtocol.invitation("dsh-companion:" + CompanionDeviceIdentity.encode(invitation.put("mode", "relay").toString().toByteArray())) }
    }

    @Test
    fun identityIdIsDerivedFromSpki() {
        val first = key()
        val second = key()
        val firstId = CompanionDeviceIdentity.deviceIdFor(first.public.encoded)
        assertEquals(firstId, CompanionDeviceIdentity.deviceIdFor(first.public.encoded))
        assertNotEquals(firstId, CompanionDeviceIdentity.deviceIdFor(second.public.encoded))
    }

    @Test
    fun pairingContextIsValidatedAndPreservedOnRestart() {
        val signing = key().public.encoded
        val peer = JSONObject().put("device_id", CompanionDeviceIdentity.deviceIdFor(signing))
            .put("url", "https://computer.example/").put("pin", CompanionDeviceIdentity.encode(ByteArray(32)))
            .put("public_key", CompanionDeviceIdentity.encode(signing))
        val legacy = CompanionGatewayProtocol.peer(peer)
        assertEquals(legacy, CompanionGatewayProtocol.peer(legacy.stored()))
        val pairingId = CompanionDeviceIdentity.encode(ByteArray(32) { it.toByte() })
        peer.put("pairing_id", pairingId)
        assertThrows(Exception::class.java) { CompanionGatewayProtocol.peer(peer) }
        peer.put("agreement_key", CompanionDeviceIdentity.encode(key().public.encoded))
        val bound = CompanionGatewayProtocol.peer(peer)
        assertEquals(pairingId, bound.pairingId)
        assertEquals(bound, CompanionGatewayProtocol.peer(bound.stored()))
        assertThrows(Exception::class.java) { CompanionGatewayProtocol.peer(peer.put("pairing_id", pairingId.dropLast(1))) }
    }

    @Test
    fun messageTimeMatchesNodeAndRejectsStaleOrFutureFrames() {
        val now = 1_797_047_208_123L
        val pairingId = CompanionDeviceIdentity.encode(ByteArray(32))
        val id = CompanionGatewayProtocol.messageId(ByteArray(18) { 0xa5.toByte() }, pairingId, now)
        // 同一毫秒时间和随机后缀在 Node 与安卓上编码成同一标识。
        assertEquals("AaJoXEi7paWlpaWlpaWlpaWl", id)
        CompanionGatewayProtocol.verifyMessageId(id, pairingId, now + 899_999)
        CompanionGatewayProtocol.verifyMessageId(id, pairingId, now - 60_000)
        assertThrows(Exception::class.java) { CompanionGatewayProtocol.verifyMessageId(id, pairingId, now + 900_000) }
        assertThrows(Exception::class.java) { CompanionGatewayProtocol.verifyMessageId(id, pairingId, now - 60_001) }
        CompanionGatewayProtocol.verifyMessageId(id, null, now + 900_000)
    }

    @Test
    fun acceptedReceiptsExpireWithoutAffectingOtherLanes() {
        var now = 100L
        val receipts = CompanionGatewayProtocol.Receipts { now }
        receipts.remember("pair/control/id")
        now += CompanionGatewayProtocol.REPLAY_WINDOW_MS - 1
        assertTrue(receipts.contains("pair/control/id"))
        assertFalse(receipts.contains("pair/data/id"))
        assertFalse(receipts.contains("other/control/id"))
        receipts.remember("pair/control/id")
        now++
        assertFalse(receipts.contains("pair/control/id"))
    }

    @Test
    fun `中转重新认证与切网递增线路代次且旧回执不能使代次倒退`() {
        val revision = CompanionGatewayProtocol.TransportRevision()
        assertEquals(0L, revision.current(0))
        val sent = revision.current(1)
        assertEquals(0L, sent)
        assertEquals(1L, revision.current(2))
        assertEquals(1L, revision.current(2))
        assertEquals(1L, revision.current(1))
        // 两个通道尚未观察到第三次成功认证时切换线路，两个变化都计入。
        revision.switchRoute(3)
        assertEquals(3L, revision.current(0))
        assertEquals(3L, revision.current(1))
        assertEquals(4L, revision.current(2))
        assertEquals(0L, sent)
        assertEquals(9_007_199_254_740_991L, revision.current(Long.MAX_VALUE))
        revision.switchRoute(Long.MAX_VALUE)
        assertEquals(9_007_199_254_740_991L, revision.current(1))
    }

    @Test
    fun `只有配对有效的旧线路可以返回切网提示`() {
        CompanionGatewayProtocol.requireRoute(paired = true, active = true)
        val changed = assertThrows(RuntimeFailure::class.java) {
            CompanionGatewayProtocol.requireRoute(paired = true, active = false)
        }
        assertEquals("COMPANION_ROUTE_CHANGED", changed.code)
        for (active in listOf(true, false)) {
            val revoked = assertThrows(RuntimeFailure::class.java) {
                CompanionGatewayProtocol.requireRoute(paired = false, active = active)
            }
            assertEquals("COMPANION_PEER_UNKNOWN", revoked.code)
        }
    }

    @Test
    fun `补发中转回执只允许同一配对和通道已处理且仍有效的帧`() {
        var now = 100L
        val receipts = CompanionGatewayProtocol.Receipts { now }
        val ids = listOf("received", "another", "wrongLane", "unverified")
        receipts.confirm("first", "first", "control", ids[0], 101L)
        receipts.confirm("second", "second", "control", ids[1], 101L)
        receipts.confirm("first", "first", "data", ids[2], 101L)
        val first = requireNotNull(receipts.relayAck("first", "control", ids))
        assertEquals("gateway.ack", first.getString("kind"))
        assertEquals(1, first.getJSONArray("ids").length())
        assertEquals(ids[0], first.getJSONArray("ids").getString(0))
        assertEquals(first.toString(), receipts.relayAck("first", "control", ids)?.toString())
        assertEquals(null, receipts.relayAck("new", "control", ids))
        now += CompanionGatewayProtocol.REPLAY_WINDOW_MS
        assertEquals(null, receipts.relayAck("first", "control", ids))
    }

    @Test
    fun authenticatedConnectionExpiresAndCanBeRestored() {
        var now = 0L
        val connection = CompanionGatewayPresence { now }
        assertFalse(connection.online)
        connection.authenticated()
        now += 34_999L
        assertTrue(connection.online)
        now++
        assertFalse(connection.online)
        connection.authenticated()
        assertTrue(connection.online)
        connection.offline()
        assertFalse(connection.online)
    }

    @Test
    fun receiptSurvivesNetworkChangeButCannotCrossPairingOrExpiry() {
        val receipts = CompanionGatewayProtocol.Receipts { 100L }
        receipts.confirm("pair", "pair", "control", "a", 101L)
        assertTrue(receipts.contains("pair/control/a"))
        assertFalse(receipts.contains("pair/data/a"))
        assertFalse(receipts.contains("next/control/a"))
        assertThrows(Exception::class.java) { receipts.confirm("pair", null, "control", "b", 101L) }
        assertThrows(Exception::class.java) { receipts.confirm("pair", "next", "control", "b", 101L) }
        assertThrows(Exception::class.java) { receipts.confirm("pair", "pair", "control", "b", 100L) }
        assertFalse(receipts.contains("pair/control/b"))
    }

    @Test
    fun relayPresenceIsPerDeviceAndRespectsObservationAge() {
        var now = 100L
        val first = CompanionGatewayPresence { now }
        val other = CompanionGatewayPresence { now }
        assertTrue(first.shouldCheck())
        assertFalse(first.shouldCheck())
        assertTrue(other.shouldCheck())
        val report = JSONObject().put("online", true).put("seen_ago_ms", 27_000)
        first.updateFromRelay(report)
        assertTrue(first.online)
        assertFalse(other.online)
        now += 8_000L
        assertFalse(first.online)
        assertTrue(first.shouldCheck())
        for (age in listOf(-1, 35_000, Long.MAX_VALUE, "0", 0.5)) {
            first.updateFromRelay(report.put("seen_ago_ms", age))
            assertFalse(first.online)
        }
        first.updateFromRelay(report.put("seen_ago_ms", 0L))
        assertTrue(first.online)
        first.updateFromRelay(JSONObject().put("online", false))
        assertFalse(first.online)
    }

    private fun key() = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()
}
