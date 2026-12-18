package io.deepseekharness.mobile.remote

import android.content.Context
import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.OkHttpClient

/** 安卓协同网关只传输已配对设备的帧，业务请求由各端插件独立校验。 */
internal class CompanionGateway(
    context: Context,
    private val identity: CompanionDeviceIdentity,
    private val relayClient: () -> OkHttpClient = { CompanionGatewayNetwork.buildClient(null) },
) {
    private data class Route(
        val peer: CompanionGatewayProtocol.Peer,
        val network: CompanionGatewayNetwork,
        val generation: String = UUID.randomUUID().toString(),
    ) {
        var directAfterPair = false
        var relayPresence = CompanionGatewayPresence()
    }
    private data class Pending(val route: Route, val network: CompanionGatewayNetwork, val lane: String, val expiresAt: Long) {
        fun key(id: String) = "${route.generation}/$lane/$id"
    }
    private val prefs = context.getSharedPreferences("dsh-companion-gateway-v1", Context.MODE_PRIVATE)
    private val crypto = CompanionGatewayCrypto(context)
    private val lock = Any()
    private val roundRobinByLane = CompanionGatewayProtocol.FRAME_LANES.associateWith { AtomicInteger() }
    private val pending = LinkedHashMap<String, Pending>()
    private val receipts = CompanionGatewayProtocol.Receipts()
    private val transportRevision = CompanionGatewayProtocol.TransportRevision()
    private val pairingObservers = mutableMapOf<Route, MutableSet<() -> Unit>>()
    @Volatile private var closed = false
    private var routes = loadRoutes()
    private var pairingRevision = 0L
    private var relay = prefs.getString("relay_url", null)?.let { runCatching { relayNetwork(it) }.getOrNull() }
    private var mode = if (prefs.getString("mode", null) == "relay" && relay != null) "relay" else "lan"

    fun status(): JSONObject = synchronized(lock) {
        val local = identity.publicIdentity()
        JSONObject().put("v", 1).put("device_id", local.deviceId).put("platform", "android").put("mode", mode)
            .put("online", !closed)
            .put("capabilities", JSONArray(listOf("gateway.hello", "gateway.status", "gateway.ping", "gateway.peers", "gateway.send", "gateway.receive", "gateway.ack")))
            .put("peers", peersLocked()).put("keep_alive", prefs.getBoolean("keep_alive", false))
            .also { result -> prefs.getString("relay_url", null)?.let { result.put("relay_url", it) } }
    }

    private fun peersLocked(): JSONArray = JSONArray(routes.values.map { route ->
        val network = transport(route)
        val direct = network === route.network
        JSONObject().put("device_id", route.peer.deviceId).put("platform", "windows").put("name", "电脑")
            .put("mode", if (direct) "lan" else "relay")
            .put("online", !closed && network.reachable && (direct || route.relayPresence.online))
    })

    private fun transport(route: Route): CompanionGatewayNetwork =
        relay.takeIf { mode == "relay" && !route.directAfterPair } ?: route.network

    private fun revisionLocked(): Long = transportRevision.current(relay?.authentications ?: 0L)

    private fun pairingSnapshot(): JSONObject = JSONObject().put("pairing_revision", pairingRevision)
        .put("transport_revision", revisionLocked())
        .put("pairing_generations", JSONObject().also { generations ->
            routes.forEach { (id, route) -> generations.put(id, route.generation) }
        })

    fun pair(text: String): JSONObject {
        val invitation = CompanionGatewayProtocol.invitation(text)
        if (invitation.peer.deviceId == identity.publicIdentity().deviceId) CompanionGatewayProtocol.invalid()
        val network = CompanionGatewayNetwork(invitation.peer.endpoint, identity, invitation.peer)
        try {
            synchronized(lock) {
                requireOpen()
                if (invitation.peer.deviceId !in routes && routes.size >= MAX_PEERS) {
                    throw RuntimeFailure("COMPANION_PEERS_FULL", "已达到协同设备数量上限")
                }
            }
            network.pair(invitation, crypto.agreementKey)
            synchronized(lock) {
                requireOpen()
                if (invitation.peer.deviceId !in routes && routes.size >= MAX_PEERS) {
                    throw RuntimeFailure("COMPANION_PEERS_FULL", "已达到协同设备数量上限")
                }
                // 扫码只为当前设备启用刚验证过的直连，用户保存的中转偏好和其他设备的线路独立保留。
                val paired = Route(invitation.peer, network).apply { directAfterPair = mode == "relay" }
                val proposed = routes + (invitation.peer.deviceId to paired)
                storeRoutes(proposed)
                routes[invitation.peer.deviceId]?.let(::retireRoute)
                routes = proposed
                pairingRevision++
                return status()
            }
        } catch (error: Exception) {
            network.close()
            throw error
        }
    }

    /** 原生层测试和扫码入口共享同一配对流程，避免页面复制服务令牌。 */
    fun localDeviceId(): String = identity.publicIdentity().deviceId

    fun revoke(deviceId: String): JSONObject = synchronized(lock) {
        requireOpen()
        val route = requirePeer(deviceId)
        val proposed = routes - deviceId
        storeRoutes(proposed)
        routes = proposed
        pairingRevision++
        retireRoute(route)
        status()
    }

    private fun retireRoute(route: Route) {
        pending.entries.removeAll { (_, received) -> received.route == route }
        pairingObservers.remove(route)?.forEach { it() }
        route.network.close()
    }

    /** 把在途命令绑定到当前配对。撤销或重配时终结旧设备的执行。 */
    fun watchPairing(id: String, generation: String, onRevoke: () -> Unit): () -> Unit {
        val route = synchronized(lock) {
            requireOpen()
            requirePeer(id).also {
                if (it.generation != generation) {
                    throw RuntimeFailure("COMPANION_PEER_UNKNOWN", "该设备配对已更换")
                }
                pairingObservers.getOrPut(it) { mutableSetOf() }.add(onRevoke)
            }
        }
        return {
            synchronized(lock) {
                val observers = pairingObservers[route]
                observers?.remove(onRevoke)
                if (observers?.isEmpty() == true) pairingObservers.remove(route)
            }
        }
    }

    fun setMode(newMode: String, relayUrl: String?): JSONObject {
        if (newMode !in setOf("lan", "relay")) CompanionGatewayProtocol.invalid()
        val url = synchronized(lock) {
            requireOpen()
            relayUrl ?: prefs.getString("relay_url", null)
        }
        val prepared = url?.let(::relayNetwork)
        try {
            // 在锁外完成 HTTPS 认证，旧线路在验证期间仍可服务，失败时保留原设置。
            if (newMode == "relay") (prepared ?: CompanionGatewayProtocol.invalid()).verifyRelay()
            synchronized(lock) {
                requireOpen()
                if (!prefs.edit().putString("mode", newMode).putString("relay_url", url).commit()) {
                    throw RuntimeFailure("COMPANION_STORAGE_FAILED", "暂时无法保存协同线路")
                }
                // 已交给插件的帧仍可在切网后确认。撤销或重配由 retireRoute 统一清理。
                if (mode == "relay" || newMode == "relay") {
                    transportRevision.switchRoute(relay?.authentications ?: 0L)
                }
                relay?.close()
                relay = prepared
                mode = newMode
                for (route in routes.values) {
                    route.directAfterPair = false
                    route.relayPresence = CompanionGatewayPresence()
                }
            }
        } catch (failure: Exception) {
            prepared?.close()
            throw failure
        }
        return status()
    }

    fun keepAlive() = prefs.getBoolean("keep_alive", false) && synchronized(lock) { routes.isNotEmpty() }

    fun setKeepAlive(enabled: Boolean): JSONObject = synchronized(lock) {
        requireOpen()
        if (!prefs.edit().putBoolean("keep_alive", enabled).commit()) {
            throw RuntimeFailure("COMPANION_STORAGE_FAILED", "暂时无法保存协同保活设置")
        }
        status()
    }

    fun execute(text: String): JSONObject {
        if (text.toByteArray(Charsets.UTF_8).size > CompanionGatewayProtocol.DATA_BYTES + 2048) CompanionGatewayProtocol.invalid()
        val envelope = CompanionGatewayProtocol.json(text.toByteArray(Charsets.UTF_8))
        val requestId = (envelope.opt("request_id") as? String)?.takeIf(CompanionGatewayProtocol.ID::matches)
            ?: CompanionGatewayProtocol.invalid()
        val reply = JSONObject().put("v", 1).put("request_id", requestId)
        return try {
            if (envelope.opt("v") != 1) throw RuntimeFailure("COMPANION_VERSION_MISMATCH", "协同协议版本不匹配")
            if (envelope.keys().asSequence().any { it !in setOf("v", "request_id", "method", "params") }) CompanionGatewayProtocol.invalid()
            val params = envelope.optJSONObject("params") ?: CompanionGatewayProtocol.invalid()
            val result = when (envelope.opt("method")) {
                "gateway.hello", "gateway.status" -> status()
                "gateway.ping" -> JSONObject().put("pong", true)
                "gateway.peers" -> synchronized(lock) { pairingSnapshot().put("peers", peersLocked()) }
                "gateway.send" -> send(params)
                "gateway.receive" -> receive(lane(params))
                "gateway.ack" -> acknowledge(lane(params), params.optJSONArray("ids") ?: CompanionGatewayProtocol.invalid())
                else -> throw RuntimeFailure("COMPANION_METHOD_DENIED", "此操作无法通过安卓协同回环接口调用")
            }
            reply.put("ok", true).put("result", result)
        } catch (error: RuntimeFailure) {
            reply.put("ok", false).put("error", JSONObject().put("code", error.code).put("message", error.message))
        }
    }

    fun close() = synchronized(lock) {
        closed = true
        pending.clear()
        routes.values.forEach(::retireRoute)
        relay?.close()
    }

    private fun send(params: JSONObject): JSONObject {
        val lane = lane(params)
        val body = params.optJSONObject("body") ?: CompanionGatewayProtocol.invalid()
        if (body.toString().toByteArray(Charsets.UTF_8).size > CompanionGatewayProtocol.frameLimit(lane)) CompanionGatewayProtocol.invalid()
        val (route, transport, revision) = synchronized(lock) {
            requireOpen()
            val route = requirePeer(params.optString("peer_id"))
            // 回执只能发回发起请求的这一轮配对，撤销重配后旧回执不可达。
            if (params.opt("peer_generation") != route.generation) {
                throw RuntimeFailure("COMPANION_PEER_UNKNOWN", "该设备配对已更换")
            }
            // 按选路时的代次标记发送，避免旧线路迟到的成功回执覆盖已经观察到的重连。
            Triple(route, transport(route), revisionLocked())
        }
        val payload = if (transport == route.network) body else crypto.seal(body, lane, identity.publicIdentity().deviceId, route.peer)
        val response = transport.send(lane, payload) { synchronized(lock) { requireCurrentRoute(route, transport) } }
        if (response.opt("accepted") != true) throw RuntimeFailure("COMPANION_INVALID_RESPONSE", "网关未确认接收协同帧")
        return JSONObject().put("accepted", true).put("transport_revision", revision)
    }

    private fun activeNetwork(route: Route, network: CompanionGatewayNetwork): Boolean {
        // 同一中转队列可能仍有扫码直连设备的在途密文，须按原线路完成验签和确认。
        val currentRelay = mode == "relay" && network === relay
        return routes[route.peer.deviceId] === route && (currentRelay || network === transport(route))
    }

    private fun requireCurrentRoute(route: Route, network: CompanionGatewayNetwork) {
        requireOpen()
        CompanionGatewayProtocol.requireRoute(
            paired = routes[route.peer.deviceId] === route,
            active = activeNetwork(route, network),
        )
    }

    private fun receive(lane: String): JSONObject {
        val (candidates, chosen, network) = synchronized(lock) {
            requireOpen()
            if (routes.isEmpty()) return pairingSnapshot().put("frames", JSONArray())
            val peers = routes.values.toList()
            val nextPeer = roundRobinByLane.getValue(lane).getAndIncrement()
            val selected = peers[Math.floorMod(nextPeer, peers.size)]
            Triple(peers, selected, transport(selected))
        }
        val direct = network === chosen.network
        val wire = network.receive(lane).optJSONArray("frames") ?: CompanionGatewayProtocol.invalid()
        if (!direct && lane == "control" && wire.length() == 0) refreshPresence(chosen, network)
        val output = JSONArray()
        val skipped = JSONArray()
        val duplicates = mutableMapOf<Route, MutableList<String>>()
        val received = mutableSetOf<String>()
        if (wire.length() > (if (lane == "control") 32 else 4)) CompanionGatewayProtocol.invalid()
        for (index in 0 until wire.length()) {
            val frame = wire.optJSONObject(index) ?: CompanionGatewayProtocol.invalid()
            val id = (frame.opt("id") as? String)?.takeIf(CompanionGatewayProtocol.FRAME_ID::matches) ?: CompanionGatewayProtocol.invalid()
            if (!received.add(id)) continue
            val body = frame.optJSONObject("body") ?: CompanionGatewayProtocol.invalid()
            val route = if (direct) chosen else candidates.find {
                it.peer.deviceId == body.optString("src_device_id") && id == body.optString("message_id")
            }
            if (route == null) {
                // 已撤销设备的信封不会交给插件。消费队首使后续已授权帧仍可接收。
                skipped.put(id)
                continue
            }
            val payload = if (direct) body else try {
                crypto.open(body, lane, identity.publicIdentity().deviceId, route.peer)
            } catch (error: RuntimeFailure) {
                if (error.code !in setOf("COMPANION_ENCRYPTION_FAILED", "COMPANION_INVALID_REQUEST")) throw error
                skipped.put(id)
                continue
            }
            if (payload.toString().toByteArray(Charsets.UTF_8).size > CompanionGatewayProtocol.frameLimit(lane)) {
                skipped.put(id)
                continue
            }
            synchronized(lock) {
                requireCurrentRoute(route, network)
                val now = System.currentTimeMillis()
                pending.entries.removeAll { it.value.expiresAt <= now }
                val tracked = Pending(route, network, lane, now + CompanionGatewayProtocol.REPLAY_WINDOW_MS)
                if (receipts.contains(tracked.key(id))) {
                    skipped.put(id)
                    if (!direct) duplicates.getOrPut(route) { mutableListOf() }.add(id)
                    return@synchronized
                }
                val previous = pending[id]
                if (previous != null && (previous.lane != lane || previous.route !== route)) {
                    CompanionGatewayProtocol.invalid()
                }
                if (pending.size >= MAX_PENDING && id !in pending) {
                    throw RuntimeFailure("COMPANION_BUSY", "协同接收队列等待确认")
                }
                pending[id] = tracked
                output.put(JSONObject().put("id", id).put("peer_id", route.peer.deviceId)
                    .put("peer_generation", route.generation).put("body", payload))
            }
        }
        if (skipped.length() > 0) network.acknowledge(lane, skipped)
        duplicates.forEach { (route, ids) -> acknowledgeRelayCopy(route, network, lane, ids) }
        return synchronized(lock) { pairingSnapshot().put("frames", output) }
    }

    private fun refreshPresence(route: Route, network: CompanionGatewayNetwork) {
        val presence = synchronized(lock) {
            requireCurrentRoute(route, network)
            route.relayPresence
        }
        if (!presence.shouldCheck()) return
        try {
            presence.updateFromRelay(network.relayStatus(route.peer.deviceId))
        } catch (_: RuntimeFailure) {
            presence.offline()
        }
    }

    private fun acknowledge(lane: String, ids: JSONArray): JSONObject {
        if (ids.length() !in 1..(if (lane == "control") 32 else 4)) CompanionGatewayProtocol.invalid()
        val known = synchronized(lock) {
            requireOpen()
            val items = List(ids.length()) { index ->
                val id = (ids.opt(index) as? String)?.takeIf(CompanionGatewayProtocol.FRAME_ID::matches) ?: CompanionGatewayProtocol.invalid()
                val frame = pending[id]?.takeIf { it.lane == lane } ?: errorUnknown()
                id to frame
            }.toMap()
            // 插件已经确认处理。即使随后网络确认丢失，也只需重发确认。
            items.forEach { (id, frame) ->
                receipts.confirm(frame.route.generation, routes[frame.route.peer.deviceId]?.generation, lane, id, frame.expiresAt)
                pending.remove(id)
            }
            // 旧线路已停用时只落本地回执。原帧重投到任一线路都会命中回执并补发确认。
            items.entries.filter { activeNetwork(it.value.route, it.value.network) }
                .groupBy({ it.value.route to it.value.network }, { it.key })
        }
        known.forEach { (destination, accepted) ->
            val (route, network) = destination
            network.acknowledge(lane, JSONArray(accepted))
            if (network !== route.network) acknowledgeRelayCopy(route, network, lane, accepted)
        }
        return JSONObject().put("accepted", true)
    }

    // 中转确认只释放服务器密文。另向电脑发加密回执，及时释放短期直连副本。
    private fun acknowledgeRelayCopy(route: Route, network: CompanionGatewayNetwork, lane: String, ids: List<String>) {
        try {
            val receipt = synchronized(lock) {
                requireCurrentRoute(route, network)
                receipts.relayAck(route.generation, lane, ids)
            } ?: return
            val envelope = crypto.seal(receipt, lane, identity.publicIdentity().deviceId, route.peer)
            network.send(lane, envelope) { synchronized(lock) { requireCurrentRoute(route, network) } }
        } catch (_: RuntimeFailure) {
            // 已消费的帧重复送达时仅补发确认，设备离线时由电脑队列限时回收。
        }
    }

    private fun lane(params: JSONObject): String = params.optString("lane").takeIf { it in CompanionGatewayProtocol.FRAME_LANES }
        ?: CompanionGatewayProtocol.invalid()

    private fun requirePeer(id: String): Route = routes[id] ?: throw RuntimeFailure("COMPANION_PEER_UNKNOWN", "请先配对该设备")

    private fun requireOpen() {
        if (closed) throw RuntimeFailure("COMPANION_NOT_CONNECTED", "安卓协同网关已关闭")
    }

    private fun errorUnknown(): Nothing = throw RuntimeFailure("COMPANION_FRAME_UNKNOWN", "协同帧已经失效或没有领取")

    private fun relayNetwork(value: String) = CompanionGatewayNetwork(CompanionGatewayProtocol.endpoint(value), identity, null, relayClient())

    private fun loadRoutes(): Map<String, Route> {
        val stored = prefs.getString("peers", null) ?: return emptyMap()
        return runCatching {
            val values = JSONArray(stored)
            if (values.length() > MAX_PEERS) CompanionGatewayProtocol.invalid()
            (0 until values.length()).map { CompanionGatewayProtocol.peer(values.getJSONObject(it)) }.associate { peer ->
                peer.deviceId to Route(peer, CompanionGatewayNetwork(peer.endpoint, identity, peer))
            }
        }.getOrDefault(emptyMap())
    }

    private fun storeRoutes(value: Map<String, Route>) {
        if (!prefs.edit().putString("peers", JSONArray(value.values.map { it.peer.stored() }).toString()).commit()) {
            throw RuntimeFailure("COMPANION_STORAGE_FAILED", "暂时无法保存协同配对")
        }
    }

    companion object {
        private const val MAX_PEERS = 8
        private const val MAX_PENDING = 512
    }
}
