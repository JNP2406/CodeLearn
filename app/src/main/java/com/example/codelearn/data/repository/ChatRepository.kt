package com.example.codelearn.data.repository

import com.example.codelearn.data.remote.ApiClient
import com.example.codelearn.model.SendChatMessageRequest
import okhttp3.MultipartBody

class ChatRepository {

    private val api = ApiClient.apiService
    private val mediaApi = ApiClient.mediaApiService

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

    suspend fun sendMedia(
        token: String,
        mentoringId: Int,
        media: MultipartBody.Part
    ) = mediaApi.sendChatMedia(
        "Bearer $token",
        mentoringId,
        media
    )
}