package com.example.codelearn.util

import android.app.Dialog
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

class ChatPhotoViewerHelper(
    private val activity: AppCompatActivity,
    private val currentUserId: Int
) : DefaultLifecycleObserver {

    private var activeDialog: Dialog? = null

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

            setBackgroundColor(
                Color.parseColor("#0F172A")
            )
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
            text = "Photo"
            textSize = 18f

            setTextColor(Color.WHITE)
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

            setColorFilter(Color.WHITE)

            contentDescription = "Close photo"

            setOnClickListener {
                dialog.dismiss()
            }
        }

        toolbar.addView(title)
        toolbar.addView(closeButton)

        val photoFrame = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )

            clipChildren = true
            clipToPadding = true
        }

        val photoView = ImageView(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            scaleType = ImageView.ScaleType.FIT_CENTER

            contentDescription = "Full screen photo"
        }

        val progressBar = ProgressBar(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                dp(40),
                dp(40),
                Gravity.CENTER
            )

            indeterminateTintList =
                android.content.res.ColorStateList.valueOf(
                    Color.parseColor("#2F6FED")
                )
        }

        val errorView = TextView(activity).apply {
            text = "Unable to load photo\nTap to retry"

            textSize = 14f
            gravity = Gravity.CENTER

            setTextColor(Color.WHITE)

            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )

            setPadding(dp(20), dp(20), dp(20), dp(20))

            visibility = View.GONE
        }

        val footer = TextView(activity).apply {
            text = "Pinch to zoom"

            textSize = 12f
            gravity = Gravity.CENTER

            setTextColor(
                Color.parseColor("#94A3B8")
            )

            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48)
            )

            visibility = View.INVISIBLE
        }

        photoFrame.addView(photoView)
        photoFrame.addView(progressBar)
        photoFrame.addView(errorView)

        container.addView(toolbar)
        container.addView(photoFrame)
        container.addView(footer)

        var mediaLoaded = false
        var scale = 1f
        var lastX = 0f
        var lastY = 0f

        fun resetZoom() {
            scale = 1f

            photoView.scaleX = 1f
            photoView.scaleY = 1f

            photoView.translationX = 0f
            photoView.translationY = 0f
        }

        fun limitTranslation() {
            val drawable = photoView.drawable ?: return

            val drawableWidth =
                drawable.intrinsicWidth.toFloat()

            val drawableHeight =
                drawable.intrinsicHeight.toFloat()

            if (
                drawableWidth <= 0f ||
                drawableHeight <= 0f ||
                photoView.width <= 0 ||
                photoView.height <= 0
            ) {
                return
            }

            val fitScale = minOf(
                photoView.width / drawableWidth,
                photoView.height / drawableHeight
            )

            val maxX = (
                    (
                            drawableWidth * fitScale * scale -
                                    photoFrame.width
                            ) / 2f
                    ).coerceAtLeast(0f)

            val maxY = (
                    (
                            drawableHeight * fitScale * scale -
                                    photoFrame.height
                            ) / 2f
                    ).coerceAtLeast(0f)

            photoView.translationX =
                photoView.translationX.coerceIn(-maxX, maxX)

            photoView.translationY =
                photoView.translationY.coerceIn(-maxY, maxY)
        }

        val scaleDetector = ScaleGestureDetector(
            activity,
            object :
                ScaleGestureDetector.SimpleOnScaleGestureListener() {

                override fun onScale(
                    detector: ScaleGestureDetector
                ): Boolean {
                    if (!mediaLoaded) {
                        return false
                    }

                    val previousScale = scale

                    scale = (
                            scale * detector.scaleFactor
                            ).coerceIn(1f, 4f)

                    val ratio = scale / previousScale

                    val focusX =
                        detector.focusX - photoFrame.width / 2f

                    val focusY =
                        detector.focusY - photoFrame.height / 2f

                    photoView.translationX =
                        focusX - (
                                focusX - photoView.translationX
                                ) * ratio

                    photoView.translationY =
                        focusY - (
                                focusY - photoView.translationY
                                ) * ratio

                    photoView.scaleX = scale
                    photoView.scaleY = scale

                    limitTranslation()

                    return true
                }
            }
        )

        photoFrame.setOnTouchListener { view, event ->
            if (!mediaLoaded) {
                return@setOnTouchListener false
            }

            scaleDetector.onTouchEvent(event)

            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastX = event.x
                    lastY = event.y
                }

                MotionEvent.ACTION_MOVE -> {
                    if (
                        event.pointerCount == 1 &&
                        !scaleDetector.isInProgress
                    ) {
                        if (scale > 1f) {
                            photoView.translationX +=
                                event.x - lastX

                            photoView.translationY +=
                                event.y - lastY

                            limitTranslation()
                        }

                        lastX = event.x
                        lastY = event.y
                    }
                }

                MotionEvent.ACTION_POINTER_UP -> {
                    val remainingIndex =
                        if (event.actionIndex == 0) 1 else 0

                    if (remainingIndex < event.pointerCount) {
                        lastX = event.getX(remainingIndex)
                        lastY = event.getY(remainingIndex)
                    }
                }

                MotionEvent.ACTION_UP -> {
                    view.performClick()
                }
            }

            true
        }

        fun loadPhoto() {
            mediaLoaded = false

            resetZoom()

            progressBar.visibility = View.VISIBLE
            errorView.visibility = View.GONE
            footer.visibility = View.INVISIBLE

            ChatMediaLoader.load(
                imageView = photoView,
                messageId = messageId,
                currentUserId = currentUserId,
                isVideo = false,
                onLoading = {
                    if (activeDialog === dialog) {
                        progressBar.visibility = View.VISIBLE
                        errorView.visibility = View.GONE
                    }
                },
                onSuccess = {
                    if (
                        activeDialog === dialog &&
                        dialog.isShowing
                    ) {
                        mediaLoaded = true

                        progressBar.visibility = View.GONE
                        errorView.visibility = View.GONE
                        footer.visibility = View.VISIBLE
                    }
                },
                onError = {
                    if (
                        activeDialog === dialog &&
                        dialog.isShowing
                    ) {
                        mediaLoaded = false

                        progressBar.visibility = View.GONE
                        errorView.visibility = View.VISIBLE
                        footer.visibility = View.INVISIBLE
                    }
                }
            )
        }

        errorView.setOnClickListener {
            loadPhoto()
        }

        dialog.setContentView(container)

        dialog.setOnDismissListener {
            mediaLoaded = false

            photoView.setImageDrawable(null)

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

        loadPhoto()
    }

    fun dismiss() {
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

    private fun dp(value: Int): Int {
        return (
                value *
                        activity.resources.displayMetrics.density
                ).toInt()
    }
}