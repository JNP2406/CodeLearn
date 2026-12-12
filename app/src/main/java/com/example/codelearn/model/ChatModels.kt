package com.example.codelearn.model

data class ChatMessage(
    val id: Int,
    val mentoring_id: Int,
    val sender_id: Int,
    val sender_name: String?,
    val message_type: String,
    val message_text: String?,
    val media_url: String?,
    val sent_at: String
)

data class ChatMentoring(
    val id: Int,
    val student_id: Int,
    val mentor_id: Int,
    val course_id: Int,
    val from_session: Int,
    val to_session: Int,
    val include_final_project: Int,
    val start_at: String,
    val deadline_at: String,
    val ended_at: String?,
    val status: String,
    val can_chat: Int
)

data class ChatMentoringPeriod(
    val id: Int,
    val course_id: Int,
    val course_name: String,
    val from_session: Int,
    val to_session: Int,
    val include_final_project: Int,
    val start_at: String,
    val deadline_at: String,
    val ended_at: String?,
    val status: String,
    val can_chat: Int = 0
)

data class ChatHistoryResponse(
    val mentoring: ChatMentoring,
    val can_chat: Boolean,
    val messages: List<ChatMessage>,
    val periods: List<ChatMentoringPeriod>? = null,
    val current_period: ChatMentoringPeriod? = null
)

data class SendChatMessageRequest(
    val message_type: String,
    val message_text: String
)

data class SendChatMessageResponse(
    val message: String,
    val data: ChatMessage
)