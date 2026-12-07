package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.ChatListSocketManager
import com.example.codelearn.data.repository.MentoringRepository
import com.example.codelearn.model.MentorDashboardResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MentorDashboardViewModel : ViewModel() {

    private val repository = MentoringRepository()
    private val socketManager = ChatListSocketManager()

    private var currentToken = ""
    private var isActive = false

    private var refreshJob: Job? = null
    private var refreshRequested = false

    private val _dashboard =
        MutableLiveData<MentorDashboardResponse>()

    val dashboard: LiveData<MentorDashboardResponse> =
        _dashboard

    private val _message = MutableLiveData<String?>()

    val message: LiveData<String?> = _message

    private val _loading = MutableLiveData(false)

    val loading: LiveData<Boolean> = _loading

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
                    loadDashboard(currentToken)
                }
            }
        )

        loadDashboard(token)
    }

    fun loadDashboard(token: String) {
        if (token.isBlank()) {
            return
        }

        refreshRequested = true

        if (refreshJob?.isActive == true) {
            return
        }

        refreshJob = viewModelScope.launch {
            _loading.value = true

            try {
                while (refreshRequested) {
                    refreshRequested = false

                    val response =
                        repository.getMentorDashboard(token)

                    if (response.isSuccessful) {
                        response.body()?.let { data ->
                            _dashboard.value = data

                            if (isActive && currentToken == token) {
                                socketManager.updateRooms(
                                    data.active_mentorings.map {
                                        it.mentoring_id
                                    }
                                )
                            }
                        }
                    } else {
                        if (
                            response.code() == 401 ||
                            response.code() == 403
                        ) {
                            socketManager.disconnect()

                            _dashboard.value =
                                MentorDashboardResponse(
                                    active_count = 0,
                                    max_active = 3,
                                    active_mentorings = emptyList(),
                                    pending_requests = emptyList(),
                                    ended_mentorings = emptyList()
                                )
                        }

                        _message.value =
                            "Failed to load mentoring data"
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value =
                    e.message ?: "Failed to load mentoring data"
            } finally {
                _loading.value = false
            }
        }
    }

    fun respondRequest(
        token: String,
        requestId: Int,
        action: String
    ) {
        viewModelScope.launch {
            _loading.value = true

            try {
                val response = repository.respondRequest(
                    token,
                    requestId,
                    action
                )

                if (response.isSuccessful) {
                    _message.value = response.body()?.message

                    loadDashboard(token)
                } else {
                    _message.value =
                        response.errorBody()?.string()
                            ?: "Failed to respond to request"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value =
                    e.message ?: "Failed to respond to request"
            } finally {
                _loading.value = false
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

        _loading.value = false
    }

    fun clearMessage() {
        _message.value = null
    }

    override fun onCleared() {
        stopRealtime()

        super.onCleared()
    }
}