package com.example.codelearn.util

import android.content.Context
import android.widget.ImageView
import coil.ImageLoader
import coil.decode.VideoFrameDecoder
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.ApiClient
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

object ChatMediaLoader {

    private var imageLoader: ImageLoader? = null

    @Synchronized
    private fun getLoader(context: Context): ImageLoader {
        return imageLoader ?: ImageLoader.Builder(
            context.applicationContext
        )
            .okHttpClient {
                OkHttpClient.Builder()
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(60, TimeUnit.SECONDS)
                    .callTimeout(120, TimeUnit.SECONDS)
                    .followRedirects(false)
                    .followSslRedirects(false)
                    .build()
            }
            .components {
                add(VideoFrameDecoder.Factory())
            }
            .build()
            .also {
                imageLoader = it
            }
    }

    fun getMediaUrl(messageId: Int): String {
        return ApiClient.resolveUrl(
            "api/messages/media/$messageId"
        )
    }

    fun load(
        imageView: ImageView,
        messageId: Int,
        currentUserId: Int,
        isVideo: Boolean,
        onLoading: () -> Unit,
        onSuccess: () -> Unit,
        onError: () -> Unit
    ) {
        val context = imageView.context
        val sessionManager = SessionManager(context)
        val token = sessionManager.getToken()

        if (
            messageId <= 0 ||
            !sessionManager.isLoggedIn() ||
            sessionManager.getUserId() != currentUserId ||
            token.isNullOrBlank()
        ) {
            imageView.setImageDrawable(null)
            onError()
            return
        }

        imageView.setImageDrawable(null)

        val request = ImageRequest.Builder(context)
            .data(getMediaUrl(messageId))
            .addHeader(
                "Authorization",
                "Bearer $token"
            )
            .memoryCachePolicy(CachePolicy.DISABLED)
            .diskCachePolicy(CachePolicy.DISABLED)
            .networkCachePolicy(CachePolicy.ENABLED)
            .crossfade(true)
            .apply {
                if (isVideo) {
                    decoderFactory(
                        VideoFrameDecoder.Factory()
                    )
                }
            }
            .target(imageView)
            .listener(
                onStart = {
                    onLoading()
                },
                onSuccess = { _, _ ->
                    val sessionValid =
                        sessionManager.isLoggedIn() &&
                                sessionManager.getUserId() == currentUserId &&
                                sessionManager.getToken() == token

                    if (sessionValid) {
                        onSuccess()
                    } else {
                        imageView.setImageDrawable(null)
                        onError()
                    }
                },
                onError = { _, _ ->
                    imageView.setImageDrawable(null)
                    onError()
                }
            )
            .build()

        getLoader(context).enqueue(request)
    }
}