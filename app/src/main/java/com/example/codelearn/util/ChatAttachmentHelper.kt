package com.example.codelearn.util

import android.net.Uri
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

class ChatAttachmentHelper(
    private val activity: AppCompatActivity,
    private val onMediaSelected: (Uri, String, String) -> Unit
) {

    private val allowedTypes = setOf(
        "image/jpeg",
        "image/png",
        "image/webp",
        "video/mp4"
    )

    private val picker = activity.registerForActivityResult(
        ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        uri?.let { handleMedia(it) }
    }

    fun showOptions() {
        AlertDialog.Builder(activity)
            .setTitle("Attach media")
            .setItems(arrayOf("Photo", "Video")) { _, position ->
                when (position) {
                    0 -> pickPhoto()
                    1 -> pickVideo()
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun pickPhoto() {
        picker.launch(
            PickVisualMediaRequest(
                ActivityResultContracts.PickVisualMedia.ImageOnly
            )
        )
    }

    private fun pickVideo() {
        picker.launch(
            PickVisualMediaRequest(
                ActivityResultContracts.PickVisualMedia.VideoOnly
            )
        )
    }

    private fun handleMedia(uri: Uri) {
        try {
            val resolver = activity.contentResolver

            val mimeType = resolver.getType(uri)

            if (mimeType == null || mimeType !in allowedTypes) {
                showMessage("Unsupported media format")
                return
            }

            val isImage = mimeType.startsWith("image/")

            val maxSize = if (isImage) {
                10L * 1024 * 1024
            } else {
                50L * 1024 * 1024
            }

            val size = getFileSize(uri)

            if (size != null && size <= 0) {
                showMessage("Media file is empty")
                return
            }

            if (size != null && size > maxSize) {
                showMessage(
                    if (isImage) {
                        "Image cannot exceed 10 MB"
                    } else {
                        "Video cannot exceed 50 MB"
                    }
                )
                return
            }

            val mediaType = if (isImage) {
                "image"
            } else {
                "video"
            }

            onMediaSelected(uri, mimeType, mediaType)

        } catch (e: Exception) {
            showMessage("Unable to select media")
        }
    }

    private fun getFileSize(uri: Uri): Long? {
        return activity.contentResolver.query(
            uri,
            arrayOf(OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { cursor ->
            val index = cursor.getColumnIndex(
                OpenableColumns.SIZE
            )

            if (
                index >= 0 &&
                cursor.moveToFirst() &&
                !cursor.isNull(index)
            ) {
                cursor.getLong(index).takeIf { it >= 0 }
            } else {
                null
            }
        }
    }

    private fun showMessage(message: String) {
        Toast.makeText(
            activity,
            message,
            Toast.LENGTH_SHORT
        ).show()
    }
}