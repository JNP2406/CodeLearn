package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.MentorCertificateResponse
import com.example.codelearn.data.remote.StudentCertificateResponse
import com.example.codelearn.data.repository.ProfileRepository
import com.example.codelearn.model.ProfileSpecialization
import com.example.codelearn.model.ProfileUser
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import okhttp3.MultipartBody
import okhttp3.RequestBody
import org.json.JSONObject

class ProfileViewModel : ViewModel() {

    private val repository = ProfileRepository()

    private val _profile = MutableLiveData<ProfileUser>()
    val profile: LiveData<ProfileUser> = _profile

    private val _specializations = MutableLiveData<List<ProfileSpecialization>>(emptyList())
    val specializations: LiveData<List<ProfileSpecialization>> = _specializations

    private val _certificates = MutableLiveData<List<StudentCertificateResponse>>(emptyList())
    val certificates: LiveData<List<StudentCertificateResponse>> = _certificates

    private val _studentCertificateLoading = MutableLiveData(false)
    val studentCertificateLoading: LiveData<Boolean> =
        _studentCertificateLoading

    private val _studentCertificateError = MutableLiveData(false)
    val studentCertificateError: LiveData<Boolean> =
        _studentCertificateError

    private var studentCertificateJob: Job? = null
    private var studentCertificateRequest = 0L
    private var studentCertificateToken: String? = null

    private val _mentorCertificates = MutableLiveData<List<MentorCertificateResponse>>(emptyList())
    val mentorCertificates: LiveData<List<MentorCertificateResponse>> = _mentorCertificates

    private val _certificateLoading = MutableLiveData(false)
    val certificateLoading: LiveData<Boolean> = _certificateLoading

    private val _certificateUploadSuccess = MutableLiveData(false)
    val certificateUploadSuccess: LiveData<Boolean> = _certificateUploadSuccess

    private val _message = MutableLiveData<String?>()
    val message: LiveData<String?> = _message

    private val _loading = MutableLiveData(false)
    val loading: LiveData<Boolean> = _loading

    fun loadProfile(token: String) {
        viewModelScope.launch {
            _loading.value = true

            try {
                val response = repository.getProfile(token)

                if (response.isSuccessful) {
                    val body = response.body()

                    if (body != null) {
                        _profile.value = body.user
                        _specializations.value = body.specializations
                    }
                } else {
                    _message.value = "Failed to load profile"
                }
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to load profile"
            } finally {
                _loading.value = false
            }
        }
    }

    fun loadCertificates(token: String) {
        val request = ++studentCertificateRequest

        studentCertificateJob?.cancel()

        if (studentCertificateToken != token) {
            studentCertificateToken = token
            _certificates.value = emptyList()
        }

        _studentCertificateError.value = false

        if (token.isBlank()) {
            _studentCertificateLoading.value = false
            return
        }

        _studentCertificateLoading.value = true

        studentCertificateJob = viewModelScope.launch {
            try {
                val response = repository.getCertificates(token)
                val body = response.body()

                if (request != studentCertificateRequest) {
                    return@launch
                }

                if (response.isSuccessful && body != null) {
                    _certificates.value = body.certificates
                } else {
                    _studentCertificateError.value = true

                    _message.value = parseErrorMessage(
                        response.errorBody()?.string(),
                        "Failed to load certificates"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (request == studentCertificateRequest) {
                    _studentCertificateError.value = true
                    _message.value =
                        e.message ?: "Failed to load certificates"
                }
            } finally {
                if (request == studentCertificateRequest) {
                    _studentCertificateLoading.value = false
                }
            }
        }
    }

    fun updateProfile(token: String, name: String, campus: String) {
        viewModelScope.launch {
            _loading.value = true

            try {
                val response = repository.updateProfile(token, name, campus)

                if (response.isSuccessful) {
                    _message.value = "Profile updated"

                    loadProfile(token)
                } else {
                    _message.value = "Failed to update profile"
                }
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to update profile"
            } finally {
                _loading.value = false
            }
        }
    }

    fun updateSpecializations(token: String, courseIds: List<Int>) {
        viewModelScope.launch {
            _loading.value = true

            try {
                val response = repository.updateSpecializations(token, courseIds)

                if (response.isSuccessful) {
                    _message.value = "Specializations updated"

                    loadProfile(token)
                } else {
                    _message.value = "Failed to update specializations"
                }
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to update specializations"
            } finally {
                _loading.value = false
            }
        }
    }

    fun uploadProfileImage(token: String, image: MultipartBody.Part) {
        viewModelScope.launch {
            try {
                val response = repository.uploadProfileImage(token, image)

                if (response.isSuccessful) {
                    _message.value = "Profile photo updated"

                    loadProfile(token)
                } else {
                    _message.value = "Failed to upload photo"
                }
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to upload photo"
            }
        }
    }

    fun uploadCoverImage(token: String, image: MultipartBody.Part) {
        viewModelScope.launch {
            try {
                val response = repository.uploadCoverImage(token, image)

                if (response.isSuccessful) {
                    _message.value = "Cover updated"

                    loadProfile(token)
                } else {
                    _message.value = "Failed to upload cover"
                }
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to upload cover"
            }
        }
    }

    fun loadMentorCertificates(token: String) {
        if (_certificateLoading.value == true) return

        viewModelScope.launch {
            _certificateLoading.value = true

            try {
                refreshMentorCertificates(token)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to load certificates"
            } finally {
                _certificateLoading.value = false
            }
        }
    }

    fun uploadMentorCertificate(
        token: String,
        certificateName: RequestBody,
        certificatePdf: MultipartBody.Part
    ) {
        if (_certificateLoading.value == true) return

        viewModelScope.launch {
            _certificateLoading.value = true
            _certificateUploadSuccess.value = false

            try {
                val response = repository.uploadMentorCertificate(
                    token,
                    certificateName,
                    certificatePdf
                )

                if (response.isSuccessful && response.body() != null) {
                    val result = response.body()!!
                    val currentCertificates = _mentorCertificates.value.orEmpty()

                    _mentorCertificates.value = listOf(result.certificate) +
                            currentCertificates.filter {
                                it.id != result.certificate.id
                            }

                    _certificateUploadSuccess.value = true
                    _message.value = result.message

                    refreshMentorCertificates(token)
                } else {
                    _message.value = parseErrorMessage(
                        response.errorBody()?.string(),
                        "Failed to upload certificate"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to upload certificate"
            } finally {
                _certificateLoading.value = false
            }
        }
    }

    fun deleteMentorCertificate(token: String, certificateId: Int) {
        if (_certificateLoading.value == true) return

        viewModelScope.launch {
            _certificateLoading.value = true

            try {
                val response = repository.deleteMentorCertificate(
                    token,
                    certificateId
                )

                if (response.isSuccessful) {
                    _mentorCertificates.value = _mentorCertificates.value.orEmpty()
                        .filter { it.id != certificateId }

                    _message.value = response.body()?.message
                        ?: "Certificate deleted successfully"

                    refreshMentorCertificates(token)
                } else {
                    _message.value = parseErrorMessage(
                        response.errorBody()?.string(),
                        "Failed to delete certificate"
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _message.value = e.message ?: "Failed to delete certificate"
            } finally {
                _certificateLoading.value = false
            }
        }
    }

    private suspend fun refreshMentorCertificates(token: String) {
        try {
            val response = repository.getMentorCertificates(token)

            if (response.isSuccessful && response.body() != null) {
                _mentorCertificates.value = response.body()?.certificates.orEmpty()
            } else {
                _message.value = parseErrorMessage(
                    response.errorBody()?.string(),
                    "Failed to load certificates"
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _message.value = e.message ?: "Failed to refresh certificates"
        }
    }

    private fun parseErrorMessage(
        errorBody: String?,
        fallback: String
    ): String {
        return try {
            if (errorBody.isNullOrBlank()) {
                fallback
            } else {
                JSONObject(errorBody).optString("message", fallback)
            }
        } catch (_: Exception) {
            fallback
        }
    }

    fun clearCertificateUploadSuccess() {
        _certificateUploadSuccess.value = false
    }

    fun clearMessage() {
        _message.value = null
    }
}