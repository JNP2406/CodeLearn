package com.example.codelearn.util

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import android.widget.VideoView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import coil.load
import java.util.Locale

class ChatMediaPreviewHelper(
    private val activity: AppCompatActivity
) {

    private var activeDialog: AlertDialog? = null

    private val handler = Handler(Looper.getMainLooper())

    private val blue = Color.parseColor("#2F6FED")
    private val dark = Color.parseColor("#0F172A")
    private val gray = Color.parseColor("#64748B")
    private val white = Color.WHITE

    fun show(
        uri: Uri,
        mimeType: String,
        mediaType: String,
        onSend: (Uri, String) -> Unit
    ) {
        dismiss()

        val isImage = mediaType == "image"

        var mediaReady = false

        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL

            setPadding(
                dp(20),
                dp(12),
                dp(20),
                dp(12)
            )
        }

        var videoView: VideoView? = null

        if (isImage) {
            val imageView = ImageView(activity).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(240)
                )

                scaleType = ImageView.ScaleType.FIT_CENTER

                background = roundedBackground(
                    Color.parseColor("#F1F5F9"),
                    12
                )

                clipToOutline = true

                load(uri) {
                    listener(
                        onSuccess = { _, _ ->
                            mediaReady = true

                            activeDialog?.getButton(
                                AlertDialog.BUTTON_POSITIVE
                            )?.isEnabled = true
                        },
                        onError = { _, _ ->
                            mediaReady = false

                            showMessage("Unable to preview this photo")
                        }
                    )
                }
            }

            container.addView(imageView)

        } else {
            val playerContainer = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL

                background = roundedBackground(
                    dark,
                    14
                )

                clipToOutline = true

                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            }

            val videoFrame = FrameLayout(activity).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(200)
                )

                setBackgroundColor(Color.BLACK)
            }

            val player = VideoView(activity).apply {
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                )
            }

            videoView = player

            val centerPlay = ImageButton(activity).apply {
                layoutParams = FrameLayout.LayoutParams(
                    dp(56),
                    dp(56),
                    Gravity.CENTER
                )

                background = roundedBackground(
                    Color.parseColor("#99000000"),
                    28
                )

                setImageResource(
                    android.R.drawable.ic_media_play
                )

                setColorFilter(white)

                contentDescription = "Play video"

                isEnabled = false
            }

            videoFrame.addView(player)
            videoFrame.addView(centerPlay)

            playerContainer.addView(videoFrame)

            val controls = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL

                setPadding(
                    dp(12),
                    dp(4),
                    dp(12),
                    dp(8)
                )
            }

            val seekBar = SeekBar(activity).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(32)
                )

                max = 1
                progress = 0

                progressTintList =
                    ColorStateList.valueOf(blue)

                progressBackgroundTintList =
                    ColorStateList.valueOf(
                        Color.parseColor("#475569")
                    )

                thumbTintList =
                    ColorStateList.valueOf(blue)

                isEnabled = false
            }

            val controlRow = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL

                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(40)
                )
            }

            val playButton = ImageButton(activity).apply {
                layoutParams = LinearLayout.LayoutParams(
                    dp(40),
                    dp(40)
                )

                setBackgroundColor(Color.TRANSPARENT)

                setImageResource(
                    android.R.drawable.ic_media_play
                )

                setColorFilter(white)

                contentDescription = "Play video"

                isEnabled = false
            }

            val timeView = TextView(activity).apply {
                text = "00:00 / 00:00"
                textSize = 12f

                setTextColor(white)

                layoutParams = LinearLayout.LayoutParams(
                    0,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    1f
                )
            }

            val muteButton = TextView(activity).apply {
                text = "Sound on"
                textSize = 12f
                gravity = Gravity.CENTER

                setTextColor(white)

                setPadding(
                    dp(10),
                    dp(6),
                    dp(10),
                    dp(6)
                )

                background = roundedBackground(
                    Color.parseColor("#334155"),
                    8
                )

                isEnabled = false
            }

            controlRow.addView(playButton)
            controlRow.addView(timeView)
            controlRow.addView(muteButton)

            controls.addView(seekBar)
            controls.addView(controlRow)

            playerContainer.addView(controls)

            container.addView(playerContainer)

            var duration = 0
            var muted = false
            var seeking = false

            var mediaPlayer: android.media.MediaPlayer? = null

            fun updatePlaybackControls() {
                val playing = player.isPlaying

                playButton.setImageResource(
                    if (playing) {
                        android.R.drawable.ic_media_pause
                    } else {
                        android.R.drawable.ic_media_play
                    }
                )

                playButton.contentDescription =
                    if (playing) "Pause video" else "Play video"

                centerPlay.visibility =
                    if (playing) View.GONE else View.VISIBLE
            }

            fun togglePlayback() {
                if (!mediaReady) return

                if (player.isPlaying) {
                    player.pause()
                } else {
                    if (
                        duration > 0 &&
                        player.currentPosition >= duration - 100
                    ) {
                        player.seekTo(0)
                    }

                    player.start()
                }

                updatePlaybackControls()
            }

            val progressUpdater = object : Runnable {
                override fun run() {
                    if (
                        activeDialog?.isShowing != true
                    ) {
                        return
                    }

                    if (mediaReady) {
                        val position = player.currentPosition

                        if (!seeking) {
                            seekBar.progress = position

                            timeView.text =
                                "${formatTime(position)} / ${formatTime(duration)}"
                        }

                        updatePlaybackControls()
                    }

                    handler.postDelayed(this, 250L)
                }
            }

            playButton.setOnClickListener {
                togglePlayback()
            }

            centerPlay.setOnClickListener {
                togglePlayback()
            }

            player.setOnClickListener {
                togglePlayback()
            }

            muteButton.setOnClickListener {
                if (mediaReady) {
                    muted = !muted

                    val volume = if (muted) 0f else 1f

                    mediaPlayer?.setVolume(
                        volume,
                        volume
                    )

                    muteButton.text =
                        if (muted) "Muted" else "Sound on"
                }
            }

            seekBar.setOnSeekBarChangeListener(
                object : SeekBar.OnSeekBarChangeListener {

                    override fun onProgressChanged(
                        seekBar: SeekBar?,
                        progress: Int,
                        fromUser: Boolean
                    ) {
                        if (fromUser && mediaReady) {
                            timeView.text =
                                "${formatTime(progress)} / ${formatTime(duration)}"
                        }
                    }

                    override fun onStartTrackingTouch(
                        seekBar: SeekBar?
                    ) {
                        seeking = true
                    }

                    override fun onStopTrackingTouch(
                        seekBar: SeekBar?
                    ) {
                        if (mediaReady && seekBar != null) {
                            player.seekTo(seekBar.progress)
                        }

                        seeking = false
                    }
                }
            )

            player.setOnPreparedListener { preparedPlayer ->
                mediaPlayer = preparedPlayer

                duration = player.duration.coerceAtLeast(0)

                seekBar.max = duration.coerceAtLeast(1)

                timeView.text =
                    "00:00 / ${formatTime(duration)}"

                mediaReady = true

                player.seekTo(1)

                seekBar.isEnabled = true
                playButton.isEnabled = true
                centerPlay.isEnabled = true
                muteButton.isEnabled = true

                activeDialog?.getButton(
                    AlertDialog.BUTTON_POSITIVE
                )?.isEnabled = true

                handler.removeCallbacks(progressUpdater)

                handler.post(progressUpdater)
            }

            player.setOnCompletionListener {
                player.seekTo(0)

                seekBar.progress = 0

                timeView.text =
                    "00:00 / ${formatTime(duration)}"

                updatePlaybackControls()
            }

            player.setOnErrorListener { _, _, _ ->
                mediaReady = false

                handler.removeCallbacks(progressUpdater)

                seekBar.isEnabled = false
                playButton.isEnabled = false
                centerPlay.isEnabled = false
                muteButton.isEnabled = false

                activeDialog?.getButton(
                    AlertDialog.BUTTON_POSITIVE
                )?.isEnabled = false

                showMessage("Unable to preview this video")

                true
            }

            player.setVideoURI(uri)
        }

        val (fileName, fileSize) = getMediaInfo(uri)

        val nameView = TextView(activity).apply {
            text = fileName ?: if (isImage) {
                "Selected photo"
            } else {
                "Selected video"
            }

            textSize = 14f

            setTypeface(null, Typeface.BOLD)

            setTextColor(dark)

            maxLines = 2

            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(14)
            }
        }

        val sizeView = TextView(activity).apply {
            text = fileSize?.let {
                formatSize(it)
            } ?: "Size will be checked before sending"

            textSize = 12f

            setTextColor(gray)

            gravity = Gravity.START

            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(4)
            }
        }

        container.addView(nameView)
        container.addView(sizeView)

        val dialog = AlertDialog.Builder(activity)
            .setTitle(
                if (isImage) {
                    "Preview photo"
                } else {
                    "Preview video"
                }
            )
            .setView(container)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Send", null)
            .create()

        activeDialog = dialog

        dialog.setOnDismissListener {
            if (activeDialog === dialog) {
                handler.removeCallbacksAndMessages(null)

                activeDialog = null
            }

            videoView?.stopPlayback()
        }

        dialog.show()

        dialog.window?.setBackgroundDrawable(
            roundedBackground(white, 20)
        )

        dialog.getButton(
            AlertDialog.BUTTON_POSITIVE
        ).apply {
            setTextColor(white)

            setTypeface(null, Typeface.BOLD)

            backgroundTintList =
                ColorStateList.valueOf(blue)

            isEnabled = mediaReady

            setOnClickListener {
                if (mediaReady) {
                    isEnabled = false

                    dialog.dismiss()

                    onSend(uri, mimeType)
                }
            }
        }

        dialog.getButton(
            AlertDialog.BUTTON_NEGATIVE
        ).apply {
            setTextColor(gray)

            backgroundTintList =
                ColorStateList.valueOf(
                    Color.parseColor("#F1F5F9")
                )
        }
    }

    private fun getMediaInfo(
        uri: Uri
    ): Pair<String?, Long?> {
        return try {
            activity.contentResolver.query(
                uri,
                arrayOf(
                    OpenableColumns.DISPLAY_NAME,
                    OpenableColumns.SIZE
                ),
                null,
                null,
                null
            )?.use { cursor ->

                if (!cursor.moveToFirst()) {
                    return@use Pair(null, null)
                }

                val nameIndex = cursor.getColumnIndex(
                    OpenableColumns.DISPLAY_NAME
                )

                val sizeIndex = cursor.getColumnIndex(
                    OpenableColumns.SIZE
                )

                val name = if (nameIndex >= 0) {
                    cursor.getString(nameIndex)
                } else {
                    null
                }

                val size = if (
                    sizeIndex >= 0 &&
                    !cursor.isNull(sizeIndex)
                ) {
                    cursor.getLong(sizeIndex)
                        .takeIf { it >= 0 }
                } else {
                    null
                }

                Pair(name, size)

            } ?: Pair(null, null)

        } catch (e: Exception) {
            Pair(null, null)
        }
    }

    private fun formatSize(size: Long): String {
        return when {
            size >= 1024 * 1024 -> {
                String.format(
                    Locale.US,
                    "%.2f MB",
                    size / (1024.0 * 1024.0)
                )
            }

            size >= 1024 -> {
                String.format(
                    Locale.US,
                    "%.1f KB",
                    size / 1024.0
                )
            }

            else -> "$size bytes"
        }
    }

    private fun formatTime(milliseconds: Int): String {
        val seconds = milliseconds.coerceAtLeast(0) / 1000

        return String.format(
            Locale.US,
            "%02d:%02d",
            seconds / 60,
            seconds % 60
        )
    }

    private fun roundedBackground(
        color: Int,
        radius: Int
    ): GradientDrawable {
        return GradientDrawable().apply {
            setColor(color)

            cornerRadius = dp(radius).toFloat()
        }
    }

    private fun showMessage(message: String) {
        Toast.makeText(
            activity,
            message,
            Toast.LENGTH_SHORT
        ).show()
    }

    fun dismiss() {
        handler.removeCallbacksAndMessages(null)

        activeDialog?.dismiss()

        activeDialog = null
    }

    private fun dp(value: Int): Int {
        return (
                value *
                        activity.resources.displayMetrics.density
                ).toInt()
    }
}