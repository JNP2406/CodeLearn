package com.example.codelearn.ui.student

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Bitmap
import android.widget.ImageView
import android.widget.ProgressBar
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.lifecycle.lifecycleScope
import com.example.codelearn.util.StudentCertificatePdfHelper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.CaseStudyResponse
import com.example.codelearn.data.remote.StudentCertificateResponse
import com.example.codelearn.util.ActivityConfig
import com.example.codelearn.viewmodel.CaseStudyViewModel
import com.example.codelearn.viewmodel.CertificateViewModel
import com.google.android.material.button.MaterialButton

class CaseStudyActivity : AppCompatActivity() {

    private val caseStudyViewModel: CaseStudyViewModel by viewModels()

    private val certificateViewModel: CertificateViewModel by viewModels()

    private lateinit var sessionManager: SessionManager

    private lateinit var btnBackArea: LinearLayout

    private lateinit var tvCaseStudyTitle: TextView

    private lateinit var tvScenario: TextView

    private lateinit var tvTaskDescription: TextView

    private lateinit var tvApprovalBadge: TextView

    private lateinit var tvCertificateStatus: TextView

    private lateinit var btnClaimCertificate: MaterialButton

    private var courseId = -1

    private var canClaimCertificate = false

    private lateinit var certificateCard: View

    private var eligibleReviewId = -1

    private var pendingClaimOwner = -1
    private var pendingClaimReviewId = -1

    private var pendingCertificateUrl: String? = null
    private var pendingCertificateOwner = -1

    private var savingCertificate = false

    private var thumbnailJob: Job? = null
    private var previewBitmap: Bitmap? = null
    private var displayedCertificateId = -1

    private val token: String
        get() = sessionManager.getToken() ?: ""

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
                updateClaimButton()

                Toast.makeText(
                    this,
                    "Certificate remains available in your profile",
                    Toast.LENGTH_SHORT
                ).show()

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

                updateClaimButton()

                Toast.makeText(
                    this,
                    "Session changed. Please try again.",
                    Toast.LENGTH_SHORT
                ).show()

                return@registerForActivityResult
            }

            val downloadToken = token

            savingCertificate = true
            updateClaimButton()

            lifecycleScope.launch {
                try {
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
                        this@CaseStudyActivity,
                        "Certificate downloaded successfully",
                        Toast.LENGTH_LONG
                    ).show()

                } catch (e: CancellationException) {
                    throw e

                } catch (e: Exception) {
                    Toast.makeText(
                        this@CaseStudyActivity,
                        e.message ?: "Download failed",
                        Toast.LENGTH_LONG
                    ).show()

                } finally {
                    savingCertificate = false
                    updateClaimButton()
                }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {

        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_case_study)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        pendingClaimOwner =
            savedInstanceState?.getInt(
                "pending_claim_owner", -1
            ) ?: -1

        pendingClaimReviewId =
            savedInstanceState?.getInt(
                "pending_claim_review_id", -1
            ) ?: -1

        pendingCertificateOwner =
            savedInstanceState?.getInt(
                "pending_certificate_owner", -1
            ) ?: -1

        pendingCertificateUrl =
            savedInstanceState?.getString(
                "pending_certificate_url"
            )

        courseId = intent.getIntExtra("COURSE_ID", -1)

        if (courseId <= 0) {
            finish()
            return
        }

        bindViews()
        updateClaimButton()
        setupListeners()
        setupObservers()
    }

    override fun onResume() {

        super.onResume()

        loadCaseStudy()
    }

    private fun bindViews() {

        btnBackArea = findViewById(R.id.btnBackArea)

        tvCaseStudyTitle = findViewById(R.id.tvCaseStudyTitle)

        tvScenario = findViewById(R.id.tvScenario)

        tvTaskDescription = findViewById(R.id.tvTaskDescription)

        tvApprovalBadge = findViewById(R.id.tvApprovalBadge)

        tvCertificateStatus = findViewById(R.id.tvCertificateStatus)

        btnClaimCertificate = findViewById(R.id.btnClaimCertificate)

        certificateCard = findViewById(
            R.id.caseCertificateCard
        )

        // Keep only the original Claim button.
        // The Profile card's Download button is not needed here.
        certificateCard.findViewById<View>(
            R.id.btnDownloadCertificate
        ).visibility = View.GONE
    }

    private fun setupListeners() {

        btnBackArea.setOnClickListener {
            finish()
        }

        btnClaimCertificate.setOnClickListener {

            if (!canClaimCertificate) {
                return@setOnClickListener
            }

            claimCertificate()
        }
    }

    private fun setupObservers() {
        caseStudyViewModel.caseStudy.observe(this) { result ->
            result.onSuccess { response ->
                showCaseStudy(response)
            }

            result.onFailure { error ->
                canClaimCertificate = false
                updateClaimButton()

                tvCertificateStatus.text =
                    "Failed to load certificate eligibility."

                Toast.makeText(
                    this,
                    error.message ?: "Failed to load case study",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        certificateViewModel.certificates.observe(this) { result ->
            if (
                canClaimCertificate &&
                eligibleReviewId > 0
            ) {
                val certificate = result.getOrNull()
                    ?.certificates
                    ?.firstOrNull {
                        it.course_id == courseId &&
                        it.review_id == eligibleReviewId
                    }

                if (certificate != null) {
                    renderClaimedCertificate(certificate)
                }
            }
        }

        certificateViewModel.claimLoading.observe(this) {
            updateClaimButton()
        }

        certificateViewModel.claimResult.observe(this) { result ->
            if (result == null) return@observe

            val claimOwner = pendingClaimOwner
            val claimReviewId = pendingClaimReviewId

            pendingClaimOwner = -1
            pendingClaimReviewId = -1

            certificateViewModel.clearClaimResult()

            if (
                claimOwner != sessionManager.getUserId() ||
                token.isBlank()
            ) {
                updateClaimButton()
                return@observe
            }

            result.onSuccess { response ->
                val certificate = response.certificate

                if (
                    certificate.course_id != courseId ||
                    certificate.review_id != claimReviewId
                ) {
                    Toast.makeText(
                        this,
                        "Certificate eligibility changed. Please try again.",
                        Toast.LENGTH_LONG
                    ).show()

                    loadCaseStudy()

                    return@onSuccess
                }
                Toast.makeText(
                    this,
                    response.message,
                    Toast.LENGTH_SHORT
                ).show()

                tvCertificateStatus.text =
                    "Certificate claimed. You can download it now or from your profile."

                renderClaimedCertificate(certificate)

                downloadCertificate(certificate)
            }

            result.onFailure { error ->
                Toast.makeText(
                    this,
                    error.message ?: "Failed to claim certificate",
                    Toast.LENGTH_LONG
                ).show()
            }

            updateClaimButton()
        }
    }

    private fun loadCaseStudy() {

        val token = sessionManager.getToken()

        if (token.isNullOrEmpty()) {
            finish()
            return
        }

        canClaimCertificate = false
        eligibleReviewId = -1

        clearCertificatePreview()

        updateClaimButton()

        caseStudyViewModel.loadCaseStudy(token, courseId)
    }

    private fun claimCertificate() {
        if (!canClaimCertificate) return
        if (certificateViewModel.claimLoading.value == true) return
        if (savingCertificate || pendingCertificateUrl != null) return
        if (eligibleReviewId <= 0) return

        val token = sessionManager.getToken()

        if (token.isNullOrBlank()) {
            finish()
            return
        }

        pendingClaimOwner = sessionManager.getUserId()
        pendingClaimReviewId = eligibleReviewId

        certificateViewModel.claimCertificate(token, courseId)
    }

    private fun updateClaimButton() {
        val loading = certificateViewModel.claimLoading.value == true
        val enabled =
            canClaimCertificate &&
            !loading &&
            !savingCertificate &&
            pendingCertificateUrl == null

        btnClaimCertificate.isEnabled = enabled

        btnClaimCertificate.text = when {
            savingCertificate -> "Downloading..."
            loading -> "Claiming..."
            else -> "Claim your certificate"
        }

        btnClaimCertificate.backgroundTintList =
            ColorStateList.valueOf(
                Color.parseColor(
                    if (enabled) "#2F6FED" else "#B8BDC7"
                )
            )
    }

    private fun showCaseStudy(response: CaseStudyResponse) {

        tvCaseStudyTitle.text = response.case_study.title

        tvScenario.text = response.case_study.scenario

        tvTaskDescription.text = response.case_study.task_description

        val mentoring = response.mentoring

        val review = response.review

        canClaimCertificate = false

        tvApprovalBadge.visibility = View.GONE

        updateClaimButton()

        if (mentoring == null) {

            tvCertificateStatus.text =
                "Find a mentor to review your case study. Your certificate unlocks after the mentor approves it."

            return
        }

        if (review == null) {

            tvCertificateStatus.text = when (mentoring.status) {
                "active" ->
                    "Complete all required sessions before review becomes available. Send your completed case study through chat."

                "expired" ->
                    "Your mentoring has expired. Request a new mentor to continue."

                "completed" ->
                    "This mentoring has ended without an available review."

                else ->
                    "Final project review is not available yet."
            }

            return
        }

        when (review.status) {

            "under_review" -> {

                tvApprovalBadge.visibility = View.VISIBLE

                tvApprovalBadge.text = "Under review by ${mentoring.mentor_name}"

                tvCertificateStatus.text =
                    "Your mentor is reviewing your case study. The certificate will unlock after approval."
            }

            "approved" -> {

                tvApprovalBadge.visibility = View.VISIBLE

                tvApprovalBadge.text = "Approved by ${mentoring.mentor_name}"

                tvCertificateStatus.text =
                    "Your mentor approved your case study. You can claim your certificate now."

                canClaimCertificate =
                    mentoring.status == "completed"

                if (canClaimCertificate) {
                    eligibleReviewId = review.id

                    showCertificateCardPlaceholder()

                    certificateViewModel.loadMyCertificates(token)
                }

                if (!canClaimCertificate) {
                    tvCertificateStatus.text =
                        "Your mentoring must be completed before claiming the certificate."
                }

                updateClaimButton()
            }

            "not_approved" -> {

                tvApprovalBadge.visibility = View.VISIBLE

                tvApprovalBadge.text = "Not approved by ${mentoring.mentor_name}"

                tvCertificateStatus.text =
                    "Your case study was not approved. The certificate cannot be claimed."
            }
        }
    }

    private fun showCertificateCardPlaceholder() {
        certificateCard.visibility = View.VISIBLE

        certificateCard.findViewById<TextView>(
            R.id.tvCertificateName
        ).text = "Course Certificate"

        certificateCard.findViewById<TextView>(
            R.id.tvCertificatePlaceholder
        ).apply {
            text = "Claim your certificate to view the PDF"
            visibility = View.VISIBLE
        }
    }

    private fun clearCertificatePreview() {
        thumbnailJob?.cancel()
        thumbnailJob = null

        previewBitmap = null
        displayedCertificateId = -1

        certificateCard.setOnClickListener(null)
        certificateCard.visibility = View.GONE

        certificateCard.findViewById<ImageView>(
            R.id.ivCertificateThumbnail
        ).setImageDrawable(null)

        certificateCard.findViewById<ProgressBar>(
            R.id.progressCertificateThumbnail
        ).visibility = View.GONE
    }

    private fun certificateName(
        certificate: StudentCertificateResponse
    ): String {
        return (certificate.course_name ?: "Course") +
            " Certificate"
    }

    private fun renderClaimedCertificate(
        certificate: StudentCertificateResponse
    ) {
        if (
            !canClaimCertificate ||
            certificate.course_id != courseId ||
            certificate.review_id != eligibleReviewId ||
            token.isBlank()
        ) return

        if (displayedCertificateId == certificate.id) {
            return
        }

        clearCertificatePreview()

        displayedCertificateId = certificate.id

        certificateCard.visibility = View.VISIBLE

        val name = certificateName(certificate)

        val thumbnail =
            certificateCard.findViewById<ImageView>(
                R.id.ivCertificateThumbnail
            )

        val placeholder =
            certificateCard.findViewById<TextView>(
                R.id.tvCertificatePlaceholder
            )

        val progress =
            certificateCard.findViewById<ProgressBar>(
                R.id.progressCertificateThumbnail
            )

        certificateCard.findViewById<TextView>(
            R.id.tvCertificateName
        ).text = name

        tvCertificateStatus.text =
            "Certificate claimed. You can download it here or from your profile."

        val requestToken = token

        certificateCard.setOnClickListener {
            if (token != requestToken) {
                return@setOnClickListener
            }

            val bitmap = previewBitmap

            if (bitmap != null) {
                showCertificatePreview(name, bitmap)
            } else if (
                progress.visibility != View.VISIBLE
            ) {
                displayedCertificateId = -1

                renderClaimedCertificate(certificate)
            }
        }

        thumbnailJob = lifecycleScope.launch {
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
                    displayedCertificateId == certificate.id &&
                    !isFinishing &&
                    !isDestroyed
                ) {
                    previewBitmap = bitmap
                    thumbnail.setImageBitmap(bitmap)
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
                if (
                    displayedCertificateId == certificate.id
                ) {
                    progress.visibility = View.GONE
                }
            }
        }
    }

    private fun showCertificatePreview(
        name: String,
        bitmap: Bitmap
    ) {
        val preview = ImageView(this).apply {
            adjustViewBounds = true

            scaleType = ImageView.ScaleType.FIT_CENTER

            maxHeight = (
                resources.displayMetrics.heightPixels * 0.55
            ).toInt()

            contentDescription = name

            setImageBitmap(bitmap)
        }

        AlertDialog.Builder(this)
            .setTitle(name)
            .setView(preview)
            .setPositiveButton("Close", null)
            .show()
    }

    private fun downloadCertificate(
        certificate: StudentCertificateResponse
    ) {
        if (
            savingCertificate ||
            pendingCertificateUrl != null ||
            token.isBlank()
        ) return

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

        val safeName =
            certificateName(certificate)
                .replace(
                    Regex("[^A-Za-z0-9._ -]"),
                    "_"
                )
                .trim()
                .take(100)

        pendingCertificateUrl = pdfUrl

        pendingCertificateOwner =
            sessionManager.getUserId()

        updateClaimButton()

        try {
            certificateSavePicker.launch(
                safeName + ".pdf"
            )

        } catch (e: Exception) {
            pendingCertificateUrl = null
            pendingCertificateOwner = -1

            updateClaimButton()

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
        outState.putInt(
            "pending_claim_owner",
            pendingClaimOwner
        )

        outState.putInt(
            "pending_claim_review_id",
            pendingClaimReviewId
        )

        outState.putInt(
            "pending_certificate_owner",
            pendingCertificateOwner
        )

        outState.putString(
            "pending_certificate_url",
            pendingCertificateUrl
        )

        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        thumbnailJob?.cancel()

        super.onDestroy()
    }
}
