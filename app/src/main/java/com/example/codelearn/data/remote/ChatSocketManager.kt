package com.example.codelearn.data.remote

import android.os.Handler
import android.os.Looper
import com.example.codelearn.model.ChatMessage
import com.google.gson.Gson
import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject
import java.net.URI

class ChatSocketManager {

    private var socket: Socket? = null
    private val gson = Gson()
    private val handler = Handler(Looper.getMainLooper())

    private var connectionVersion = 0
    private var joinVersion = 0
    private var roomJoined = false

    fun connect(
        token: String,
        mentoringId: Int,
        onMessageReceived: (ChatMessage) -> Unit,
        onRoomJoined: () -> Unit,
        onError: (String) -> Unit
    ) {
        disconnect()

        try {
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
                        roomJoined = false

                        joinRoom(
                            client,
                            mentoringId,
                            connectionVersion,
                            onRoomJoined,
                            onError
                        )
                    }
                }
            }

            client.on(Socket.EVENT_DISCONNECT) {
                handler.post {
                    if (socket === client) {
                        connectionVersion++
                        joinVersion++
                        roomJoined = false
                    }
                }
            }

            client.on("new_message") { args ->
                val payload = args.firstOrNull() as? JSONObject

                handler.post {
                    if (socket === client && payload != null) {
                        try {
                            val message = gson.fromJson(
                                payload.toString(),
                                ChatMessage::class.java
                            )

                            if (message.mentoring_id == mentoringId) {
                                onMessageReceived(message)
                            }
                        } catch (e: Exception) {
                            onError("Failed to read incoming message")
                        }
                    }
                }
            }

            client.on(Socket.EVENT_CONNECT_ERROR) { args ->
                handler.post {
                    if (socket === client) {
                        onError(
                            args.firstOrNull()?.toString()
                                ?: "Real-time connection failed"
                        )
                    }
                }
            }

            client.connect()

        } catch (e: Exception) {
            disconnect()
            onError(e.message ?: "Failed to connect to chat")
        }
    }

    private fun joinRoom(
        client: Socket,
        mentoringId: Int,
        currentConnection: Int,
        onRoomJoined: () -> Unit,
        onError: (String) -> Unit
    ) {
        if (
            socket !== client ||
            !client.connected() ||
            connectionVersion != currentConnection ||
            roomJoined
        ) {
            return
        }

        val currentJoin = ++joinVersion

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
                        client.connected() &&
                        connectionVersion == currentConnection &&
                        joinVersion == currentJoin
                    ) {
                        joinVersion++

                        if (response?.optBoolean("success") == true) {
                            roomJoined = true
                            onRoomJoined()
                        } else {
                            val errorMessage =
                                response?.optString("message")
                                    ?: "Failed to join mentoring chat"

                            onError(errorMessage)

                            if (
                                errorMessage != "Mentoring not found" &&
                                errorMessage != "Invalid mentoring ID"
                            ) {
                                handler.postDelayed({
                                    joinRoom(
                                        client,
                                        mentoringId,
                                        currentConnection,
                                        onRoomJoined,
                                        onError
                                    )
                                }, 3000L)
                            }
                        }
                    }
                }
            }
        )

        handler.postDelayed({
            if (
                socket === client &&
                client.connected() &&
                connectionVersion == currentConnection &&
                joinVersion == currentJoin &&
                !roomJoined
            ) {
                joinVersion++

                handler.postDelayed({
                    joinRoom(
                        client,
                        mentoringId,
                        currentConnection,
                        onRoomJoined,
                        onError
                    )
                }, 3000L)
            }
        }, 5000L)
    }

    fun disconnect() {
        connectionVersion++
        joinVersion++

        roomJoined = false

        val client = socket
        socket = null

        handler.removeCallbacksAndMessages(null)

        client?.off()
        client?.disconnect()
    }
}