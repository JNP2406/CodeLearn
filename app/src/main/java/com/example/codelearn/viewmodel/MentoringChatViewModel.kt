package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.ChatSocketManager
import com.example.codelearn.data.repository.ChatRepository
import com.example.codelearn.data.repository.MentoringRepository
import com.example.codelearn.model.ChatMessage
import com.example.codelearn.model.MentoringStatusResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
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

    private val messageMap = linkedMapOf<Int, ChatMessage>()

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

            _messages.value = emptyList()
            _canChat.value = null
            _isSending.value = false
            _sentText.value = null
        }

        currentToken = token
        currentMentoringId = mentoringId

        _canChat.value = null

        val version = connectionVersion

        loadMessages()

        socketManager.connect(
            token = token,
            mentoringId = mentoringId,
            onMessageReceived = { incomingMessage ->
                viewModelScope.launch {
                    if (version == connectionVersion) {
                        mergeMessages(listOf(incomingMessage))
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
    }

    fun loadMessages() {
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
                        _canChat.value = body.can_chat
                        mergeMessages(body.messages)
                    } else {
                        _message.value = "Chat history is unavailable"
                    }
                } else {
                    if (
                        response.code() == 401 ||
                        response.code() == 403 ||
                        response.code() == 404
                    ) {
                        _canChat.value = null
                        messageMap.clear()
                        _messages.value = emptyList()
                    }

                    _message.value = "Failed to load chat history"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value =
                    e.message ?: "Failed to load chat history"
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
        val mentoringId = currentMentoringId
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
        val mentoringId = currentMentoringId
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

                if (_canChat.value != true) {
                    _message.value = "Chat is not available"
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
        incoming.forEach { chatMessage ->
            if (chatMessage.mentoring_id == currentMentoringId) {
                messageMap[chatMessage.id] = chatMessage
            }
        }

        _messages.value = messageMap.values.sortedWith(
            compareBy<ChatMessage> { it.sent_at }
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