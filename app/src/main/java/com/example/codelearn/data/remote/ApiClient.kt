package com.example.codelearn.data.remote

import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

object ApiClient {

    const val BASE_URL = "http://10.0.2.2:3001/"

    fun resolveUrl(path: String): String {
        val cleanPath = path.trim()

        if (
            cleanPath.startsWith("http://", ignoreCase = true) ||
            cleanPath.startsWith("https://", ignoreCase = true)
        ) {
            return cleanPath
        }

        return "${BASE_URL.trimEnd('/')}/${cleanPath.trimStart('/')}"
    }

    val apiService: ApiService by lazy {
        Retrofit.Builder()
            .baseUrl(BASE_URL)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(ApiService::class.java)
    }
}