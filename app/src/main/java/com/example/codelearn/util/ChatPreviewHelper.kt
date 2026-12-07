package com.example.codelearn.util

object ChatPreviewHelper {

    fun format(
        message: String?,
        messageType: String?,
        senderId: Int?,
        currentUserId: Int,
        fallback: String = "No messages yet"
    ): String {
        val preview = when (messageType) {
            "image" -> "Photo"
            "video" -> "Video"
            "link" -> message?.takeIf { it.isNotBlank() } ?: "Link"
            else -> message?.takeIf { it.isNotBlank() }
        } ?: return fallback

        val cleanPreview = preview
            .replace(Regex("\\s+"), " ")
            .trim()

        return if (senderId == currentUserId) {
            "You: $cleanPreview"
        } else {
            cleanPreview
        }
    }
}