package com.example.codelearn.util

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.example.codelearn.R
import com.example.codelearn.model.ChatMessage
import com.example.codelearn.viewmodel.MentoringChatViewModel
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.ProgressBar

class ChatUiHelper(
    private val activity: AppCompatActivity,
    private val viewModel: MentoringChatViewModel,
    private val currentUserId: Int,
    private val onAttachmentClick: () -> Unit
) {

    private val container =
        activity.findViewById<LinearLayout>(R.id.messagesContainer)

    private val scrollView =
        activity.findViewById<ScrollView>(R.id.messageScroll)

    private val emptyMessages =
        activity.findViewById<TextView>(R.id.tvEmptyMessages)

    private val originalEmptyMessage =
        emptyMessages.text.toString()

    private val inputArea =
        activity.findViewById<View>(R.id.inputArea)

    private val readOnly =
        activity.findViewById<View>(R.id.tvReadOnly)

    private val messageInput =
        activity.findViewById<EditText>(R.id.etMessage)

    private val sendButton =
        activity.findViewById<View>(R.id.btnSend)

    private val attachmentButton =
        activity.findViewById<View>(R.id.btnAttachment)

    private var canChat: Boolean? = null
    private var isSending = false
    private var renderedMessages = emptyList<ChatMessage>()
    private val photoViewerHelper by lazy {
        ChatPhotoViewerHelper(
            activity = activity,
            currentUserId = currentUserId
        )
    }

    private val videoPlayerHelper by lazy {
        ChatVideoPlayerHelper(
            activity = activity,
            currentUserId = currentUserId
        )
    }

    fun setup() {
        updateInputState()

        viewModel.messages.observe(activity) {
            renderMessages(it)
        }

        viewModel.canChat.observe(activity) {
            canChat = it
            updateInputState()
        }

        viewModel.isSending.observe(activity) {
            isSending = it
            updateInputState()
        }

        viewModel.sentText.observe(activity) { sentText ->
            if (sentText != null) {
                if (
                    messageInput.text.toString().trim() == sentText
                ) {
                    messageInput.text.clear()
                }

                viewModel.clearSentText()
            }
        }

        viewModel.message.observe(activity) { message ->
            if (!message.isNullOrBlank()) {
                Toast.makeText(
                    activity,
                    message,
                    Toast.LENGTH_SHORT
                ).show()

                viewModel.clearMessage()
            }
        }

        sendButton.setOnClickListener {
            val text = messageInput.text.toString().trim()

            if (text.isNotBlank()) {
                viewModel.sendMessage(text)
            }
        }

        attachmentButton.setOnClickListener {
            if (canChat == true && !isSending) {
                onAttachmentClick()
            }
        }
    }

    private fun updateInputState() {
        val available = canChat == true
        val enabled = available && !isSending

        emptyMessages.text = if (canChat == false) {
            "No messages in this conversation."
        } else {
            originalEmptyMessage
        }

        inputArea.visibility =
            if (canChat == false) View.GONE else View.VISIBLE

        readOnly.visibility =
            if (canChat == false) View.VISIBLE else View.GONE

        messageInput.isEnabled = enabled
        attachmentButton.isEnabled = enabled
        sendButton.isEnabled = enabled

        attachmentButton.alpha =
            if (enabled) 1f else 0.5f

        sendButton.alpha =
            if (enabled) 1f else 0.5f

        messageInput.hint = when {
            canChat == null -> "Loading chat..."
            isSending -> "Sending..."
            else -> "Write a message..."
        }
    }

    private fun renderMessages(messages: List<ChatMessage>) {
        if (messages == renderedMessages) {
            return
        }

        val nearBottom =
            !scrollView.canScrollVertically(1) ||
                    container.height -
                    scrollView.height -
                    scrollView.scrollY < dp(100)

        val previousIds = renderedMessages
            .map { it.id }
            .toSet()

        val hasNewOwnMessage = messages.any {
            it.id !in previousIds &&
                    it.sender_id == currentUserId
        }

        val shouldScroll =
            renderedMessages.isEmpty() ||
                    nearBottom ||
                    hasNewOwnMessage

        renderedMessages = messages

        for (index in container.childCount - 1 downTo 0) {
            val child = container.getChildAt(index)

            if (child != emptyMessages) {
                container.removeViewAt(index)
            }
        }

        emptyMessages.visibility =
            if (messages.isEmpty()) View.VISIBLE else View.GONE

        messages.forEach {
            container.addView(createMessageBubble(it))
        }

        if (shouldScroll && messages.isNotEmpty()) {
            scrollView.post {
                scrollView.fullScroll(View.FOCUS_DOWN)
            }
        }
    }

    private fun createSystemMessage(
        message: ChatMessage
    ): View {
        val started =
            message.message_type == "system_start"

        return TextView(activity).apply {
            text = message.message_text.orEmpty()
            textSize = 12f
            gravity = Gravity.CENTER

            setTypeface(null, Typeface.BOLD)

            setTextColor(
                Color.parseColor(
                    if (started) "#2F6FED"
                    else "#64748B"
                )
            )

            background = GradientDrawable().apply {
                setColor(
                    Color.parseColor(
                        if (started) "#E3ECFD"
                        else "#E9EDF2"
                    )
                )

                cornerRadius = dp(12).toFloat()
            }

            setPadding(
                dp(12), dp(8), dp(12), dp(8)
            )

            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                topMargin = dp(12)
                bottomMargin = dp(12)
            }
        }
    }

    private fun createMessageBubble(
        message: ChatMessage
    ): View {
        if (
            message.message_type == "system_start" ||
            message.message_type == "system_end"
        ) {
            return createSystemMessage(message)
        }

        val isOwnMessage =
            message.sender_id == currentUserId

        val row = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL

            gravity = if (isOwnMessage) {
                Gravity.END
            } else {
                Gravity.START
            }

            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
        }

        val bubble = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL

            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )

            background = GradientDrawable().apply {
                setColor(
                    Color.parseColor(
                        if (isOwnMessage) {
                            "#2F6FED"
                        } else {
                            "#FFFFFF"
                        }
                    )
                )

                cornerRadius = dp(16).toFloat()

                if (!isOwnMessage) {
                    setStroke(
                        dp(1),
                        Color.parseColor("#E2E8F0")
                    )
                }
            }

            setPadding(
                dp(14),
                dp(10),
                dp(14),
                dp(8)
            )
        }

        val messageText = TextView(activity).apply {
            text = message.message_text.orEmpty()

            textSize = 14f

            setTextColor(
                Color.parseColor(
                    if (isOwnMessage) {
                        "#FFFFFF"
                    } else {
                        "#0F172A"
                    }
                )
            )

            maxWidth = (
                    activity.resources.displayMetrics.widthPixels * 0.65
                    ).toInt()

            setTextIsSelectable(true)
        }

        if (message.message_type == "link") {
            messageText.setTypeface(
                null,
                Typeface.BOLD
            )

            messageText.paintFlags =
                messageText.paintFlags or
                        android.graphics.Paint.UNDERLINE_TEXT_FLAG

            messageText.setTextIsSelectable(false)

            messageText.setOnClickListener {
                openLink(message.message_text.orEmpty())
            }
        }

        val timeText = TextView(activity).apply {
            text = formatTime(message.sent_at)

            textSize = 10f

            gravity = Gravity.END

            setTextColor(
                Color.parseColor(
                    if (isOwnMessage) {
                        "#DBEAFE"
                    } else {
                        "#94A3B8"
                    }
                )
            )

            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(4)
            }
        }

        when (message.message_type) {
            "image", "video" -> {
                bubble.setPadding(
                    dp(6),
                    dp(6),
                    dp(6),
                    dp(6)
                )

                bubble.addView(createMediaContent(message))
            }

            else -> {
                bubble.addView(messageText)
            }
        }

        bubble.addView(timeText)

        row.addView(bubble)

        return row
    }

    private fun createMediaContent(
        message: ChatMessage
    ): View {
        val isVideo = message.message_type == "video"

        val blue = Color.parseColor("#2F6FED")
        val dark = Color.parseColor("#0F172A")
        val gray = Color.parseColor("#64748B")

        val mediaWidth = minOf(
            dp(260),
            (activity.resources.displayMetrics.widthPixels * 0.65).toInt()
        )

        val mediaHeight = if (isVideo) {
            dp(160)
        } else {
            dp(200)
        }

        val mediaContainer = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL

            layoutParams = LinearLayout.LayoutParams(
                mediaWidth,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val mediaFrame = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                mediaHeight
            )

            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F1F5F9"))
                cornerRadius = dp(12).toFloat()
            }

            clipToOutline = true
        }

        val mediaImage = ImageView(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            scaleType = ImageView.ScaleType.FIT_CENTER

            contentDescription = if (isVideo) {
                "Video thumbnail"
            } else {
                "Photo attachment"
            }
        }

        val loadingIndicator = ProgressBar(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                dp(32),
                dp(32),
                Gravity.CENTER
            )

            indeterminateTintList =
                android.content.res.ColorStateList.valueOf(blue)
        }

        val playButton = ImageView(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                dp(52),
                dp(52),
                Gravity.CENTER
            )

            background = GradientDrawable().apply {
                setColor(Color.parseColor("#99000000"))
                cornerRadius = dp(26).toFloat()
            }

            setImageResource(
                android.R.drawable.ic_media_play
            )

            setColorFilter(Color.WHITE)

            setPadding(
                dp(12),
                dp(12),
                dp(12),
                dp(12)
            )

            contentDescription = "Play video"

            visibility = View.GONE
        }

        val errorContainer = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER

            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            setPadding(
                dp(12),
                dp(12),
                dp(12),
                dp(12)
            )

            visibility = View.GONE
        }

        val errorText = TextView(activity).apply {
            text = if (isVideo) {
                "Unable to load video thumbnail"
            } else {
                "Unable to load photo"
            }

            textSize = 12f
            gravity = Gravity.CENTER

            setTextColor(gray)
        }

        val retryButton = TextView(activity).apply {
            text = "Tap to retry"
            textSize = 13f
            gravity = Gravity.CENTER

            setTypeface(null, Typeface.BOLD)
            setTextColor(blue)

            setPadding(
                dp(12),
                dp(10),
                dp(12),
                dp(10)
            )
        }

        errorContainer.addView(errorText)
        errorContainer.addView(retryButton)

        mediaFrame.addView(mediaImage)
        mediaFrame.addView(loadingIndicator)
        mediaFrame.addView(playButton)
        mediaFrame.addView(errorContainer)

        mediaContainer.addView(mediaFrame)

        if (isVideo) {
            val videoLabel = TextView(activity).apply {
                text = "Video"
                textSize = 12f

                setTypeface(null, Typeface.BOLD)

                setTextColor(
                    if (message.sender_id == currentUserId) {
                        Color.WHITE
                    } else {
                        dark
                    }
                )

                setPadding(
                    dp(6),
                    dp(6),
                    dp(6),
                    0
                )
            }

            mediaContainer.addView(videoLabel)
        }

        var mediaLoaded = false

        fun loadMedia() {
            mediaLoaded = false

            loadingIndicator.visibility = View.VISIBLE
            errorContainer.visibility = View.GONE
            playButton.visibility = View.GONE

            ChatMediaLoader.load(
                imageView = mediaImage,
                messageId = message.id,
                currentUserId = currentUserId,
                isVideo = isVideo,
                onLoading = {
                    loadingIndicator.visibility = View.VISIBLE
                    errorContainer.visibility = View.GONE
                },
                onSuccess = {
                    mediaLoaded = true

                    loadingIndicator.visibility = View.GONE
                    errorContainer.visibility = View.GONE

                    playButton.visibility = if (isVideo) {
                        View.VISIBLE
                    } else {
                        View.GONE
                    }
                },
                onError = {
                    mediaLoaded = false

                    loadingIndicator.visibility = View.GONE
                    playButton.visibility = View.GONE
                    errorContainer.visibility = View.VISIBLE
                }
            )
        }

        retryButton.setOnClickListener {
            loadMedia()
        }

        val openMedia = View.OnClickListener {
            if (mediaLoaded) {
                if (isVideo) {
                    videoPlayerHelper.show(message.id)
                } else {
                    photoViewerHelper.show(message.id)
                }
            }
        }

        mediaImage.setOnClickListener(openMedia)
        playButton.setOnClickListener(openMedia)

        loadMedia()

        return mediaContainer
    }

    private fun openLink(url: String) {
        try {
            val uri = Uri.parse(url)

            if (
                uri.scheme?.lowercase(Locale.ROOT)
                !in listOf("http", "https") ||
                uri.host.isNullOrBlank()
            ) {
                return
            }

            activity.startActivity(
                Intent(Intent.ACTION_VIEW, uri)
            )
        } catch (e: Exception) {
            Toast.makeText(
                activity,
                "Unable to open link",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun formatTime(value: String): String {
        return try {
            Instant.parse(value)
                .atZone(ZoneId.systemDefault())
                .format(
                    DateTimeFormatter.ofPattern(
                        "HH:mm",
                        Locale.getDefault()
                    )
                )
        } catch (e: Exception) {
            ""
        }
    }

    private fun dp(value: Int): Int {
        return (
                value *
                        activity.resources.displayMetrics.density
                ).toInt()
    }
}