package com.example.codelearn.util

import android.content.Intent
import android.view.View
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.repository.NotificationRepository
import com.example.codelearn.ui.NotificationActivity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.WeakHashMap

object NotificationBadgeHelper {

    private val requests = WeakHashMap<TextView, Job>()

    fun setup(
        activity: AppCompatActivity,
        sessionManager: SessionManager,
        containerId: Int,
        badgeId: Int
    ) {
        activity.findViewById<View>(containerId).setOnClickListener {
            activity.startActivity(
                Intent(activity, NotificationActivity::class.java)
            )
        }

        refresh(activity, sessionManager, badgeId)
    }

    fun refresh(
        activity: AppCompatActivity,
        sessionManager: SessionManager,
        badgeId: Int
    ) {
        val badge = activity.findViewById<TextView>(badgeId)

        requests.remove(badge)?.cancel()

        val token = sessionManager.getToken()

        if (token.isNullOrBlank()) {
            badge.visibility = View.GONE
            return
        }

        requests[badge] = activity.lifecycleScope.launch {
            try {
                val response = NotificationRepository().getUnreadCount(token)

                if (sessionManager.getToken() != token) {
                    badge.visibility = View.GONE
                    return@launch
                }

                val count = response.body()?.unread_count

                if (!response.isSuccessful || count == null) {
                    // Preserve the last known badge on request failure.
                    return@launch
                }

                badge.visibility = if (count > 0) {
                    View.VISIBLE
                } else {
                    View.GONE
                }

                badge.text = if (count > 99) {
                    "99+"
                } else {
                    count.toString()
                }

            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Network failure must not be interpreted as zero unread.
            }
        }
    }
}
