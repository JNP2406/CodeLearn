package com.example.codelearn.util

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File
import java.io.IOException

object ChatMediaFileHelper {

    private const val MAX_IMAGE_SIZE = 10L * 1024 * 1024
    private const val MAX_VIDEO_SIZE = 50L * 1024 * 1024

    private val extensions = mapOf(
        "image/jpeg" to ".jpg",
        "image/png" to ".png",
        "image/webp" to ".webp",
        "video/mp4" to ".mp4"
    )

    data class PreparedMedia(
        val file: File,
        val mimeType: String,
        val mediaType: String,
        val size: Long
    ) {
        fun toMultipart(): MultipartBody.Part {
            return MultipartBody.Part.createFormData(
                "media",
                file.name,
                file.asRequestBody(mimeType.toMediaType())
            )
        }

        fun cleanup() {
            file.delete()
        }
    }

    suspend fun prepare(
        context: Context,
        uri: Uri,
        mimeType: String
    ): PreparedMedia = withContext(Dispatchers.IO) {

        val extension = extensions[mimeType]
            ?: throw IOException("Unsupported media format")

        val isImage = mimeType.startsWith("image/")

        val mediaType = if (isImage) {
            "image"
        } else {
            "video"
        }

        val maxSize = if (isImage) {
            MAX_IMAGE_SIZE
        } else {
            MAX_VIDEO_SIZE
        }

        val directory = File(
            context.cacheDir,
            "chat_media"
        )

        if (!directory.exists() && !directory.mkdirs()) {
            throw IOException("Unable to prepare media storage")
        }

        val file = File.createTempFile(
            "chat_",
            extension,
            directory
        )

        try {
            var totalBytes = 0L

            val input = context.contentResolver
                .openInputStream(uri)
                ?: throw IOException("Unable to read media file")

            input.use { source ->
                file.outputStream().use { destination ->
                    val buffer = ByteArray(8192)

                    while (true) {
                        currentCoroutineContext().ensureActive()

                        val bytesRead = source.read(buffer)

                        if (bytesRead == -1) {
                            break
                        }

                        totalBytes += bytesRead

                        if (totalBytes > maxSize) {
                            throw IOException(
                                if (isImage) {
                                    "Image cannot exceed 10 MB"
                                } else {
                                    "Video cannot exceed 50 MB"
                                }
                            )
                        }

                        destination.write(
                            buffer,
                            0,
                            bytesRead
                        )
                    }
                }
            }

            if (totalBytes == 0L) {
                throw IOException("Media file is empty")
            }

            currentCoroutineContext().ensureActive()

            PreparedMedia(
                file = file,
                mimeType = mimeType,
                mediaType = mediaType,
                size = totalBytes
            )

        } catch (e: Exception) {
            file.delete()
            throw e
        }
    }
}