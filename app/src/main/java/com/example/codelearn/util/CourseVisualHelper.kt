package com.example.codelearn.util

import com.example.codelearn.R

object CourseVisualHelper {

    fun getCourseInitial(name: String): String {
        val cleanName = name.trim()
        val lower = cleanName.lowercase()
        return when {
            lower.contains("python") -> "Py"
            lower.contains("javascript") -> "JS"
            lower.contains("java") -> "Jv"
            lower == "c" || lower.startsWith("c ") || lower.endsWith(" c") -> "C"
            lower.contains("data structure") -> "DS"
            lower.contains("object") || lower.contains("oop") -> "OOP"
            lower.contains("biology") || lower.contains("comp") -> "CB"
            else -> {
                val words = cleanName.split(" ").filter { it.isNotBlank() }
                if (words.size >= 2) {
                    "${words[0][0]}${words[1][0]}".uppercase()
                } else {
                    cleanName.take(2).uppercase()
                }
            }
        }
    }

    fun getCourseBgDrawableRes(name: String): Int {
        val lower = name.lowercase()
        return when {
            lower.contains("python") -> R.drawable.bg_course_python
            lower.contains("javascript") -> R.drawable.bg_course_javascript
            lower.contains("java") -> R.drawable.bg_course_java
            lower == "c" || lower.contains(" c") || lower.contains("c ") -> R.drawable.bg_course_c
            else -> R.drawable.bg_course_python
        }
    }

    fun getCourseColorHex(name: String): String {
        val lower = name.lowercase()
        return when {
            lower.contains("python") -> "#2F6FED"
            lower.contains("c") -> "#138A7E"
            lower.contains("javascript") -> "#F59E0B"
            lower.contains("java") -> "#C35B00"
            lower.contains("structure") -> "#2F6FED"
            lower.contains("object") || lower.contains("oop") -> "#5A43E8"
            else -> "#2F6FED"
        }
    }

    fun getCourseBannerDrawableRes(name: String): Int {
        val lower = name.lowercase()
        return when {
            lower.contains("web") || lower.contains("object") || lower.contains("oop") -> R.drawable.banner_web_development
            else -> R.drawable.banner_data_structures
        }
    }
}
