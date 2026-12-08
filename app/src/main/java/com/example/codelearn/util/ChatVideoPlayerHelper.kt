package com.example.codelearn.util

import android.app.Dialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.TextView
import android.widget.VideoView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.example.codelearn.data.local.SessionManager
import java.util.Locale

class ChatVideoPlayerHelper(
    private val activity: AppCompatActivity,
    private val currentUserId: Int
) : DefaultLifecycleObserver {

    private var activeDialog: Dialog? = null

    private val handler = Handler(Looper.getMainLooper())

    private val sessionManager = SessionManager(activity)

    private val blue = Color.parseColor("#2F6FED")
    private val dark = Color.parseColor("#0F172A")
    private val gray = Color.parseColor("#94A3B8")
    private val white = Color.WHITE

    init {
        activity.lifecycle.addObserver(this)
    }

    fun show(messageId: Int) {
        dismiss()

        if (
            activity.isFinishing ||
            activity.isDestroyed ||
            messageId <= 0
        ) {
            return
        }

        val dialog = Dialog(
            activity,
            android.R.style.Theme_Material_NoActionBar_Fullscreen
        )

        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(dark)
        }

        val toolbar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL

            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(60)
            )

            setPadding(dp(20), 0, dp(12), 0)
        }

        val title = TextView(activity).apply {
            text = "Video"
            textSize = 18f

            setTextColor(white)
            setTypeface(null, Typeface.BOLD)

            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
            )
        }

        val closeButton = ImageButton(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                dp(48),
                dp(48)
            )

            setBackgroundColor(Color.TRANSPARENT)

            setImageResource(
                android.R.drawable.ic_menu_close_clear_cancel
            )

            setColorFilter(white)

            contentDescription = "Close video"

            setOnClickListener {
                dialog.dismiss()
            }
        }

        toolbar.addView(title)
        toolbar.addView(closeButton)

        val videoFrame = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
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

        val centerPlay = ImageButton(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                dp(64),
                dp(64),
                Gravity.CENTER
            )

            background = roundedBackground(
                Color.parseColor("#99000000"),
                32
            )

            setImageResource(
                android.R.drawable.ic_media_play
            )

            setColorFilter(white)

            contentDescription = "Play video"

            visibility = View.GONE
        }

        val loadingIndicator = ProgressBar(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                dp(40),
                dp(40),
                Gravity.CENTER
            )

            indeterminateTintList =
                ColorStateList.valueOf(blue)
        }

        val errorView = TextView(activity).apply {
            text = "Unable to play video\nTap to retry"

            textSize = 14f
            gravity = Gravity.CENTER

            setTextColor(white)

            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )

            setPadding(dp(20), dp(20), dp(20), dp(20))

            visibility = View.GONE
        }

        videoFrame.addView(player)
        videoFrame.addView(centerPlay)
        videoFrame.addView(loadingIndicator)
        videoFrame.addView(errorView)

        val controls = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL

            setPadding(
                dp(16),
                dp(12),
                dp(16),
                dp(16)
            )
        }

        val seekBar = SeekBar(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(40)
            )

            max = 1
            progress = 0

            progressTintList =
                ColorStateList.valueOf(blue)

            progressBackgroundTintList =
                ColorStateList.valueOf(
                    Color.parseColor("#475569")
                )

            secondaryProgressTintList =
                ColorStateList.valueOf(gray)

            thumbTintList =
                ColorStateList.valueOf(blue)

            isEnabled = false
        }

        val controlRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL

            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48)
            )
        }

        val playButton = ImageButton(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                dp(48),
                dp(48)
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
            textSize = 13f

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
                dp(12),
                dp(8),
                dp(12),
                dp(8)
            )

            background = roundedBackground(
                Color.parseColor("#334155"),
                10
            )

            isEnabled = false
        }

        controlRow.addView(playButton)
        controlRow.addView(timeView)
        controlRow.addView(muteButton)

        controls.addView(seekBar)
        controls.addView(controlRow)

        container.addView(toolbar)
        container.addView(videoFrame)
        container.addView(controls)

        var mediaReady = false
        var duration = 0
        var muted = false
        var seeking = false
        var buffering = false
        var completed = false

        var activeToken: String? = null
        var mediaPlayer: MediaPlayer? = null

        fun isSessionValid(): Boolean {
            return sessionManager.isLoggedIn() &&
                    sessionManager.getUserId() == currentUserId &&
                    !activeToken.isNullOrBlank() &&
                    sessionManager.getToken() == activeToken
        }

        fun updatePlaybackControls() {
            val playing = mediaReady && player.isPlaying

            playButton.setImageResource(
                if (playing) {
                    android.R.drawable.ic_media_pause
                } else {
                    android.R.drawable.ic_media_play
                }
            )

            playButton.contentDescription =
                if (playing) {
                    "Pause video"
                } else {
                    "Play video"
                }

            centerPlay.visibility =
                if (mediaReady && !playing && !buffering) {
                    View.VISIBLE
                } else {
                    View.GONE
                }
        }

        fun togglePlayback() {
            if (!mediaReady) return

            if (!isSessionValid()) {
                dialog.dismiss()
                return
            }

            if (player.isPlaying) {
                player.pause()
            } else {
                if (completed) {
                    player.seekTo(0)
                    completed = false
                }

                player.start()
            }

            updatePlaybackControls()
        }

        val progressUpdater = object : Runnable {
            override fun run() {
                if (
                    activeDialog !== dialog ||
                    !dialog.isShowing
                ) {
                    return
                }

                if (!isSessionValid()) {
                    dialog.dismiss()
                    return
                }

                if (mediaReady) {
                    val position =
                        if (completed) {
                            duration
                        } else {
                            player.currentPosition
                                .coerceIn(0, duration)
                        }

                    if (!seeking) {
                        seekBar.progress = position

                        timeView.text =
                            "${formatTime(position)} / ${formatTime(duration)}"
                    }

                    seekBar.secondaryProgress = (
                            duration *
                                    (player.bufferPercentage / 100f)
                            ).toInt().coerceIn(0, duration)

                    updatePlaybackControls()
                }

                handler.postDelayed(this, 250L)
            }
        }

        fun showError(message: String) {
            mediaReady = false
            buffering = false

            handler.removeCallbacks(progressUpdater)

            loadingIndicator.visibility = View.GONE
            centerPlay.visibility = View.GONE

            seekBar.isEnabled = false
            playButton.isEnabled = false
            muteButton.isEnabled = false

            errorView.text = "$message\nTap to retry"
            errorView.visibility = View.VISIBLE
        }

        fun loadVideo() {
            handler.removeCallbacks(progressUpdater)

            mediaReady = false
            buffering = true
            completed = false
            seeking = false
            duration = 0

            mediaPlayer = null

            player.stopPlayback()

            seekBar.max = 1
            seekBar.progress = 0
            seekBar.secondaryProgress = 0

            timeView.text = "00:00 / 00:00"

            seekBar.isEnabled = false
            playButton.isEnabled = false
            muteButton.isEnabled = false

            loadingIndicator.visibility = View.VISIBLE
            centerPlay.visibility = View.GONE
            errorView.visibility = View.GONE

            activeToken = sessionManager.getToken()

            if (!isSessionValid()) {
                showError(
                    "Session expired. Please log in again."
                )

                return
            }

            try {
                val videoUri = Uri.parse(
                    ChatMediaLoader.getMediaUrl(messageId)
                )

                val headers = mapOf(
                    "Authorization" to "Bearer $activeToken",
                    "android-allow-cross-domain-redirect" to "0"
                )

                player.setVideoURI(
                    videoUri,
                    headers
                )

            } catch (e: Exception) {
                showError("Unable to load video")
            }
        }

        player.setOnPreparedListener { preparedPlayer ->
            if (
                activeDialog === dialog &&
                dialog.isShowing
            ) {
                if (!isSessionValid()) {
                    dialog.dismiss()
                } else {
                    mediaPlayer = preparedPlayer

                    duration =
                        player.duration.coerceAtLeast(0)

                    mediaReady = true
                    buffering = false

                    seekBar.max =
                        duration.coerceAtLeast(1)

                    timeView.text =
                        "00:00 / ${formatTime(duration)}"

                    val volume =
                        if (muted) 0f else 1f

                    preparedPlayer.setVolume(
                        volume,
                        volume
                    )

                    player.seekTo(1)

                    loadingIndicator.visibility = View.GONE

                    seekBar.isEnabled = duration > 0
                    playButton.isEnabled = true
                    muteButton.isEnabled = true

                    updatePlaybackControls()

                    handler.removeCallbacks(progressUpdater)
                    handler.post(progressUpdater)
                }
            }
        }

        player.setOnInfoListener { _, what, _ ->
            if (
                activeDialog === dialog &&
                dialog.isShowing
            ) {
                when (what) {
                    MediaPlayer.MEDIA_INFO_BUFFERING_START -> {
                        buffering = true

                        loadingIndicator.visibility =
                            View.VISIBLE

                        updatePlaybackControls()
                    }

                    MediaPlayer.MEDIA_INFO_BUFFERING_END -> {
                        buffering = false

                        loadingIndicator.visibility =
                            View.GONE

                        updatePlaybackControls()
                    }
                }
            }

            false
        }

        player.setOnCompletionListener {
            if (activeDialog === dialog) {
                completed = true
                buffering = false

                seekBar.progress = duration

                timeView.text =
                    "${formatTime(duration)} / ${formatTime(duration)}"

                updatePlaybackControls()
            }
        }

        player.setOnErrorListener { _, _, _ ->
            if (activeDialog === dialog) {
                mediaPlayer = null

                showError("Unable to play video")

                player.post {
                    if (
                        activeDialog === dialog &&
                        !mediaReady &&
                        !buffering
                    ) {
                        player.stopPlayback()
                    }
                }
            }

            true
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
                if (!isSessionValid()) {
                    dialog.dismiss()
                } else {
                    muted = !muted

                    val volume =
                        if (muted) 0f else 1f

                    mediaPlayer?.setVolume(
                        volume,
                        volume
                    )

                    muteButton.text =
                        if (muted) "Muted" else "Sound on"
                }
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
                    if (
                        mediaReady &&
                        seekBar != null
                    ) {
                        if (!isSessionValid()) {
                            dialog.dismiss()
                        } else {
                            completed = false

                            player.seekTo(
                                seekBar.progress
                            )
                        }
                    }

                    seeking = false
                }
            }
        )

        errorView.setOnClickListener {
            loadVideo()
        }

        dialog.setContentView(container)

        dialog.setOnDismissListener {
            mediaReady = false
            buffering = false

            handler.removeCallbacks(progressUpdater)

            player.stopPlayback()

            mediaPlayer = null
            activeToken = null

            if (activeDialog === dialog) {
                activeDialog = null
            }
        }

        activeDialog = dialog

        dialog.show()

        dialog.window?.setLayout(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        dialog.window?.addFlags(
            android.view.WindowManager.LayoutParams
                .FLAG_KEEP_SCREEN_ON
        )

        loadVideo()
    }

    fun dismiss() {
        handler.removeCallbacksAndMessages(null)

        activeDialog?.dismiss()
        activeDialog = null
    }

    override fun onStop(owner: LifecycleOwner) {
        dismiss()
    }

    override fun onDestroy(owner: LifecycleOwner) {
        dismiss()

        owner.lifecycle.removeObserver(this)
    }

    private fun formatTime(milliseconds: Int): String {
        val seconds =
            milliseconds.coerceAtLeast(0) / 1000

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

    private fun dp(value: Int): Int {
        return (
                value *
                        activity.resources.displayMetrics.density
                ).toInt()
    }
}