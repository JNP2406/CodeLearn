package com.example.codelearn.ui.student

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import coil.load
import com.example.codelearn.R
import com.example.codelearn.data.local.SessionManager
import com.example.codelearn.data.remote.ApiClient
import com.example.codelearn.data.remote.CourseResponse
import com.example.codelearn.util.ActivityConfig
import com.example.codelearn.util.CourseVisualHelper
import com.example.codelearn.util.NotificationBadgeHelper
import com.example.codelearn.viewmodel.CourseViewModel

class StudentHomeActivity : AppCompatActivity() {

    private val viewModel: CourseViewModel by viewModels()

    private lateinit var sessionManager: SessionManager

    private var allCourses: List<CourseResponse> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContentView(R.layout.activity_student_home)
        ActivityConfig.config(window)

        sessionManager = SessionManager(this)

        setupSearch()
        setupNavigation()
        setupNotification()
        setupObservers()

        viewModel.loadCourses()
    }

    override fun onResume() {
        super.onResume()

        if (::sessionManager.isInitialized && sessionManager.getToken() != null) {
            NotificationBadgeHelper.refresh(this, sessionManager, R.id.tvNotificationBadge)
        }
    }

    private fun setupSearch() {
        val etSearch = findViewById<EditText>(R.id.etSearchCourses)
        etSearch?.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                filterAndRenderCourses(s.toString())
            }
            override fun afterTextChanged(s: Editable?) {}
        })
    }

    private fun setupObservers() {
        viewModel.courses.observe(this) { courses ->
            allCourses = courses ?: emptyList()
            val query = findViewById<EditText>(R.id.etSearchCourses)?.text?.toString() ?: ""
            filterAndRenderCourses(query)
        }

        viewModel.errorMessage.observe(this) { message ->
            if (!message.isNullOrEmpty()) {
                Toast.makeText(this, message, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun filterAndRenderCourses(query: String) {
        val cleanQuery = query.trim().lowercase()
        val filtered = if (cleanQuery.isEmpty()) {
            allCourses
        } else {
            allCourses.filter {
                it.name.lowercase().contains(cleanQuery) ||
                        (it.description?.lowercase()?.contains(cleanQuery) == true) ||
                        it.category.lowercase().contains(cleanQuery)
            }
        }
        renderCourses(filtered, query.trim())
    }

    private fun renderCourses(courses: List<CourseResponse>, query: String = "") {
        val basicContainer = findViewById<LinearLayout>(R.id.basicCoursesContainer)
        val advancedContainer = findViewById<LinearLayout>(R.id.advancedCoursesContainer)
        val tvEmpty = findViewById<TextView>(R.id.tvEmptyCourses)
        val basicsHeader = findViewById<View>(R.id.layoutBasicsHeader)
        val basicsScroll = findViewById<View>(R.id.layoutBasicsScroll)

        basicContainer?.removeAllViews()
        advancedContainer?.removeAllViews()

        if (courses.isEmpty()) {
            tvEmpty?.visibility = View.VISIBLE
            tvEmpty?.text = if (query.isNotBlank()) "No courses found matching '$query'" else "No courses found"
            basicsHeader?.visibility = View.GONE
            basicsScroll?.visibility = View.GONE
            return
        }

        tvEmpty?.visibility = View.GONE

        val basicList = courses.filter { it.category == "basic" }
        val advancedList = courses.filter { it.category == "advanced" }

        basicsHeader?.visibility = if (basicList.isNotEmpty()) View.VISIBLE else View.GONE
        basicsScroll?.visibility = if (basicList.isNotEmpty()) View.VISIBLE else View.GONE

        basicList.forEach { course ->
            basicContainer?.addView(createBasicCourseView(course))
        }

        advancedList.forEach { course ->
            advancedContainer?.addView(createAdvancedCourseView(course))
        }
    }

    private fun createBasicCourseView(course: CourseResponse): View {
        val itemLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                dpToPx(76),
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dpToPx(12)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { openCourse(course.id) }
        }

        val badge = TextView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dpToPx(64), dpToPx(64))
            gravity = Gravity.CENTER
            text = CourseVisualHelper.getCourseInitial(course.name)
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(
                if (course.name.lowercase().contains("javascript")) Color.parseColor("#0F172A")
                else Color.WHITE
            )
            setBackgroundResource(CourseVisualHelper.getCourseBgDrawableRes(course.name))
        }

        val title = TextView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpToPx(8)
            }
            text = course.name
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            gravity = Gravity.CENTER
        }

        itemLayout.addView(badge)
        itemLayout.addView(title)
        return itemLayout
    }

    private fun createAdvancedCourseView(course: CourseResponse): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpToPx(24)
            }
        }

        val title = TextView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            text = course.name
            textSize = 18f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        }

        val banner = ImageView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dpToPx(150)
            ).apply {
                topMargin = dpToPx(10)
            }
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = course.name

            if (!course.image_url.isNullOrBlank()) {
                val fullUrl = if (course.image_url.startsWith("http")) course.image_url
                else "${ApiClient.BASE_URL}${course.image_url}"
                load(fullUrl) {
                    crossfade(true)
                    error(CourseVisualHelper.getCourseBannerDrawableRes(course.name))
                }
            } else {
                setImageResource(CourseVisualHelper.getCourseBannerDrawableRes(course.name))
            }

            isClickable = true
            isFocusable = true
            setOnClickListener { openCourse(course.id) }
        }

        card.addView(title)
        card.addView(banner)
        return card
    }

    private fun setupNavigation() {
        findViewById<View>(R.id.navCourse).setOnClickListener {
            findViewById<View>(R.id.scrollContent).scrollTo(0, 0)
        }

        findViewById<View>(R.id.navMentor).setOnClickListener {
            startActivity(Intent(this, StudentMentorActivity::class.java))
        }

        findViewById<View>(R.id.navCalendar).setOnClickListener {
            startActivity(Intent(this, StudentCalendarActivity::class.java))
        }

        findViewById<View>(R.id.navProfile).setOnClickListener {
            startActivity(Intent(this, StudentProfileActivity::class.java))
        }
    }

    private fun setupNotification() {
        NotificationBadgeHelper.setup(
            this, sessionManager, R.id.notificationContainer, R.id.tvNotificationBadge
        )
    }

    private fun openCourse(courseId: Int) {
        val intent = Intent(this, CourseDetailActivity::class.java)
        intent.putExtra("COURSE_ID", courseId)
        startActivity(intent)
    }

    private fun dpToPx(dp: Int): Int {
        return (dp * resources.displayMetrics.density).toInt()
    }
}