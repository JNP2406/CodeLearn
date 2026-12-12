package com.example.codelearn.ui.student

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.util.ActivityConfig
import com.example.codelearn.util.AvatarHelper
import com.example.codelearn.util.ChatUiHelper
import com.example.codelearn.viewmodel.MentoringChatViewModel
import com.example.codelearn.util.ChatAttachmentHelper
import com.example.codelearn.util.ChatMediaPreviewHelper

class StudentChatActivity : AppCompatActivity() {

    private val viewModel: MentoringChatViewModel by viewModels()

    private lateinit var sessionManager: SessionManager
    private lateinit var chatUiHelper: ChatUiHelper
    private lateinit var attachmentHelper: ChatAttachmentHelper
    private lateinit var mediaPreviewHelper: ChatMediaPreviewHelper

    private var mentoringId: Int = -1
    private var courseId: Int = -1
    private var includeFinalProject: Int = 0

    private val token: String
        get() = sessionManager.getToken() ?: ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_student_chat)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        readIntent()
        setupHeader()
        setupClicks()

        mediaPreviewHelper = ChatMediaPreviewHelper(this)

        attachmentHelper = ChatAttachmentHelper(this) { uri, mimeType, mediaType ->
            if (viewModel.isSending.value != true) {
                mediaPreviewHelper.show(
                    uri = uri,
                    mimeType = mimeType,
                    mediaType = mediaType
                ) { selectedUri, selectedMimeType ->
                    viewModel.sendMedia(
                        context = this,
                        uri = selectedUri,
                        mimeType = selectedMimeType
                    )
                }
            }
        }

        chatUiHelper = ChatUiHelper(
            activity = this,
            viewModel = viewModel,
            currentUserId = sessionManager.getUserId(),
            onAttachmentClick = {
                attachmentHelper.showOptions()
            }
        )

        chatUiHelper.setup()

        viewModel.currentPeriod.observe(this) { period ->
            val banner = findViewById<View>(
                R.id.projectBanner
            )

            if (period == null) {
                banner.visibility = View.GONE
                return@observe
            }

            val range = if (
                period.include_final_project == 1
            ) {
                "Session " + period.from_session +
                    " to Final project"
            } else {
                "Sessions " + period.from_session +
                    "-" + period.to_session
            }

            findViewById<TextView>(
                R.id.tvMentoringInfo
            ).text = period.course_name + " - " + range

            banner.visibility = if (
                period.include_final_project == 1
            ) {
                View.VISIBLE
            } else {
                View.GONE
            }
        }
    }

    override fun onStart() {
        super.onStart()

        if (mentoringId > 0) {
            viewModel.startChat(token, mentoringId)
        }
    }

    override fun onStop() {
        viewModel.stopChat()

        super.onStop()
    }

    override fun onDestroy() {
        if (::mediaPreviewHelper.isInitialized) {
            mediaPreviewHelper.dismiss()
        }

        super.onDestroy()
    }

    private fun readIntent() {
        mentoringId = intent.getIntExtra(
            "MENTORING_ID",
            -1
        )

        courseId = intent.getIntExtra(
            "COURSE_ID",
            -1
        )

        includeFinalProject = intent.getIntExtra(
            "INCLUDE_FINAL_PROJECT",
            0
        )
    }

    private fun setupHeader() {
        val name =
            intent.getStringExtra("PARTNER_NAME") ?: "Mentor"

        val image =
            intent.getStringExtra("PROFILE_IMAGE")

        val course =
            intent.getStringExtra("COURSE_NAME") ?: "Course"

        val startSession =
            intent.getIntExtra("START_SESSION", 1)

        val endSession =
            intent.getIntExtra("END_SESSION", startSession)

        findViewById<TextView>(
            R.id.tvPartnerName
        ).text = name

        AvatarHelper.show(
            imageView = findViewById<ImageView>(R.id.ivAvatar),
            initialView = findViewById<TextView>(R.id.tvAvatarInitial),
            imagePath = image,
            name = name
        )

        findViewById<TextView>(
            R.id.tvMentoringInfo
        ).text = if (includeFinalProject == 1) {
            "$course · Session $startSession to Final project"
        } else {
            "$course · Sessions $startSession-$endSession"
        }

        findViewById<View>(
            R.id.projectBanner
        ).visibility = if (includeFinalProject == 1) {
            View.VISIBLE
        } else {
            View.GONE
        }
    }

    private fun setupClicks() {
        findViewById<View>(
            R.id.btnBack
        ).setOnClickListener {
            finish()
        }

        findViewById<View>(
            R.id.projectBanner
        ).setOnClickListener {
            val period = viewModel.currentPeriod.value
                ?: return@setOnClickListener

            if (period.include_final_project == 1) {
                val intent = Intent(
                    this,
                    CaseStudyActivity::class.java
                )

                intent.putExtra(
                    "COURSE_ID",
                    period.course_id
                )

                startActivity(intent)
            }
        }
    }
}