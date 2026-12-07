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

class ChatUiHelper(
    private val activity: AppCompatActivity,
    private val viewModel: MentoringChatViewModel,
    private val currentUserId: Int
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
            Toast.makeText(
                activity,
                "Image and video attachments are not available yet",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun updateInputState() {
        val available = canChat == true

        emptyMessages.text = if (canChat == false) {
            "No messages in this conversation."
        } else {
            originalEmptyMessage
        }

        inputArea.visibility =
            if (canChat == false) View.GONE else View.VISIBLE

        readOnly.visibility =
            if (canChat == false) View.VISIBLE else View.GONE

        messageInput.isEnabled = available
        attachmentButton.isEnabled = available
        sendButton.isEnabled = available && !isSending

        sendButton.alpha =
            if (available && !isSending) 1f else 0.5f

        messageInput.hint =
            if (canChat == null) {
                "Loading chat..."
            } else {
                "Write a message..."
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

    private fun createMessageBubble(
        message: ChatMessage
    ): View {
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

        bubble.addView(messageText)
        bubble.addView(timeText)

        row.addView(bubble)

        return row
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