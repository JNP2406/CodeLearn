package com.example.codelearn.ui.student

import android.content.res.ColorStateList
import android.graphics.Color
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

    override fun onCreate(savedInstanceState: Bundle?) {

        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_case_study)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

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

        certificateViewModel.claimLoading.observe(this) {
            updateClaimButton()
        }

        certificateViewModel.claimResult.observe(this) { result ->
            if (result == null) return@observe

            certificateViewModel.clearClaimResult()

            result.onSuccess { response ->
                Toast.makeText(
                    this,
                    response.message,
                    Toast.LENGTH_SHORT
                ).show()

                tvCertificateStatus.text =
                    "Certificate claimed. You can also open it from your profile."

                openCertificate(response.certificate)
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
        updateClaimButton()

        caseStudyViewModel.loadCaseStudy(token, courseId)
    }

    private fun claimCertificate() {
        if (!canClaimCertificate) return
        if (certificateViewModel.claimLoading.value == true) return

        val token = sessionManager.getToken()

        if (token.isNullOrBlank()) {
            finish()
            return
        }

        certificateViewModel.claimCertificate(token, courseId)
    }

    private fun updateClaimButton() {
        val loading = certificateViewModel.claimLoading.value == true
        val enabled = canClaimCertificate && !loading

        btnClaimCertificate.isEnabled = enabled

        btnClaimCertificate.text = if (loading) {
            "Claiming..."
        } else {
            "Claim your certificate"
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

    private fun openCertificate(certificate: StudentCertificateResponse) {
        com.example.codelearn.util.StudentCertificatePdfHelper.open(
            activity = this,
            pdfUrl = certificate.pdf_url,
            getToken = { sessionManager.getToken() }
        )
    }
}