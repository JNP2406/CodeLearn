package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.repository.MentoringRepository
import com.example.codelearn.model.MentorListItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONObject

class FindMentorViewModel : ViewModel() {

    private val repository = MentoringRepository()

    private val _mentors = MutableLiveData<List<MentorListItem>>(emptyList())
    val mentors: LiveData<List<MentorListItem>> = _mentors

    private val _message = MutableLiveData<String?>()
    val message: LiveData<String?> = _message

    private val _requestSuccess = MutableLiveData(false)
    val requestSuccess: LiveData<Boolean> = _requestSuccess

    private val _isLoading = MutableLiveData(false)
    val isLoading: LiveData<Boolean> = _isLoading

    private val _isSending = MutableLiveData(false)
    val isSending: LiveData<Boolean> = _isSending

    private var loadJob: Job? = null
    private var loadVersion = 0

    fun loadMentors(token: String) {
        if (_isSending.value == true) return

        loadMentorList(token)
    }

    private fun loadMentorList(token: String) {
        loadJob?.cancel()

        val version = ++loadVersion

        if (token.isBlank()) {
            _mentors.value = emptyList()
            _isLoading.value = false
            _message.value = "Please sign in again"
            return
        }

        _isLoading.value = true

        loadJob = viewModelScope.launch {
            try {
                val response = repository.getAvailableMentors(token)

                if (version != loadVersion) return@launch

                if (response.isSuccessful && response.body() != null) {
                    _mentors.value = response.body()?.mentors ?: emptyList()
                } else {
                    _mentors.value = emptyList()

                    _message.value = parseError(
                        response.errorBody()?.string(),
                        "Failed to load mentors"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (version == loadVersion) {
                    _mentors.value = emptyList()
                    _message.value = e.message ?: "Failed to load mentors"
                }
            } finally {
                if (version == loadVersion) {
                    _isLoading.value = false
                }
            }
        }
    }

    fun sendRequest(
        token: String,
        mentorId: Int,
        courseId: Int,
        fromSession: Int,
        toSession: Int,
        includeFinalProject: Boolean
    ) {
        if (_isSending.value == true || _isLoading.value == true) return

        if (token.isBlank()) {
            _message.value = "Please sign in again"
            return
        }

        if (
            mentorId <= 0 ||
            courseId <= 0 ||
            fromSession <= 0 ||
            toSession < fromSession
        ) {
            _message.value = "Invalid mentoring request"
            return
        }

        val mentor = _mentors.value?.find {
            it.id == mentorId
        }

        if (mentor == null) {
            _message.value = "Mentor is no longer available"
            loadMentors(token)
            return
        }

        if (mentor.can_request != true) {
            _message.value = mentor.request_block_reason
                ?: "Mentoring request is unavailable"
            return
        }

        val course = mentor.specializations.find {
            it.course_id == courseId
        }

        if (course == null) {
            _message.value = "Course is no longer available"
            return
        }

        if (course.can_request != true) {
            _message.value = course.request_block_reason
                ?: "This course is unavailable for mentoring"
            return
        }

        _isSending.value = true

        viewModelScope.launch {
            try {
                val response = repository.createRequest(
                    token,
                    mentorId,
                    courseId,
                    fromSession,
                    toSession,
                    includeFinalProject
                )

                if (response.isSuccessful) {
                    _message.value = response.body()?.message
                        ?: "Mentoring request sent"

                    _requestSuccess.value = true
                } else {
                    _message.value = parseError(
                        response.errorBody()?.string(),
                        "Failed to send request"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value =
                    "Unable to confirm request. Please check your request status before trying again."
            } finally {
                loadMentorList(token)
                _isSending.value = false
            }
        }
    }

    private fun parseError(
        rawError: String?,
        fallback: String
    ): String {
        if (rawError.isNullOrBlank()) return fallback

        return try {
            JSONObject(rawError)
                .optString("message", fallback)
                .ifBlank { fallback }
        } catch (e: Exception) {
            fallback
        }
    }

    fun clearMessage() {
        _message.value = null
    }

    fun clearRequestSuccess() {
        _requestSuccess.value = false
    }
}