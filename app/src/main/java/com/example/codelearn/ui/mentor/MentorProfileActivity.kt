package com.example.codelearn.ui.mentor

import android.app.Dialog
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.Window
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import coil.load
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.ApiClient
import com.example.codelearn.data.remote.CourseResponse
import com.example.codelearn.data.remote.MentorCertificateResponse
import com.example.codelearn.model.ProfileSpecialization
import com.example.codelearn.model.ProfileUser
import com.example.codelearn.ui.auth.SignInActivity
import com.example.codelearn.util.ActivityConfig
import com.example.codelearn.util.AvatarHelper
import com.example.codelearn.util.PdfThumbnailHelper
import com.example.codelearn.viewmodel.CourseViewModel
import com.example.codelearn.viewmodel.ProfileViewModel
import com.google.android.material.button.MaterialButton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream

class MentorProfileActivity : AppCompatActivity() {

    private val viewModel: ProfileViewModel by viewModels()
    private val courseViewModel: CourseViewModel by viewModels()

    private lateinit var sessionManager: SessionManager

    private var currentProfile: ProfileUser? = null
    private var currentSpecializations: List<ProfileSpecialization> = emptyList()
    private var allCourses: List<CourseResponse> = emptyList()

    private var pendingUploadType: String? = null

    private var certificateDialog: Dialog? = null
    private var selectedPdfUri: Uri? = null
    private var selectedPdfName: String? = null
    private var isPreparingCertificate = false

    private val thumbnailJobs = mutableListOf<Job>()

    private companion object {
        private const val MAX_PDF_SIZE = 10 * 1024 * 1024
    }

    private val token: String
        get() = sessionManager.getToken() ?: ""

    private val imagePicker =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            if (uri != null) {
                uploadImage(uri)
            }
        }

    private val pdfPicker =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            if (uri != null && certificateDialog?.isShowing == true) {
                handleSelectedPdf(uri)
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_mentor_profile)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        if (!sessionManager.isLoggedIn() || token.isEmpty()) {
            openSignIn()
            return
        }

        setupObservers()
        setupClicks()
        setupNavigation()

        viewModel.loadProfile(token)
        courseViewModel.loadCourses()
    }

    override fun onResume() {
        super.onResume()

        if (::sessionManager.isInitialized && token.isNotEmpty()) {
            viewModel.loadProfile(token)
            courseViewModel.loadCourses()
            viewModel.loadMentorCertificates(token)
        }
    }

    private fun setupObservers() {
        viewModel.profile.observe(this) {
            currentProfile = it
            renderProfile(it)
        }

        viewModel.specializations.observe(this) {
            currentSpecializations = it
            renderSpecializations(it)
        }

        courseViewModel.courses.observe(this) { courses ->
            allCourses = courses ?: emptyList()
        }

        viewModel.mentorCertificates.observe(this) { certificates ->
            renderCertificates(certificates)
        }

        viewModel.certificateLoading.observe(this) {
            updateCertificateDialogState()
        }

        viewModel.certificateUploadSuccess.observe(this) { success ->
            if (success) {
                certificateDialog?.dismiss()
                viewModel.clearCertificateUploadSuccess()
            }
        }

        viewModel.message.observe(this) {
            if (!it.isNullOrBlank()) {
                Toast.makeText(this, it, Toast.LENGTH_SHORT).show()
                viewModel.clearMessage()
            }
        }
    }

    private fun setupClicks() {
        findViewById<View>(R.id.btnEditProfile).setOnClickListener {
            showEditDialog()
        }

        findViewById<View>(R.id.btnAddCertificate).setOnClickListener {
            if (viewModel.certificateLoading.value != true) {
                showAddCertificateDialog()
            } else {
                Toast.makeText(
                    this,
                    "Please wait",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }

        findViewById<View>(R.id.btnSignOut).setOnClickListener {
            sessionManager.logout()
            openSignIn()
        }
    }

    private fun setupNavigation() {
        findViewById<View>(R.id.navChats).setOnClickListener {
            startActivity(Intent(this, MentorChatsActivity::class.java))
            finish()
        }

        findViewById<View>(R.id.navCalendar).setOnClickListener {
            startActivity(Intent(this, MentorCalendarActivity::class.java))
            finish()
        }
    }

    private fun renderProfile(profile: ProfileUser) {
        findViewById<TextView>(R.id.tvName).text = profile.name ?: "Mentor"
        findViewById<TextView>(R.id.tvCampus).text = profile.campus ?: "No campus"

        AvatarHelper.show(
            imageView = findViewById<ImageView>(R.id.ivProfile),
            initialView = findViewById<TextView>(R.id.tvProfileInitial),
            imagePath = profile.profile_image,
            name = profile.name ?: "Mentor"
        )

        val coverImage = findViewById<ImageView>(R.id.ivCover)

        if (!profile.cover_image.isNullOrBlank()) {
            coverImage.load(buildUrl(profile.cover_image)) {
                crossfade(true)
            }
        } else {
            coverImage.setImageDrawable(null)
            coverImage.setBackgroundColor(Color.parseColor("#5A43E8"))
        }
    }

    private fun renderSpecializations(specializations: List<ProfileSpecialization>) {
        val container = findViewById<LinearLayout>(R.id.specializationContainer)
        container.removeAllViews()

        if (specializations.isEmpty()) {
            val empty = TextView(this)
            empty.text = "No specialization"
            empty.setTextColor(Color.GRAY)
            container.addView(empty)
            return
        }

        specializations.forEach {
            val tag = TextView(this)
            tag.text = it.course_name
            tag.setTextColor(Color.parseColor("#2F6FED"))
            tag.setBackgroundResource(R.drawable.bg_role_badge)
            tag.setPadding(dp(10), dp(5), dp(10), dp(5))

            val params = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )

            params.marginEnd = dp(8)
            tag.layoutParams = params

            container.addView(tag)
        }
    }

    private fun renderCertificates(certificates: List<MentorCertificateResponse>) {
        val container = findViewById<LinearLayout>(R.id.mentorCertificateContainer)
        val emptyText = findViewById<TextView>(R.id.tvCertificateInfo)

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

        certificates.forEach { certificate ->
            val card = LayoutInflater.from(this).inflate(
                R.layout.item_mentor_certificate,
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

            val certificateName = card.findViewById<TextView>(
                R.id.tvCertificateName
            )

            val deleteButton = card.findViewById<MaterialButton>(
                R.id.btnDeleteCertificate
            )

            certificateName.text = certificate.certificate_name

            card.setOnClickListener {
                openMentorCertificate(certificate)
            }

            deleteButton.setOnClickListener {
                if (viewModel.certificateLoading.value != true) {
                    showDeleteCertificateDialog(certificate)
                }
            }

            container.addView(card)

            val job = lifecycleScope.launch {
                progress.visibility = View.VISIBLE
                placeholder.visibility = View.GONE

                try {
                    val bitmap = PdfThumbnailHelper.generateThumbnail(
                        applicationContext,
                        certificate.pdf_url
                    )

                    if (bitmap != null) {
                        thumbnail.setImageBitmap(bitmap)
                        placeholder.visibility = View.GONE
                    } else {
                        placeholder.visibility = View.VISIBLE
                    }
                } finally {
                    progress.visibility = View.GONE
                }
            }

            thumbnailJobs.add(job)
        }
    }

    private fun showAddCertificateDialog() {
        if (certificateDialog?.isShowing == true) return

        selectedPdfUri = null
        selectedPdfName = null

        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val view = LayoutInflater.from(this).inflate(
            R.layout.dialog_add_mentor_certificate,
            null
        )

        dialog.setContentView(view)

        dialog.window?.setBackgroundDrawableResource(
            android.R.color.transparent
        )

        certificateDialog = dialog

        val etCertificateName = view.findViewById<EditText>(
            R.id.etCertificateName
        )

        val btnUploadPdf = view.findViewById<MaterialButton>(
            R.id.btnUploadPdf
        )

        val btnCancel = view.findViewById<MaterialButton>(
            R.id.btnCancelCertificate
        )

        val btnSave = view.findViewById<MaterialButton>(
            R.id.btnSaveCertificate
        )

        etCertificateName.addTextChangedListener(object : TextWatcher {

            override fun beforeTextChanged(
                s: CharSequence?,
                start: Int,
                count: Int,
                after: Int
            ) {}

            override fun onTextChanged(
                s: CharSequence?,
                start: Int,
                before: Int,
                count: Int
            ) {
                updateCertificateDialogState()
            }

            override fun afterTextChanged(s: Editable?) {}
        })

        btnUploadPdf.setOnClickListener {
            pdfPicker.launch("application/pdf")
        }

        btnCancel.setOnClickListener {
            if (
                viewModel.certificateLoading.value != true &&
                !isPreparingCertificate
            ) {
                dialog.dismiss()
            }
        }

        btnSave.setOnClickListener {
            val name = etCertificateName.text.toString().trim()
            val uri = selectedPdfUri

            if (name.isBlank()) {
                etCertificateName.error = "Certificate name is required"
                return@setOnClickListener
            }

            if (uri == null) {
                Toast.makeText(
                    this,
                    "Please select a PDF",
                    Toast.LENGTH_SHORT
                ).show()

                return@setOnClickListener
            }

            uploadMentorCertificate(name, uri)
        }

        dialog.setOnDismissListener {
            certificateDialog = null
            selectedPdfUri = null
            selectedPdfName = null
        }

        dialog.setOnShowListener {
            dialog.window?.setLayout(
                (resources.displayMetrics.widthPixels * 0.88).toInt(),
                LinearLayout.LayoutParams.WRAP_CONTENT
            )

            updateCertificateDialogState()
        }

        dialog.show()
    }

    private fun handleSelectedPdf(uri: Uri) {
        try {
            val mimeType = contentResolver.getType(uri)
            val fileName = getPdfFileName(uri)

            if (
                mimeType != null &&
                mimeType != "application/pdf" &&
                mimeType != "application/octet-stream"
            ) {
                Toast.makeText(
                    this,
                    "Only PDF files are allowed",
                    Toast.LENGTH_SHORT
                ).show()

                return
            }

            val fileSize = getPdfFileSize(uri)

            if (fileSize != null && fileSize > MAX_PDF_SIZE) {
                Toast.makeText(
                    this,
                    "PDF file must not exceed 10 MB",
                    Toast.LENGTH_SHORT
                ).show()

                return
            }

            selectedPdfUri = uri
            selectedPdfName = fileName

            certificateDialog?.findViewById<TextView>(
                R.id.tvSelectedPdf
            )?.apply {
                text = fileName
                visibility = View.VISIBLE
            }

            certificateDialog?.findViewById<MaterialButton>(
                R.id.btnUploadPdf
            )?.text = "Change PDF"

            updateCertificateDialogState()

        } catch (e: Exception) {
            Toast.makeText(
                this,
                "Cannot read selected PDF",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun getPdfFileName(uri: Uri): String {
        contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(
                    OpenableColumns.DISPLAY_NAME
                )

                if (index >= 0) {
                    val name = cursor.getString(index)

                    if (!name.isNullOrBlank()) {
                        return name
                    }
                }
            }
        }

        return "certificate.pdf"
    }

    private fun getPdfFileSize(uri: Uri): Long? {
        contentResolver.query(
            uri,
            arrayOf(OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(
                    OpenableColumns.SIZE
                )

                if (index >= 0 && !cursor.isNull(index)) {
                    return cursor.getLong(index)
                }
            }
        }

        return null
    }

    private fun updateCertificateDialogState() {
        val dialog = certificateDialog ?: return

        val loading =
            viewModel.certificateLoading.value == true ||
                    isPreparingCertificate

        val etName = dialog.findViewById<EditText>(
            R.id.etCertificateName
        )

        val btnUpload = dialog.findViewById<MaterialButton>(
            R.id.btnUploadPdf
        )

        val btnCancel = dialog.findViewById<MaterialButton>(
            R.id.btnCancelCertificate
        )

        val btnSave = dialog.findViewById<MaterialButton>(
            R.id.btnSaveCertificate
        )

        val progress = dialog.findViewById<ProgressBar>(
            R.id.progressCertificateUpload
        )

        val canSave =
            !loading &&
                    selectedPdfUri != null &&
                    etName.text.toString().trim().isNotEmpty()

        btnSave.isEnabled = canSave

        btnSave.backgroundTintList = ColorStateList.valueOf(
            Color.parseColor(
                if (canSave) "#2F6FED" else "#A6BFF4"
            )
        )

        btnSave.text = if (loading) "Saving..." else "Save"

        btnUpload.isEnabled = !loading
        btnCancel.isEnabled = !loading
        etName.isEnabled = !loading

        progress.visibility =
            if (loading) View.VISIBLE else View.GONE

        dialog.setCancelable(!loading)
        dialog.setCanceledOnTouchOutside(false)
    }

    private fun uploadMentorCertificate(
        certificateName: String,
        uri: Uri
    ) {
        if (
            isPreparingCertificate ||
            viewModel.certificateLoading.value == true
        ) return

        val fileName = selectedPdfName ?: "certificate.pdf"

        isPreparingCertificate = true
        updateCertificateDialogState()

        lifecycleScope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) {
                    readCertificatePdf(uri)
                }

                val pdfSignature = "%PDF-".toByteArray(Charsets.US_ASCII)

                if (
                    bytes.size < pdfSignature.size ||
                    !bytes.copyOfRange(0, pdfSignature.size)
                        .contentEquals(pdfSignature)
                ) {
                    throw IllegalArgumentException("Invalid PDF file")
                }

                val safeFileName =
                    if (fileName.endsWith(".pdf", ignoreCase = true)) {
                        fileName
                    } else {
                        "$fileName.pdf"
                    }

                val nameBody = certificateName.toRequestBody(
                    "text/plain".toMediaTypeOrNull()
                )

                val pdfBody = bytes.toRequestBody(
                    "application/pdf".toMediaTypeOrNull()
                )

                val pdfPart = MultipartBody.Part.createFormData(
                    "certificate_pdf",
                    safeFileName,
                    pdfBody
                )

                viewModel.uploadMentorCertificate(
                    token,
                    nameBody,
                    pdfPart
                )

            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toast.makeText(
                    this@MentorProfileActivity,
                    e.message ?: "Failed to read PDF",
                    Toast.LENGTH_SHORT
                ).show()
            } finally {
                isPreparingCertificate = false
                updateCertificateDialogState()
            }
        }
    }

    private fun readCertificatePdf(uri: Uri): ByteArray {
        val input = contentResolver.openInputStream(uri)
            ?: throw IllegalArgumentException("Cannot open PDF file")

        return input.use { stream ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            var totalBytes = 0

            while (true) {
                val count = stream.read(buffer)

                if (count == -1) break

                totalBytes += count

                if (totalBytes > MAX_PDF_SIZE) {
                    throw IllegalArgumentException(
                        "PDF file must not exceed 10 MB"
                    )
                }

                output.write(buffer, 0, count)
            }

            output.toByteArray()
        }
    }

    private fun openMentorCertificate(
        certificate: MentorCertificateResponse
    ) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(20))
            setBackgroundResource(R.drawable.bg_certificate_card)
        }

        val title = TextView(this).apply {
            text = certificate.certificate_name
            textSize = 18f
            setTextColor(Color.parseColor("#0F172A"))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        }

        val progress = ProgressBar(this).apply {
            indeterminateTintList = ColorStateList.valueOf(
                Color.parseColor("#2F6FED")
            )
        }

        val preview = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            visibility = View.GONE
            contentDescription = "Certificate preview"
        }

        val errorText = TextView(this).apply {
            text = "Unable to display certificate"
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            setTextColor(Color.parseColor("#64748B"))
            visibility = View.GONE
        }

        val closeButton = MaterialButton(this).apply {
            text = "Close"
            isAllCaps = false
            setTextColor(Color.WHITE)
            backgroundTintList = ColorStateList.valueOf(
                Color.parseColor("#2F6FED")
            )
            cornerRadius = dp(12)

            setOnClickListener {
                dialog.dismiss()
            }
        }

        container.addView(title)

        container.addView(
            progress,
            LinearLayout.LayoutParams(dp(32), dp(32)).apply {
                gravity = android.view.Gravity.CENTER
                topMargin = dp(24)
                bottomMargin = dp(24)
            }
        )

        container.addView(
            preview,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(16)
                bottomMargin = dp(16)
            }
        )

        container.addView(
            errorText,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(20)
                bottomMargin = dp(20)
            }
        )

        container.addView(
            closeButton,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(48)
            ).apply {
                topMargin = dp(12)
            }
        )

        dialog.setContentView(container)

        dialog.window?.setBackgroundDrawableResource(
            android.R.color.transparent
        )

        dialog.setOnShowListener {
            dialog.window?.setLayout(
                (resources.displayMetrics.widthPixels * 0.94).toInt(),
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        dialog.show()

        val previewJob = lifecycleScope.launch {
            val bitmap = PdfThumbnailHelper.generateThumbnail(
                applicationContext,
                certificate.pdf_url
            )

            if (dialog.isShowing) {
                progress.visibility = View.GONE

                if (bitmap != null) {
                    preview.setImageBitmap(bitmap)
                    preview.visibility = View.VISIBLE
                } else {
                    errorText.visibility = View.VISIBLE
                }
            }
        }

        dialog.setOnDismissListener {
            previewJob.cancel()
            preview.setImageDrawable(null)
        }
    }

    private fun showDeleteCertificateDialog(
        certificate: MentorCertificateResponse
    ) {
        AlertDialog.Builder(this)
            .setTitle("Delete certificate?")
            .setMessage(
                "Are you sure you want to delete \"${certificate.certificate_name}\"?"
            )
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Delete") { _, _ ->
                viewModel.deleteMentorCertificate(
                    token,
                    certificate.id
                )
            }
            .show()
    }

    private fun showEditDialog() {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val view = LayoutInflater.from(this).inflate(
            R.layout.dialog_edit_mentor_profile,
            null
        )

        dialog.setContentView(view)

        val etName = view.findViewById<EditText>(R.id.etName)
        val etCampus = view.findViewById<EditText>(R.id.etCampus)

        etName.setText(
            currentProfile?.name ?: sessionManager.getName() ?: ""
        )

        etCampus.setText(
            currentProfile?.campus ?: sessionManager.getCampus() ?: ""
        )

        val checkboxContainer = view.findViewById<LinearLayout>(
            R.id.specializationCheckboxContainer
        )

        checkboxContainer.removeAllViews()

        val coursesToDisplay = if (allCourses.isNotEmpty()) {
            allCourses
        } else {
            currentSpecializations.map {
                CourseResponse(
                    id = it.course_id,
                    name = it.course_name ?: "Course",
                    category = "basic",
                    description = null,
                    total_sessions = 5,
                    image_url = null
                )
            }
        }

        coursesToDisplay.forEach { course ->
            val checkBox = CheckBox(this).apply {
                text = course.name
                tag = course.id
                isChecked = currentSpecializations.any {
                    it.course_id == course.id
                }
            }

            checkboxContainer.addView(checkBox)
        }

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

            if (name.isBlank()) {
                Toast.makeText(
                    this,
                    "Name is required",
                    Toast.LENGTH_SHORT
                ).show()

                return@setOnClickListener
            }

            val selectedCourseIds =
                (0 until checkboxContainer.childCount).mapNotNull { index ->
                    val cb = checkboxContainer.getChildAt(index) as? CheckBox

                    if (cb?.isChecked == true) {
                        cb.tag as? Int
                    } else {
                        null
                    }
                }

            viewModel.updateProfile(token, name, campus)
            viewModel.updateSpecializations(token, selectedCourseIds)

            dialog.dismiss()
        }

        dialog.setOnShowListener {
            dialog.window?.setLayout(
                (resources.displayMetrics.widthPixels * 0.88).toInt(),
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

        val body = bytes.toRequestBody(mimeType.toMediaTypeOrNull())

        if (pendingUploadType == "profile") {
            val imageView = findViewById<ImageView>(R.id.ivProfile)
            val initialView = findViewById<TextView>(R.id.tvProfileInitial)

            imageView.visibility = View.VISIBLE
            initialView.visibility = View.GONE
            imageView.load(uri)

            val part = MultipartBody.Part.createFormData(
                "profile_image",
                "mentor-profile-${System.currentTimeMillis()}.$extension",
                body
            )

            viewModel.uploadProfileImage(token, part)
        }

        if (pendingUploadType == "cover") {
            findViewById<ImageView>(R.id.ivCover).load(uri)

            val part = MultipartBody.Part.createFormData(
                "cover_image",
                "mentor-cover-${System.currentTimeMillis()}.$extension",
                body
            )

            viewModel.uploadCoverImage(token, part)
        }

        pendingUploadType = null
    }

    private fun buildUrl(path: String): String {
        return ApiClient.resolveUrl(path)
    }

    private fun openSignIn() {
        val intent = Intent(this, SignInActivity::class.java)

        intent.flags =
            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK

        startActivity(intent)
        finish()
    }

    override fun onDestroy() {
        thumbnailJobs.forEach { it.cancel() }
        thumbnailJobs.clear()

        certificateDialog?.dismiss()

        super.onDestroy()
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }
}