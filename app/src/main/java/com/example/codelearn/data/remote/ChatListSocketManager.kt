package com.example.codelearn.data.remote

import android.os.Handler
import android.os.Looper
import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject
import java.net.URI

class ChatListSocketManager {

    private var socket: Socket? = null

    private val handler = Handler(Looper.getMainLooper())

    private val desiredRooms = mutableSetOf<Int>()
    private val joinedRooms = mutableSetOf<Int>()
    private val joiningRooms = mutableMapOf<Int, Int>()

    private var requestVersion = 0
    private var connectionVersion = 0

    private var onRefresh: (() -> Unit)? = null

    fun connect(
        token: String,
        onRefreshRequired: () -> Unit
    ) {
        disconnect()

        onRefresh = onRefreshRequired

        val options = IO.Options.builder()
            .setAuth(mapOf("token" to token))
            .setTransports(arrayOf("websocket"))
            .setReconnection(true)
            .setReconnectionDelay(1000L)
            .setReconnectionDelayMax(5000L)
            .setTimeout(10000L)
            .setForceNew(true)
            .build()

        val client = IO.socket(
            URI.create(ApiClient.BASE_URL),
            options
        )

        socket = client

        client.on(Socket.EVENT_CONNECT) {
            handler.post {
                if (socket === client && client.connected()) {
                    connectionVersion++

                    joinedRooms.clear()
                    joiningRooms.clear()

                    synchronizeRooms()

                    onRefresh?.invoke()
                }
            }
        }

        client.on(Socket.EVENT_DISCONNECT) {
            handler.post {
                if (socket === client) {
                    connectionVersion++

                    joinedRooms.clear()
                    joiningRooms.clear()
                }
            }
        }

        client.on("new_message") { args ->
            val payload = args.firstOrNull() as? JSONObject
            val mentoringId = payload?.optInt("mentoring_id", -1) ?: -1

            handler.post {
                if (
                    socket === client &&
                    mentoringId in desiredRooms
                ) {
                    onRefresh?.invoke()
                }
            }
        }

        client.connect()
    }

    fun updateRooms(mentoringIds: Collection<Int>) {
        val newRooms = mentoringIds
            .filter { it > 0 }
            .toSet()

        val removedRooms = desiredRooms - newRooms

        desiredRooms.clear()
        desiredRooms.addAll(newRooms)

        removedRooms.forEach { mentoringId ->
            joinedRooms.remove(mentoringId)
            joiningRooms.remove(mentoringId)

            socket?.takeIf { it.connected() }?.emit(
                "leave_mentoring",
                JSONObject().apply {
                    put("mentoring_id", mentoringId)
                }
            )
        }

        synchronizeRooms()
    }

    private fun synchronizeRooms() {
        val client = socket ?: return

        if (!client.connected()) {
            return
        }

        desiredRooms.toList().forEach { mentoringId ->
            if (
                mentoringId !in joinedRooms &&
                mentoringId !in joiningRooms
            ) {
                joinRoom(client, mentoringId)
            }
        }
    }

    private fun joinRoom(
        client: Socket,
        mentoringId: Int
    ) {
        val version = ++requestVersion
        val currentConnection = connectionVersion

        joiningRooms[mentoringId] = version

        val payload = JSONObject().apply {
            put("mentoring_id", mentoringId)
        }

        client.emit(
            "join_mentoring",
            payload,
            Ack { args ->
                val response = args.firstOrNull() as? JSONObject

                handler.post {
                    if (
                        socket === client &&
                        connectionVersion == currentConnection &&
                        client.connected()
                    ) {
                        if (mentoringId !in desiredRooms) {
                            client.emit("leave_mentoring", payload)
                        } else if (
                            joiningRooms[mentoringId] == version
                        ) {
                            joiningRooms.remove(mentoringId)

                            if (response?.optBoolean("success") == true) {
                                joinedRooms.add(mentoringId)

                                onRefresh?.invoke()
                            } else {
                                retryJoin(client, currentConnection)
                            }
                        }
                    }
                }
            }
        )

        handler.postDelayed({
            if (
                socket === client &&
                connectionVersion == currentConnection &&
                joiningRooms[mentoringId] == version
            ) {
                joiningRooms.remove(mentoringId)

                retryJoin(client, currentConnection)
            }
        }, 5000L)
    }

    private fun retryJoin(
        client: Socket,
        currentConnection: Int
    ) {
        handler.postDelayed({
            if (
                socket === client &&
                connectionVersion == currentConnection &&
                client.connected()
            ) {
                synchronizeRooms()
            }
        }, 3000L)
    }

    fun disconnect() {
        connectionVersion++

        val client = socket

        socket = null

        handler.removeCallbacksAndMessages(null)

        client?.off()
        client?.disconnect()

        desiredRooms.clear()
        joinedRooms.clear()
        joiningRooms.clear()

        onRefresh = null
    }
}