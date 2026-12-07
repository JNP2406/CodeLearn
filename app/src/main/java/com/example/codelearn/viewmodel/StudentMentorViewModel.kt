package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.ChatListSocketManager
import com.example.codelearn.data.repository.MentoringRepository
import com.example.codelearn.model.StudentMentoringItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class StudentMentorViewModel : ViewModel() {

    private val repository = MentoringRepository()
    private val socketManager = ChatListSocketManager()

    private var currentToken = ""
    private var isActive = false

    private var refreshJob: Job? = null
    private var refreshRequested = false

    private val _mentorings =
        MutableLiveData<List<StudentMentoringItem>>(emptyList())

    val mentorings: LiveData<List<StudentMentoringItem>> =
        _mentorings

    private val _message = MutableLiveData<String?>()

    val message: LiveData<String?> = _message

    fun startRealtime(token: String) {
        if (token.isBlank()) {
            return
        }

        stopRealtime()

        currentToken = token
        isActive = true

        socketManager.connect(
            token = token,
            onRefreshRequired = {
                if (isActive) {
                    loadMentorings(currentToken)
                }
            }
        )

        loadMentorings(token)
    }

    fun loadMentorings(token: String) {
        if (token.isBlank()) {
            return
        }

        refreshRequested = true

        if (refreshJob?.isActive == true) {
            return
        }

        refreshJob = viewModelScope.launch {
            while (refreshRequested) {
                refreshRequested = false

                try {
                    val response =
                        repository.getStudentMentorings(token)

                    if (response.isSuccessful) {
                        val data =
                            response.body()?.mentorings ?: emptyList()

                        _mentorings.value = data

                        if (isActive && currentToken == token) {
                            socketManager.updateRooms(
                                data.filter {
                                    it.status == "active"
                                }.map {
                                    it.mentoring_id
                                }
                            )
                        }
                    } else {
                        if (response.code() == 401 ||
                            response.code() == 403
                        ) {
                            socketManager.disconnect()
                            _mentorings.value = emptyList()
                        }

                        _message.value =
                            "Failed to load mentorings"
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    _message.value =
                        e.message ?: "Failed to load mentorings"
                }
            }
        }
    }

    fun stopRealtime() {
        isActive = false
        currentToken = ""

        refreshRequested = false

        refreshJob?.cancel()
        refreshJob = null

        socketManager.disconnect()
    }

    fun clearMessage() {
        _message.value = null
    }

    override fun onCleared() {
        stopRealtime()

        super.onCleared()
    }
}