package com.example.codelearn.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.codelearn.data.repository.NotificationRepository
import com.example.codelearn.model.NotificationItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

class NotificationViewModel : ViewModel() {

    private val repository = NotificationRepository()

    private val _notifications = MutableLiveData<List<NotificationItem>>()
    val notifications: LiveData<List<NotificationItem>> = _notifications

    private val _unreadCount = MutableLiveData<Int>()
    val unreadCount: LiveData<Int> = _unreadCount

    private val _message = MutableLiveData<String?>()
    val message: LiveData<String?> = _message

    private val _loading = MutableLiveData(false)
    val loading: LiveData<Boolean> = _loading

    private val _loadError = MutableLiveData(false)
    val loadError: LiveData<Boolean> = _loadError

    private var busy = false

    fun loadNotifications(token: String) {
        if (token.isBlank() || busy) return

        busy = true
        _loading.value = true
        _loadError.value = false

        viewModelScope.launch {
            var loaded = false

            try {
                val response = repository.getNotifications(token)
                val body = response.body()

                if (!response.isSuccessful || body == null) {
                    _loadError.value = true
                    _message.value = "Failed to load notifications"
                    return@launch
                }

                val items = body.notifications

                publishNotifications(items)
                loaded = true

                // Only mark notifications included in the loaded list.
                // Newly arriving notifications remain unread.
                var failed = false

                for (item in items.filter { it.is_read == 0 }) {
                    try {
                        val result = repository.markRead(token, item.id)

                        if (result.isSuccessful) {
                            val current = _notifications.value.orEmpty()

                            publishNotifications(
                                current.map {
                                    if (it.id == item.id) {
                                        it.copy(is_read = 1)
                                    } else {
                                        it
                                    }
                                }
                            )
                        } else {
                            failed = true
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        failed = true
                    }
                }

                // Refresh once to reconcile with the database.
                val refreshed = repository.getNotifications(token)
                val refreshedBody = refreshed.body()

                if (refreshed.isSuccessful && refreshedBody != null) {
                    publishNotifications(refreshedBody.notifications)
                } else {
                    failed = true
                }

                if (failed) {
                    _message.value = "Some notifications could not be synchronized"
                }

            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _loadError.value = !loaded

                _message.value = if (loaded) {
                    "Failed to synchronize notifications"
                } else {
                    "Failed to load notifications"
                }
            } finally {
                busy = false
                _loading.value = false
            }
        }
    }

    private fun publishNotifications(items: List<NotificationItem>) {
        _notifications.value = items
        _unreadCount.value = items.count { it.is_read == 0 }
    }

    fun loadUnreadCount(token: String) {
        if (token.isBlank() || busy) return

        busy = true

        viewModelScope.launch {
            try {
                val response = repository.getUnreadCount(token)
                val body = response.body()

                if (response.isSuccessful && body != null) {
                    _unreadCount.value = body.unread_count
                } else {
                    _message.value = "Failed to load unread count"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _message.value = "Failed to load unread count"
            } finally {
                busy = false
            }
        }
    }

    fun markAllRead(token: String) {
        if (token.isBlank() || busy) return

        busy = true

        viewModelScope.launch {
            try {
                val response = repository.markAllRead(token)

                if (!response.isSuccessful) {
                    _message.value = "Failed to mark notifications as read"
                    return@launch
                }

                val refreshed = repository.getNotifications(token)
                val body = refreshed.body()

                if (refreshed.isSuccessful && body != null) {
                    publishNotifications(body.notifications)
                } else {
                    _message.value = "Failed to refresh notifications"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _message.value = "Failed to synchronize notifications"
            } finally {
                busy = false
            }
        }
    }

    fun clearMessage() {
        _message.value = null
    }
}
