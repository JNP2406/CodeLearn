package com.example.codelearn.data.repository

import com.example.codelearn.data.remote.ApiClient
import com.example.codelearn.model.SendChatMessageRequest

class ChatRepository {

    private val api = ApiClient.apiService

    suspend fun getMessages(
        token: String,
        mentoringId: Int
    ) = api.getChatMessages(
        "Bearer $token",
        mentoringId
    )

    suspend fun sendMessage(
        token: String,
        mentoringId: Int,
        messageType: String,
        messageText: String
    ) = api.sendChatMessage(
        "Bearer $token",
        mentoringId,
        SendChatMessageRequest(
            message_type = messageType,
            message_text = messageText
        )
    )
}