package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.remote.CertificateListResponse
import com.example.codelearn.data.remote.ClaimCertificateResponse
import com.example.codelearn.data.repository.CertificateRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

class CertificateViewModel : ViewModel() {

    private val repository = CertificateRepository()

    private val _claimResult =
        MutableLiveData<Result<ClaimCertificateResponse>?>()

    val claimResult: LiveData<Result<ClaimCertificateResponse>?> =
        _claimResult

    private val _claimLoading = MutableLiveData(false)
    val claimLoading: LiveData<Boolean> = _claimLoading

    private val _certificates =
        MutableLiveData<Result<CertificateListResponse>>()

    val certificates: LiveData<Result<CertificateListResponse>> =
        _certificates

    fun claimCertificate(token: String, courseId: Int) {
        if (token.isBlank() || courseId <= 0) return
        if (_claimLoading.value == true) return

        _claimLoading.value = true
        _claimResult.value = null

        viewModelScope.launch {
            val result = try {
                val response =
                    repository.claimCertificate(token, courseId)

                val body = response.body()

                if (response.isSuccessful && body != null) {
                    Result.success(body)
                } else {
                    Result.failure(
                        Exception(
                            parseError(
                                response.errorBody()?.string(),
                                "Claim certificate failed"
                            )
                        )
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            } finally {
                _claimLoading.value = false
            }

            _claimResult.value = result
        }
    }

    fun clearClaimResult() {
        _claimResult.value = null
    }

    fun loadMyCertificates(token: String) {
        if (token.isBlank()) return

        viewModelScope.launch {
            try {
                val response =
                    repository.getMyCertificates(token)

                val body = response.body()

                if (response.isSuccessful && body != null) {
                    _certificates.value = Result.success(body)
                } else {
                    _certificates.value = Result.failure(
                        Exception(
                            parseError(
                                response.errorBody()?.string(),
                                "Failed to load certificates"
                            )
                        )
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _certificates.value = Result.failure(e)
            }
        }
    }

    private fun parseError(
        body: String?,
        fallback: String
    ): String {
        return try {
            if (body.isNullOrBlank()) {
                fallback
            } else {
                JSONObject(body).optString("message", fallback)
            }
        } catch (_: Exception) {
            fallback
        }
    }
}
