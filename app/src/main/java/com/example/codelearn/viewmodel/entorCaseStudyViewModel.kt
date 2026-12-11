package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.repository.MentorCaseStudyRepository
import com.example.codelearn.model.MentorCaseStudyResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

class MentorCaseStudyViewModel : ViewModel() {

    private val repository = MentorCaseStudyRepository()

    private var busy = false

    private val _data = MutableLiveData<MentorCaseStudyResponse?>()

    val data: LiveData<MentorCaseStudyResponse?> = _data

    private val _message = MutableLiveData<String?>()

    val message: LiveData<String?> = _message

    private val _reviewFinished = MutableLiveData(false)

    val reviewFinished: LiveData<Boolean> = _reviewFinished

    private fun errorMessage(
        raw: String?,
        fallback: String
    ): String {
        return runCatching {
            JSONObject(raw ?: "").optString("message", fallback)
        }.getOrDefault(fallback)
    }

    fun loadCaseStudy(token: String, mentoringId: Int) {
        if (busy) return

        busy = true
        _data.value = null

        viewModelScope.launch {
            try {
                val response = repository.getCaseStudy(token, mentoringId)

                if (response.isSuccessful && response.body() != null) {
                    _data.value = response.body()
                } else {
                    _message.value = errorMessage(
                        response.errorBody()?.string(),
                        "Failed to load case study"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to load case study"
            } finally {
                busy = false
            }
        }
    }

    fun submitReview(token: String, reviewId: Int, status: String) {
        if (busy) return

        val current = _data.value ?: return

        if (!current.can_review ||
            current.review.status != "under_review" ||
            current.review.id != reviewId
        ) return

        if (status != "approved" && status != "not_approved") return

        busy = true
        _data.value = null

        viewModelScope.launch {
            try {
                val response = repository.submitReview(
                    token,
                    reviewId,
                    status
                )

                if (response.isSuccessful) {
                    _message.value = response.body()?.message
                } else {
                    _message.value = errorMessage(
                        response.errorBody()?.string(),
                        "Failed to submit review"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to submit review"
            } finally {
                busy = false
            }

            // Reload eligibility after success or failure.
            _reviewFinished.value = true
        }
    }

    fun clearReviewFinished() {
        _reviewFinished.value = false
    }

    fun clearMessage() {
        _message.value = null
    }
}
