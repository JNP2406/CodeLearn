package com.example.codelearn.ui.student

import android.app.Dialog
import android.graphics.Bitmap
import android.widget.ProgressBar
import androidx.appcompat.app.AlertDialog
import androidx.lifecycle.lifecycleScope
import com.example.codelearn.util.StudentCertificatePdfHelper
import com.google.android.material.button.MaterialButton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.Window
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import coil.load
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.ApiClient
import com.example.codelearn.data.remote.StudentCertificateResponse
import com.example.codelearn.model.ProfileUser
import com.example.codelearn.ui.auth.SignInActivity
import com.example.codelearn.util.ActivityConfig
import com.example.codelearn.util.AvatarHelper
import com.example.codelearn.viewmodel.ProfileViewModel
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

class StudentProfileActivity : AppCompatActivity() {

    private val viewModel: ProfileViewModel by viewModels()

    private lateinit var sessionManager: SessionManager

    private var currentProfile: ProfileUser? = null
    private var pendingUploadType: String? = null

    private val thumbnailJobs = mutableListOf<Job>()

    private var pendingCertificateUrl: String? = null
    private var pendingCertificateOwner = -1
    private var savingCertificate = false

    private val certificateSavePicker =
        registerForActivityResult(
            ActivityResultContracts.CreateDocument(
                "application/pdf"
            )
        ) { uri ->
            val pdfUrl = pendingCertificateUrl
            val owner = pendingCertificateOwner

            pendingCertificateUrl = null
            pendingCertificateOwner = -1

            if (uri == null) {
                savingCertificate = false
                return@registerForActivityResult
            }

            if (
                pdfUrl.isNullOrBlank() ||
                owner != sessionManager.getUserId() ||
                token.isBlank()
            ) {
                lifecycleScope.launch {
                    StudentCertificatePdfHelper
                        .discardDestination(
                            applicationContext,
                            uri
                        )
                }

                Toast.makeText(
                    this,
                    "Session changed. Please try again.",
                    Toast.LENGTH_SHORT
                ).show()

                return@registerForActivityResult
            }

            savingCertificate = true

            val downloadToken = token

            lifecycleScope.launch {
                try {
                    Toast.makeText(
                        this@StudentProfileActivity,
                        "Downloading certificate...",
                        Toast.LENGTH_SHORT
                    ).show()

                    StudentCertificatePdfHelper.saveToUri(
                        context = applicationContext,
                        pdfUrl = pdfUrl,
                        destination = uri,
                        getToken = {
                            sessionManager.getToken()
                                ?.takeIf {
                                    it == downloadToken
                                }
                        }
                    )

                    Toast.makeText(
                        this@StudentProfileActivity,
                        "Certificate downloaded successfully",
                        Toast.LENGTH_LONG
                    ).show()

                } catch (e: CancellationException) {
                    throw e

                } catch (e: Exception) {
                    Toast.makeText(
                        this@StudentProfileActivity,
                        e.message ?: "Download failed",
                        Toast.LENGTH_LONG
                    ).show()

                } finally {
                    savingCertificate = false
                }
            }
        }

    private val imagePicker =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            if (uri != null) {
                uploadImage(uri)
            }
        }

    private val token: String
        get() = sessionManager.getToken() ?: ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_student_profile)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        pendingCertificateUrl =
            savedInstanceState?.getString(
                "pending_certificate_url"
            )

        pendingCertificateOwner =
            savedInstanceState?.getInt(
                "pending_certificate_owner",
                -1
            ) ?: -1

        if (!sessionManager.isLoggedIn() || token.isEmpty()) {
            openSignIn()
            return
        }

        setupObservers()
        setupClicks()
        setupNavigation()

        // Initial data is loaded in onResume().
    }

    override fun onResume() {
        super.onResume()

        if (::sessionManager.isInitialized && token.isNotEmpty()) {
            viewModel.loadProfile(token)
            viewModel.loadCertificates(token)
        }
    }

    private fun setupObservers() {
        viewModel.profile.observe(this) { profile ->
            currentProfile = profile
            renderProfile(profile)
        }

        viewModel.certificates.observe(this) { certificates ->
            renderCertificates(certificates)
            updateCertificateState()
        }

        viewModel.studentCertificateLoading.observe(this) {
            updateCertificateState()
        }

        viewModel.studentCertificateError.observe(this) {
            updateCertificateState()
        }

        viewModel.message.observe(this) { message ->
            if (!message.isNullOrBlank()) {
                Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

                viewModel.clearMessage()
            }
        }
    }

    private fun setupClicks() {
        findViewById<View>(R.id.btnEditProfile).setOnClickListener {
            showEditProfileDialog()
        }

        findViewById<View>(R.id.btnSignOut).setOnClickListener {
            signOut()
        }
    }

    private fun setupNavigation() {
        findViewById<View>(R.id.navCourse).setOnClickListener {
            startActivity(Intent(this, StudentHomeActivity::class.java))

            finish()
        }

        findViewById<View>(R.id.navMentor).setOnClickListener {
            startActivity(Intent(this, StudentMentorActivity::class.java))

            finish()
        }

        findViewById<View>(R.id.navCalendar).setOnClickListener {
            startActivity(Intent(this, StudentCalendarActivity::class.java))

            finish()
        }
    }

    private fun renderProfile(profile: ProfileUser) {
        findViewById<TextView>(R.id.tvName).text = profile.name ?: "Student"

        findViewById<TextView>(R.id.tvCampus).text = profile.campus ?: "No campus"

        AvatarHelper.show(
            imageView = findViewById<ImageView>(R.id.ivProfile),
            initialView = findViewById<TextView>(R.id.tvProfileInitial),
            imagePath = profile.profile_image,
            name = profile.name ?: "Student"
        )

        val coverImage = findViewById<ImageView>(R.id.ivCover)

        if (!profile.cover_image.isNullOrBlank()) {
            coverImage.load(buildUrl(profile.cover_image)) {
                crossfade(true)
            }
        } else {
            coverImage.setImageDrawable(null)

            coverImage.setBackgroundResource(R.drawable.bg_student_cover)
        }
    }

    private fun updateCertificateState() {
        val emptyText =
            findViewById<TextView>(R.id.tvEmptyCertificates)

        val hasCertificates =
            !viewModel.certificates.value.isNullOrEmpty()

        emptyText.visibility = if (hasCertificates) {
            View.GONE
        } else {
            View.VISIBLE
        }

        emptyText.text = when {
            viewModel.studentCertificateLoading.value == true ->
                "Loading certificates..."

            viewModel.studentCertificateError.value == true ->
                "Failed to load certificates. Tap to retry."

            else ->
                "No certificates yet."
        }

        emptyText.setOnClickListener {
            if (
                viewModel.studentCertificateError.value == true &&
                token.isNotBlank()
            ) {
                viewModel.loadCertificates(token)
            }
        }
    }

    private fun renderCertificates(
        certificates: List<StudentCertificateResponse>
    ) {
        val container = findViewById<LinearLayout>(
            R.id.certificateContainer
        )

        val emptyText = findViewById<TextView>(
            R.id.tvEmptyCertificates
        )

        thumbnailJobs.forEach { it.cancel() }
        thumbnailJobs.clear()

        container.removeAllViews()

        if (certificates.isEmpty()) {
            container.visibility = View.GONE
            emptyText.visibility = View.VISIBLE
            return
        }

        emptyText.visibility = View.GONE
        container.visibility = View.VISIBLE

        val requestToken = token

        certificates.forEach { certificate ->
            val card = LayoutInflater.from(this).inflate(
                R.layout.item_student_certificate,
                container,
                false
            )

            val thumbnail = card.findViewById<ImageView>(
                R.id.ivCertificateThumbnail
            )

            val placeholder = card.findViewById<TextView>(
                R.id.tvCertificatePlaceholder
            )

            val progress = card.findViewById<ProgressBar>(
                R.id.progressCertificateThumbnail
            )

            val name = card.findViewById<TextView>(
                R.id.tvCertificateName
            )

            val downloadButton =
                card.findViewById<MaterialButton>(
                    R.id.btnDownloadCertificate
                )

            val certificateName =
                (certificate.course_name ?: "Course") +
                    " Certificate"

            name.text = certificateName

            var previewBitmap: Bitmap? = null

            downloadButton.setOnClickListener {
                downloadCertificate(
                    certificate,
                    certificateName
                )
            }

            card.setOnClickListener {
                if (token != requestToken) {
                    return@setOnClickListener
                }

                val bitmap = previewBitmap

                if (bitmap != null) {
                    showCertificatePreview(
                        certificateName,
                        bitmap
                    )
                } else if (
                    progress.visibility != View.VISIBLE
                ) {
                    renderCertificates(
                        viewModel.certificates.value.orEmpty()
                    )
                }
            }

            container.addView(card)

            val job = lifecycleScope.launch {
                progress.visibility = View.VISIBLE
                placeholder.visibility = View.GONE

                try {
                    val bitmap =
                        StudentCertificatePdfHelper
                            .generateThumbnail(
                                applicationContext,
                                certificate.pdf_url,
                                requestToken
                            )

                    if (
                        token == requestToken &&
                        !isFinishing &&
                        !isDestroyed
                    ) {
                        previewBitmap = bitmap

                        thumbnail.setImageBitmap(bitmap)

                        placeholder.visibility = View.GONE
                    } else {
                        bitmap.recycle()
                    }

                } catch (e: CancellationException) {
                    throw e

                } catch (e: Exception) {
                    placeholder.text =
                        "Preview unavailable. Tap to retry."

                    placeholder.visibility = View.VISIBLE

                } finally {
                    progress.visibility = View.GONE
                }
            }

            thumbnailJobs.add(job)
        }
    }

    private fun showEditProfileDialog() {
        val dialog = Dialog(this)

        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val view = LayoutInflater.from(this).inflate(R.layout.dialog_edit_student_profile, null)

        dialog.setContentView(view)

        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)

        val etName = view.findViewById<EditText>(R.id.etName)

        val etCampus = view.findViewById<EditText>(R.id.etCampus)

        etName.setText(currentProfile?.name ?: sessionManager.getName() ?: "")

        etCampus.setText(currentProfile?.campus ?: sessionManager.getCampus() ?: "")

        view.findViewById<View>(R.id.btnChangePhoto).setOnClickListener {
            pendingUploadType = "profile"

            imagePicker.launch("image/*")
        }

        view.findViewById<View>(R.id.btnChangeCover).setOnClickListener {
            pendingUploadType = "cover"

            imagePicker.launch("image/*")
        }

        view.findViewById<View>(R.id.btnCancel).setOnClickListener {
            dialog.dismiss()
        }

        view.findViewById<View>(R.id.btnSave).setOnClickListener {
            val name = etName.text.toString().trim()

            val campus = etCampus.text.toString().trim()

            if (name.isEmpty()) {
                Toast.makeText(this, "Name is required", Toast.LENGTH_SHORT).show()

                return@setOnClickListener
            }

            viewModel.updateProfile(token, name, campus)

            dialog.dismiss()
        }

        dialog.setOnShowListener {
            dialog.window?.setLayout(
                (resources.displayMetrics.widthPixels * 0.86).toInt(),
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        dialog.show()
    }

    private fun uploadImage(uri: Uri) {
        val bytes = contentResolver.openInputStream(uri)?.use {
            it.readBytes()
        } ?: return

        val mimeType = contentResolver.getType(uri) ?: "image/jpeg"

        val extension = when (mimeType) {
            "image/png" -> "png"

            "image/webp" -> "webp"

            else -> "jpg"
        }

        val requestBody = bytes.toRequestBody(mimeType.toMediaTypeOrNull())

        if (pendingUploadType == "profile") {
            val imageView = findViewById<ImageView>(R.id.ivProfile)

            val initialView = findViewById<TextView>(R.id.tvProfileInitial)

            imageView.visibility = View.VISIBLE

            initialView.visibility = View.GONE

            imageView.load(uri)

            val part = MultipartBody.Part.createFormData(
                "profile_image", "profile-${System.currentTimeMillis()}.$extension", requestBody
            )

            viewModel.uploadProfileImage(token, part)
        }

        if (pendingUploadType == "cover") {
            findViewById<ImageView>(R.id.ivCover).load(uri)

            val part = MultipartBody.Part.createFormData(
                "cover_image", "cover-${System.currentTimeMillis()}.$extension", requestBody
            )

            viewModel.uploadCoverImage(token, part)
        }

        pendingUploadType = null
    }

    private fun showCertificatePreview(
        certificateName: String,
        bitmap: Bitmap
    ) {
        val preview = ImageView(this).apply {
            adjustViewBounds = true

            scaleType = ImageView.ScaleType.FIT_CENTER

            maxHeight = (
                resources.displayMetrics.heightPixels * 0.55
            ).toInt()

            contentDescription = certificateName

            setPadding(dp(12), dp(12), dp(12), dp(12))

            setImageBitmap(bitmap)
        }

        AlertDialog.Builder(this)
            .setTitle(certificateName)
            .setView(preview)
            .setPositiveButton("Close", null)
            .show()
    }

    private fun downloadCertificate(
        certificate: StudentCertificateResponse,
        certificateName: String
    ) {
        if (
            savingCertificate ||
            pendingCertificateUrl != null
        ) {
            Toast.makeText(
                this,
                "A download is already in progress",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        if (token.isBlank()) {
            Toast.makeText(
                this,
                "Please sign in again",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        val pdfUrl = certificate.pdf_url

        if (
            pdfUrl !=
            "/certificates/codelearn-certificate.pdf"
        ) {
            Toast.makeText(
                this,
                "Certificate PDF unavailable",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        val safeName = certificateName
            .replace(
                Regex("[^A-Za-z0-9._ -]"),
                "_"
            )
            .trim()
            .take(100)

        pendingCertificateUrl = pdfUrl

        pendingCertificateOwner =
            sessionManager.getUserId()

        try {
            certificateSavePicker.launch(
                safeName + ".pdf"
            )
        } catch (e: Exception) {
            pendingCertificateUrl = null
            pendingCertificateOwner = -1

            Toast.makeText(
                this,
                "Cannot open file picker",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    override fun onSaveInstanceState(
        outState: Bundle
    ) {
        outState.putString(
            "pending_certificate_url",
            pendingCertificateUrl
        )

        outState.putInt(
            "pending_certificate_owner",
            pendingCertificateOwner
        )

        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        thumbnailJobs.forEach { it.cancel() }
        thumbnailJobs.clear()

        super.onDestroy()
    }

    private fun buildUrl(path: String): String {
        return ApiClient.resolveUrl(path)
    }

    private fun signOut() {
        sessionManager.logout()
        openSignIn()
    }

    private fun openSignIn() {
        val intent = Intent(this, SignInActivity::class.java)

        intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK

        startActivity(intent)

        finish()
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }
}