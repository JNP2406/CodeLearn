package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.ChatSocketManager
import com.example.codelearn.data.repository.ChatRepository
import com.example.codelearn.data.repository.MentoringRepository
import com.example.codelearn.model.ChatMessage
import com.example.codelearn.model.ChatMentoringPeriod
import com.example.codelearn.model.MentoringStatusResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.net.URI
import android.content.Context
import android.net.Uri
import com.example.codelearn.util.ChatMediaFileHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

class MentoringChatViewModel : ViewModel() {

    private val repository = MentoringRepository()
    private val chatRepository = ChatRepository()
    private val socketManager = ChatSocketManager()

    private var currentToken = ""
    private var currentMentoringId = -1

    private var connectionVersion = 0
    private var conversationVersion = 0
    private var historyJob: Job? = null
    private var refreshJob: Job? = null

    private val _currentPeriod =
        MutableLiveData<ChatMentoringPeriod?>()

    val currentPeriod: LiveData<ChatMentoringPeriod?> =
        _currentPeriod

    private val messageMap = linkedMapOf<Int, ChatMessage>()

    private var mentoringPeriods =
        emptyList<ChatMentoringPeriod>()

    private val _status = MutableLiveData<MentoringStatusResponse>()
    val status: LiveData<MentoringStatusResponse> = _status

    private val _message = MutableLiveData<String?>()
    val message: LiveData<String?> = _message

    private val _messages = MutableLiveData<List<ChatMessage>>(emptyList())
    val messages: LiveData<List<ChatMessage>> = _messages

    private val _canChat = MutableLiveData<Boolean?>(null)
    val canChat: LiveData<Boolean?> = _canChat

    private val _isLoading = MutableLiveData(false)
    val isLoading: LiveData<Boolean> = _isLoading

    private val _isSending = MutableLiveData(false)
    val isSending: LiveData<Boolean> = _isSending

    private val _sentText = MutableLiveData<String?>()
    val sentText: LiveData<String?> = _sentText

    fun startChat(token: String, mentoringId: Int) {
        if (token.isBlank() || mentoringId <= 0) {
            _message.value = "Invalid mentoring session"
            return
        }

        stopChat()

        if (
            currentMentoringId != mentoringId ||
            currentToken != token
        ) {
            conversationVersion++
            messageMap.clear()
            mentoringPeriods = emptyList()

            _messages.value = emptyList()
            _canChat.value = null
            _isSending.value = false
            _sentText.value = null
        }

        currentToken = token
        currentMentoringId = mentoringId

        _currentPeriod.value = null
        _canChat.value = null

        val version = connectionVersion

        loadMessages()

        socketManager.connect(
            token = token,
            mentoringId = mentoringId,
            onMessageReceived = { incomingMessage ->
                viewModelScope.launch {
                    if (version == connectionVersion) {
                        val knownPeriod =
                            mentoringPeriods.any {
                                it.id == incomingMessage.mentoring_id
                            }

                        if (knownPeriod) {
                            mergeMessages(listOf(incomingMessage))
                        } else {
                            loadMessages()
                        }
                    }
                }
            },
            onRoomJoined = {
                viewModelScope.launch {
                    if (version == connectionVersion) {
                        loadMessages()
                    }
                }
            },
            onError = { error ->
                viewModelScope.launch {
                    if (version == connectionVersion) {
                        _message.value = error
                    }
                }
            }
        )

        refreshJob = viewModelScope.launch {
            while (true) {
                delay(15000L)

                if (version != connectionVersion) {
                    break
                }

                if (historyJob?.isActive != true) {
                    loadMessages(silent = true)
                }
            }
        }
    }

    fun loadMessages(silent: Boolean = false) {
        val token = currentToken
        val mentoringId = currentMentoringId
        val version = conversationVersion

        if (token.isBlank() || mentoringId <= 0) {
            return
        }

        historyJob?.cancel()

        historyJob = viewModelScope.launch {
            _isLoading.value = true

            try {
                val response = chatRepository.getMessages(
                    token,
                    mentoringId
                )

                if (version != conversationVersion) {
                    return@launch
                }

                if (response.isSuccessful) {
                    val body = response.body()

                    if (body != null) {
                        mentoringPeriods =
                            body.periods.orEmpty()

                        val current = body.current_period

                        _currentPeriod.value = current

                        _canChat.value =
                            current != null &&
                            current.can_chat == 1

                        mergeMessages(body.messages)
                    } else {
                        _canChat.value = null

                        if (!silent) {
                            _message.value = "Chat history is unavailable"
                        }
                    }
                } else {
                    if (
                        response.code() == 401 ||
                        response.code() == 403 ||
                        response.code() == 404
                    ) {
                        _canChat.value = null
                        messageMap.clear()
                        mentoringPeriods = emptyList()
                        _currentPeriod.value = null
                        _messages.value = emptyList()
                    }

                    _canChat.value = null

                    if (!silent) {
                        _message.value = "Failed to load chat history"
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _canChat.value = null

                if (!silent) {
                    _message.value =
                        e.message ?: "Failed to load chat history"
                }
            } finally {
                if (version == conversationVersion) {
                    _isLoading.value = false
                }
            }
        }
    }

    fun sendMessage(text: String) {
        val cleanText = text.trim()

        if (cleanText.isBlank()) {
            return
        }

        if (_isSending.value == true) {
            return
        }

        if (_canChat.value != true) {
            _message.value = "Chat is not available"
            return
        }

        if (cleanText.length > 5000) {
            _message.value = "Message cannot exceed 5000 characters"
            return
        }

        val token = currentToken
        val mentoringId = _currentPeriod.value?.id ?: -1
        val version = conversationVersion

        if (token.isBlank() || mentoringId <= 0) {
            return
        }

        val messageType = if (isWebLink(cleanText)) {
            "link"
        } else {
            "text"
        }

        _isSending.value = true

        viewModelScope.launch {
            try {
                val response = chatRepository.sendMessage(
                    token = token,
                    mentoringId = mentoringId,
                    messageType = messageType,
                    messageText = cleanText
                )

                if (version != conversationVersion) {
                    return@launch
                }

                if (response.isSuccessful) {
                    val body = response.body()

                    if (body != null) {
                        mergeMessages(listOf(body.data))
                        _sentText.value = cleanText
                    } else {
                        _message.value = "Message response is unavailable"
                        loadMessages()
                    }
                } else {
                    when (response.code()) {
                        401 -> {
                            _canChat.value = null
                            _message.value = "Session expired. Please log in again."
                        }

                        403 -> {
                            _canChat.value = false
                            _message.value = "This mentoring has ended. Chat is read-only."
                            loadMessages()
                        }

                        404 -> {
                            _canChat.value = null
                            _message.value = "Mentoring not found"
                        }

                        else -> {
                            _message.value = "Failed to send message"
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (version == conversationVersion) {
                    _message.value =
                        e.message ?: "Failed to send message"

                    loadMessages()
                }
            } finally {
                if (version == conversationVersion) {
                    _isSending.value = false
                }
            }
        }
    }

    fun sendMedia(
        context: Context,
        uri: Uri,
        mimeType: String
    ) {
        if (_isSending.value == true) {
            return
        }

        if (_canChat.value != true) {
            _message.value = "Chat is not available"
            return
        }

        val token = currentToken
        val mentoringId = _currentPeriod.value?.id ?: -1
        val version = conversationVersion
        val appContext = context.applicationContext

        if (token.isBlank() || mentoringId <= 0) {
            return
        }

        _isSending.value = true

        viewModelScope.launch {
            var preparedMedia: ChatMediaFileHelper.PreparedMedia? = null
            var uploadStarted = false

            try {
                val media = ChatMediaFileHelper.prepare(
                    context = appContext,
                    uri = uri,
                    mimeType = mimeType
                )

                preparedMedia = media

                if (version != conversationVersion) {
                    return@launch
                }

                if (
                    _canChat.value != true ||
                    _currentPeriod.value?.id != mentoringId
                ) {
                    _message.value =
                        "Mentoring changed. Please select the attachment again."
                    return@launch
                }

                uploadStarted = true

                val response = chatRepository.sendMedia(
                    token = token,
                    mentoringId = mentoringId,
                    media = media.toMultipart()
                )

                if (version != conversationVersion) {
                    return@launch
                }

                if (response.isSuccessful) {
                    val body = response.body()

                    if (body != null) {
                        mergeMessages(listOf(body.data))
                    } else {
                        _message.value = "Media response is unavailable"
                        loadMessages()
                    }
                } else {
                    when (response.code()) {
                        400 -> {
                            _message.value = "Invalid media upload"
                        }

                        401 -> {
                            _canChat.value = null
                            _message.value = "Session expired. Please log in again."
                        }

                        403 -> {
                            _canChat.value = false
                            _message.value = "This mentoring has ended. Chat is read-only."
                            loadMessages()
                        }

                        404 -> {
                            _canChat.value = null
                            _message.value = "Mentoring not found"
                        }

                        413 -> {
                            _message.value = if (media.mediaType == "image") {
                                "Image cannot exceed 10 MB"
                            } else {
                                "Video cannot exceed 50 MB"
                            }
                        }

                        415 -> {
                            _message.value = "Unsupported or invalid media file"
                        }

                        else -> {
                            _message.value = "Failed to send media. Check chat history before retrying."
                            loadMessages()
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (version == conversationVersion) {
                    _message.value = if (uploadStarted) {
                        "Unable to confirm media delivery. Check chat history before retrying."
                    } else {
                        e.message ?: "Failed to prepare media"
                    }

                    if (uploadStarted) {
                        loadMessages()
                    }
                }
            } finally {
                withContext(NonCancellable + Dispatchers.IO) {
                    preparedMedia?.cleanup()
                }

                if (version == conversationVersion) {
                    _isSending.value = false
                }
            }
        }
    }

    private fun mergeMessages(incoming: List<ChatMessage>) {
        val allowedIds = mentoringPeriods
            .map { it.id }
            .toSet() + currentMentoringId

        incoming.forEach { chatMessage ->
            if (
                chatMessage.id > 0 &&
                chatMessage.mentoring_id in allowedIds
            ) {
                messageMap[chatMessage.id] = chatMessage
            }
        }

        publishConversation()
    }

    private fun publishConversation() {
        val timeline = mutableListOf<ChatMessage>()

        timeline.addAll(messageMap.values)

        var systemId = -1

        mentoringPeriods.forEach { period ->
            val range = if (
                period.include_final_project == 1
            ) {
                "Session " + period.from_session +
                    " to Final project"
            } else {
                "Sessions " + period.from_session +
                    "-" + period.to_session
            }

            timeline.add(
                ChatMessage(
                    id = systemId--,
                    mentoring_id = period.id,
                    sender_id = 0,
                    sender_name = "CodeLearn",
                    message_type = "system_start",
                    message_text = "Mentoring started - " +
                        period.course_name + " - " + range,
                    media_url = null,
                    sent_at = period.start_at
                )
            )

            if (
                period.status == "completed" ||
                period.status == "expired"
            ) {
                val endTime = period.ended_at

                if (!endTime.isNullOrBlank()) {
                    timeline.add(
                        ChatMessage(
                            id = systemId--,
                            mentoring_id = period.id,
                            sender_id = 0,
                            sender_name = "CodeLearn",
                            message_type = "system_end",
                            message_text = period.course_name +
                                " mentoring " + period.status,
                            media_url = null,
                            sent_at = endTime
                        )
                    )
                }
            }
        }

        _messages.value = timeline.sortedWith(
            compareBy<ChatMessage> { it.sent_at }
                .thenBy { it.mentoring_id }
                .thenBy {
                    when (it.message_type) {
                        "system_start" -> 0
                        "system_end" -> 2
                        else -> 1
                    }
                }
                .thenBy { it.id }
        )
    }

    private fun isWebLink(text: String): Boolean {
        return try {
            val uri = URI(text)

            val validScheme =
                uri.scheme.equals("http", ignoreCase = true) ||
                        uri.scheme.equals("https", ignoreCase = true)

            validScheme && !uri.host.isNullOrBlank()
        } catch (e: Exception) {
            false
        }
    }

    fun loadStatus(token: String, mentoringId: Int) {
        viewModelScope.launch {
            try {
                val response = repository.getMentoringStatus(
                    token,
                    mentoringId
                )

                if (response.isSuccessful) {
                    response.body()?.let {
                        _status.value = it
                    }
                } else {
                    _message.value = "Failed to load mentoring status"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value =
                    e.message ?: "Failed to load mentoring status"
            }
        }
    }

    fun clearMessage() {
        _message.value = null
    }

    fun clearSentText() {
        _sentText.value = null
    }

    fun stopChat() {
        connectionVersion++

        refreshJob?.cancel()
        refreshJob = null

        _canChat.value = null

        historyJob?.cancel()
        historyJob = null

        socketManager.disconnect()
        _isLoading.value = false
    }

    override fun onCleared() {
        stopChat()
        super.onCleared()
    }
}