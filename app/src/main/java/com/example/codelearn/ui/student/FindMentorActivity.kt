package com.example.codelearn.ui.student

import android.app.Dialog
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.Window
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.CourseResponse
import com.example.codelearn.model.MentorListItem
import com.example.codelearn.viewmodel.CourseViewModel
import com.example.codelearn.viewmodel.FindMentorViewModel
import com.example.codelearn.util.ActivityConfig

class FindMentorActivity : AppCompatActivity() {

    private val viewModel: FindMentorViewModel by viewModels()
    private val courseViewModel: CourseViewModel by viewModels()

    private lateinit var sessionManager: SessionManager

    private var allMentors: List<MentorListItem> = emptyList()
    private var allCourses: List<CourseResponse> = emptyList()

    private var selectedCourseFilter: Int? = null

    private var isLoading = false
    private var isSending = false

    private var activeDialog: Dialog? = null

    private companion object {
        private const val MAX_MENTEES = 3
        private const val DEFAULT_TOTAL_SESSIONS = 5
    }

    private val token: String
        get() = sessionManager.getToken() ?: ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_find_mentor)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        setupObservers()
        setupSearch()

        findViewById<View>(R.id.btnBack).setOnClickListener {
            finish()
        }

        courseViewModel.loadCourses()
    }

    override fun onResume() {
        super.onResume()

        viewModel.loadMentors(token)
    }

    private fun setupObservers() {
        viewModel.mentors.observe(this) { mentors ->
            allMentors = mentors
            filterMentors()
        }

        courseViewModel.courses.observe(this) { courses ->
            allCourses = courses ?: emptyList()

            if (
                selectedCourseFilter != null &&
                allCourses.none { it.id == selectedCourseFilter }
            ) {
                selectedCourseFilter = null
            }

            renderFilterChips()
            filterMentors()
        }

        viewModel.isLoading.observe(this) { loading ->
            isLoading = loading == true

            if (isLoading) {
                activeDialog?.dismiss()
            }

            filterMentors()
        }

        viewModel.isSending.observe(this) { sending ->
            isSending = sending == true
            filterMentors()
        }

        viewModel.message.observe(this) { message ->
            if (!message.isNullOrBlank()) {
                Toast.makeText(
                    this,
                    message,
                    Toast.LENGTH_SHORT
                ).show()

                viewModel.clearMessage()
            }
        }

        viewModel.requestSuccess.observe(this) { success ->
            if (success == true) {
                viewModel.clearRequestSuccess()
            }
        }
    }

    private fun setupSearch() {
        findViewById<EditText>(R.id.etSearch)
            .addTextChangedListener(object : TextWatcher {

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
                    filterMentors()
                }

                override fun afterTextChanged(s: Editable?) {}
            })
    }

    private fun renderFilterChips() {
        val container = findViewById<LinearLayout>(
            R.id.filterContainer
        )

        container.removeAllViews()

        val filterItems = mutableListOf<Pair<Int?, String>>()

        filterItems.add(null to "All")

        allCourses
            .distinctBy { it.id }
            .sortedBy { it.id }
            .forEach { course ->
                filterItems.add(course.id to course.name)
            }

        filterItems.forEach { filter ->
            val chip = TextView(this)

            chip.text = filter.second
            chip.textSize = 13f
            chip.gravity = Gravity.CENTER
            chip.isSingleLine = true

            val isSelected =
                selectedCourseFilter == filter.first

            if (isSelected) {
                chip.setTextColor(Color.WHITE)

                chip.setBackgroundResource(
                    R.drawable.bg_filter_selected
                )
            } else {
                chip.setTextColor(
                    Color.parseColor("#2F6FED")
                )

                chip.setBackgroundResource(
                    R.drawable.bg_role_badge
                )
            }

            chip.setPadding(
                dp(14),
                dp(8),
                dp(14),
                dp(8)
            )

            val params = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(36)
            )

            params.marginEnd = dp(8)

            chip.layoutParams = params

            chip.setOnClickListener {
                selectedCourseFilter = filter.first

                renderFilterChips()
                filterMentors()
            }

            container.addView(chip)
        }
    }

    private fun filterMentors() {
        val query = findViewById<EditText>(
            R.id.etSearch
        ).text.toString().trim().lowercase()

        val result = allMentors.filter { mentor ->
            val matchesName =
                mentor.name?.lowercase()?.contains(query)
                    ?: query.isEmpty()

            val matchesCourse =
                selectedCourseFilter == null ||
                        mentor.specializations.any { specialization ->
                            specialization.course_id == selectedCourseFilter
                        }

            matchesName && matchesCourse
        }

        renderMentors(result)
    }

    private fun renderMentors(
        mentors: List<MentorListItem>
    ) {
        val container = findViewById<LinearLayout>(
            R.id.mentorContainer
        )

        container.removeAllViews()

        if (mentors.isEmpty()) {
            val empty = TextView(this)

            empty.text = if (isLoading) {
                "Loading mentors..."
            } else {
                "No mentors found"
            }

            empty.gravity = Gravity.CENTER

            empty.setPadding(
                0,
                dp(30),
                0,
                dp(30)
            )

            empty.setTextColor(
                Color.parseColor("#94A3B8")
            )

            container.addView(empty)

            return
        }

        mentors.forEach { mentor ->
            container.addView(
                createMentorCard(mentor)
            )
        }
    }

    private fun getRequestBlockReason(
        mentor: MentorListItem
    ): String? {
        if (isSending) {
            return "Sending request..."
        }

        if (isLoading) {
            return "Checking availability..."
        }

        if (mentor.active_mentees >= MAX_MENTEES) {
            return "Mentor capacity is full"
        }

        if (mentor.can_request != true) {
            return mentor.request_block_reason
                ?: "Mentoring request is unavailable"
        }

        if (selectedCourseFilter != null) {
            val selectedCourse = mentor.specializations.find {
                it.course_id == selectedCourseFilter
            }

            if (selectedCourse?.can_request != true) {
                return selectedCourse?.request_block_reason
                    ?: "Selected course is unavailable"
            }
        }

        if (
            mentor.specializations.none {
                it.can_request == true
            }
        ) {
            return "No available courses for mentoring"
        }

        return null
    }

    private fun getRequestButtonText(
        blockReason: String?
    ): String {
        if (blockReason == null) {
            return "Request"
        }

        return when {
            isSending -> "Sending..."

            isLoading -> "Checking..."

            blockReason.contains(
                "pending request",
                ignoreCase = true
            ) -> "Pending Request"

            blockReason.contains(
                "active mentoring with this mentor",
                ignoreCase = true
            ) -> "Mentoring Active"

            blockReason.contains(
                "active mentoring for this course",
                ignoreCase = true
            ) -> "Course Unavailable"

            blockReason.contains(
                "capacity",
                ignoreCase = true
            ) -> "Mentor Full"

            else -> "Unavailable"
        }
    }

    private fun createMentorCard(
        mentor: MentorListItem
    ): View {
        val card = LinearLayout(this)

        card.orientation = LinearLayout.VERTICAL

        card.setPadding(
            dp(16),
            dp(16),
            dp(16),
            dp(16)
        )

        card.setBackgroundResource(
            R.drawable.bg_certificate_card
        )

        val params = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )

        params.bottomMargin = dp(12)

        card.layoutParams = params

        val name = TextView(this)

        name.text = mentor.name ?: "Mentor"
        name.textSize = 16f

        name.setTextColor(
            Color.parseColor("#0F172A")
        )

        name.setTypeface(
            name.typeface,
            Typeface.BOLD
        )

        val campus = TextView(this)

        campus.text = mentor.campus ?: "No campus"
        campus.textSize = 12f

        campus.setTextColor(
            Color.parseColor("#64748B")
        )

        val specialization = TextView(this)

        specialization.text =
            mentor.specializations.joinToString(" · ") {
                it.course_name
            }

        specialization.textSize = 12f

        specialization.setTextColor(
            Color.parseColor("#2F6FED")
        )

        specialization.setPadding(
            0,
            dp(8),
            0,
            dp(10)
        )

        val capacity = TextView(this)

        capacity.text =
            "${mentor.active_mentees}/$MAX_MENTEES mentees"

        capacity.textSize = 11f

        capacity.setTextColor(
            Color.parseColor("#64748B")
        )

        val blockReason = getRequestBlockReason(mentor)

        val canRequest = blockReason == null

        val request = TextView(this)

        request.text = getRequestButtonText(blockReason)
        request.gravity = Gravity.CENTER

        request.setPadding(
            dp(14),
            dp(10),
            dp(14),
            dp(10)
        )

        request.isEnabled = canRequest

        if (canRequest) {
            request.setTextColor(Color.WHITE)

            request.setBackgroundColor(
                Color.parseColor("#2F6FED")
            )

            request.setOnClickListener {
                showRequestDialog(mentor)
            }
        } else {
            request.setTextColor(
                Color.parseColor("#64748B")
            )

            request.setBackgroundColor(
                Color.parseColor("#E2E8F0")
            )
        }

        card.addView(name)
        card.addView(campus)
        card.addView(specialization)
        card.addView(capacity)
        card.addView(request)

        if (
            blockReason != null &&
            !isLoading &&
            !isSending
        ) {
            val reason = TextView(this)

            reason.text = blockReason
            reason.textSize = 11f

            reason.setTextColor(
                Color.parseColor("#64748B")
            )

            reason.setPadding(
                0,
                dp(8),
                0,
                0
            )

            card.addView(reason)
        }

        return card
    }

    private fun showRequestDialog(
        selectedMentor: MentorListItem
    ) {
        val mentor = allMentors.find {
            it.id == selectedMentor.id
        }

        if (mentor == null) {
            Toast.makeText(
                this,
                "Mentor is no longer available",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        val blockReason = getRequestBlockReason(mentor)

        if (blockReason != null) {
            Toast.makeText(
                this,
                blockReason,
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        val courses = mentor.specializations.filter {
            it.can_request == true
        }

        if (courses.isEmpty()) {
            Toast.makeText(
                this,
                "No available courses for mentoring",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        activeDialog?.dismiss()

        val dialog = Dialog(this)

        activeDialog = dialog

        dialog.requestWindowFeature(
            Window.FEATURE_NO_TITLE
        )

        val view = LayoutInflater.from(this).inflate(
            R.layout.dialog_request_mentor,
            null
        )

        dialog.setContentView(view)

        view.findViewById<TextView>(
            R.id.tvMentor
        ).text = mentor.name ?: "Mentor"

        val courseSpinner = view.findViewById<Spinner>(
            R.id.spCourse
        )

        val fromSpinner = view.findViewById<Spinner>(
            R.id.spFromSession
        )

        val toSpinner = view.findViewById<Spinner>(
            R.id.spToSession
        )

        val finalProject = view.findViewById<CheckBox>(
            R.id.checkFinalProject
        )

        val courseNames = courses.map {
            it.course_name
        }

        courseSpinner.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            courseNames
        )

        selectedCourseFilter?.let { selectedCourseId ->
            val index = courses.indexOfFirst {
                it.course_id == selectedCourseId
            }

            if (index >= 0) {
                courseSpinner.setSelection(index)
            }
        }

        fun updateSessionSpinners(courseId: Int) {
            val course = allCourses.find {
                it.id == courseId
            }

            val sessionCount =
                course?.total_sessions
                    ?.takeIf { it > 0 }
                    ?: DEFAULT_TOTAL_SESSIONS

            val sessionList = (1..sessionCount).map {
                "Session $it"
            }

            fromSpinner.adapter = ArrayAdapter(
                this@FindMentorActivity,
                android.R.layout.simple_spinner_dropdown_item,
                sessionList
            )

            toSpinner.adapter = ArrayAdapter(
                this@FindMentorActivity,
                android.R.layout.simple_spinner_dropdown_item,
                sessionList
            )
        }

        val selectedIndex =
            if (
                courseSpinner.selectedItemPosition
                in courses.indices
            ) {
                courseSpinner.selectedItemPosition
            } else {
                0
            }

        updateSessionSpinners(
            courses[selectedIndex].course_id
        )

        courseSpinner.onItemSelectedListener =
            object : AdapterView.OnItemSelectedListener {

                override fun onItemSelected(
                    parent: AdapterView<*>?,
                    view: View?,
                    position: Int,
                    id: Long
                ) {
                    if (position in courses.indices) {
                        updateSessionSpinners(
                            courses[position].course_id
                        )
                    }
                }

                override fun onNothingSelected(
                    parent: AdapterView<*>?
                ) {}
            }

        view.findViewById<View>(
            R.id.btnCancel
        ).setOnClickListener {
            dialog.dismiss()
        }

        view.findViewById<View>(
            R.id.btnSend
        ).setOnClickListener {
            if (isLoading || isSending) {
                return@setOnClickListener
            }

            val selectedCourse = courses.getOrNull(
                courseSpinner.selectedItemPosition
            )

            if (selectedCourse == null) {
                Toast.makeText(
                    this,
                    "Please select a course",
                    Toast.LENGTH_SHORT
                ).show()

                return@setOnClickListener
            }

            val fromSession =
                fromSpinner.selectedItemPosition + 1

            val toSession =
                toSpinner.selectedItemPosition + 1

            if (
                fromSession <= 0 ||
                toSession <= 0 ||
                toSession < fromSession
            ) {
                Toast.makeText(
                    this,
                    "End session cannot be before current session",
                    Toast.LENGTH_SHORT
                ).show()

                return@setOnClickListener
            }

            val latestMentor = allMentors.find {
                it.id == mentor.id
            }

            if (
                latestMentor == null ||
                latestMentor.can_request != true
            ) {
                Toast.makeText(
                    this,
                    latestMentor?.request_block_reason
                        ?: "Mentor is no longer available",
                    Toast.LENGTH_SHORT
                ).show()

                dialog.dismiss()

                return@setOnClickListener
            }

            val latestCourse =
                latestMentor.specializations.find {
                    it.course_id == selectedCourse.course_id
                }

            if (latestCourse?.can_request != true) {
                Toast.makeText(
                    this,
                    latestCourse?.request_block_reason
                        ?: "This course is no longer available",
                    Toast.LENGTH_SHORT
                ).show()

                dialog.dismiss()

                return@setOnClickListener
            }

            viewModel.sendRequest(
                token = token,
                mentorId = mentor.id,
                courseId = selectedCourse.course_id,
                fromSession = fromSession,
                toSession = toSession,
                includeFinalProject = finalProject.isChecked
            )

            dialog.dismiss()
        }

        dialog.setOnShowListener {
            dialog.window?.setLayout(
                (
                        resources.displayMetrics.widthPixels * 0.9
                        ).toInt(),
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        dialog.setOnDismissListener {
            if (activeDialog === dialog) {
                activeDialog = null
            }
        }

        dialog.show()
    }

    override fun onDestroy() {
        activeDialog?.dismiss()
        activeDialog = null

        super.onDestroy()
    }

    private fun dp(value: Int): Int {
        return (
                value * resources.displayMetrics.density
                ).toInt()
    }
}