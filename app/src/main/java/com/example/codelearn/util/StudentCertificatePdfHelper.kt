package com.example.codelearn.util

import android.content.ClipData
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import kotlinx.coroutines.NonCancellable
import android.content.Intent
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import com.example.codelearn.data.remote.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.WeakHashMap

class StudentCertificateFileProvider : FileProvider()

object StudentCertificatePdfHelper {

    private const val PDF_PATH =
        "/certificates/codelearn-certificate.pdf"

    private const val MAX_FILE_SIZE = 10 * 1024 * 1024

    private val opening =
        WeakHashMap<AppCompatActivity, Boolean>()

    fun open(
        activity: AppCompatActivity,
        pdfUrl: String?,
        getToken: () -> String?
    ) {
        if (opening[activity] == true) return

        val token = getToken()

        if (token.isNullOrBlank()) {
            Toast.makeText(
                activity,
                "Please sign in again",
                Toast.LENGTH_SHORT
            ).show()
            return
        }

        if (pdfUrl != PDF_PATH) {
            Toast.makeText(
                activity,
                "Certificate PDF unavailable",
                Toast.LENGTH_SHORT
            ).show()
            return
        }

        opening[activity] = true

        activity.lifecycleScope.launch {
            var temporaryFile: File? = null
            var opened = false

            try {
                Toast.makeText(
                    activity,
                    "Opening certificate...",
                    Toast.LENGTH_SHORT
                ).show()

                val directory = File(
                    activity.cacheDir,
                    "student_certificates"
                )

                check(directory.isDirectory || directory.mkdirs())

                val target = File.createTempFile(
                    "CodeLearn-certificate-",
                    ".pdf",
                    directory
                )

                temporaryFile = target

                download(token, target)

                if (
                    getToken() != token ||
                    activity.isFinishing ||
                    activity.isDestroyed
                ) {
                    return@launch
                }

                val uri = FileProvider.getUriForFile(
                    activity,
                    activity.packageName + ".studentcertificate",
                    target
                )

                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/pdf")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    clipData = ClipData.newRawUri("Certificate", uri)
                }

                activity.startActivity(intent)

                opened = true

            } catch (e: CancellationException) {
                throw e
            } catch (e: android.content.ActivityNotFoundException) {
                Toast.makeText(
                    activity,
                    "No PDF viewer installed",
                    Toast.LENGTH_LONG
                ).show()
            } catch (e: Exception) {
                Toast.makeText(
                    activity,
                    e.message ?: "Failed to open certificate",
                    Toast.LENGTH_LONG
                ).show()
            } finally {
                if (!opened) {
                    temporaryFile?.delete()
                }

                opening.remove(activity)
            }
        }
    }

    suspend fun generateThumbnail(
        context: Context,
        pdfUrl: String?,
        token: String
    ): Bitmap = withDownloadedPdf(
        context,
        pdfUrl,
        token
    ) { file ->
        val descriptor = ParcelFileDescriptor.open(
            file,
            ParcelFileDescriptor.MODE_READ_ONLY
        )

        val renderer = try {
            PdfRenderer(descriptor)
        } catch (e: Exception) {
            descriptor.close()
            throw e
        }

        renderer.use { pdf ->
            check(pdf.pageCount > 0) {
                "Certificate has no pages"
            }

            pdf.openPage(0).use { page ->
                val scale = 1200f /
                    maxOf(page.width, page.height)

                val width = maxOf(
                    1,
                    (page.width * scale).toInt()
                )

                val height = maxOf(
                    1,
                    (page.height * scale).toInt()
                )

                val bitmap = Bitmap.createBitmap(
                    width,
                    height,
                    Bitmap.Config.ARGB_8888
                )

                try {
                    bitmap.eraseColor(Color.WHITE)

                    page.render(
                        bitmap,
                        null,
                        null,
                        PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY
                    )

                    bitmap
                } catch (e: Exception) {
                    bitmap.recycle()
                    throw e
                }
            }
        }
    }

    suspend fun saveToUri(
        context: Context,
        pdfUrl: String?,
        destination: Uri,
        getToken: () -> String?
    ) {
        var saved = false

        try {
            val token = getToken()

            check(!token.isNullOrBlank()) {
                "Please sign in again"
            }

            withDownloadedPdf(
                context,
                pdfUrl,
                token
            ) { file ->
                check(getToken() == token) {
                    "Session changed. Please sign in again."
                }

                val stream = context.contentResolver
                    .openOutputStream(destination, "w")
                    ?: error("Cannot save certificate")

                stream.use { output ->
                    file.inputStream().use { input ->
                        val buffer = ByteArray(8192)

                        while (true) {
                            currentCoroutineContext()
                                .ensureActive()

                            val count = input.read(buffer)

                            if (count == -1) break

                            check(getToken() == token) {
                                "Session changed"
                            }

                            output.write(buffer, 0, count)
                        }

                        output.flush()
                    }
                }

                check(getToken() == token) {
                    "Session changed"
                }

                saved = true
            }

        } finally {
            if (!saved) {
                discardDestination(context, destination)
            }
        }
    }

    suspend fun discardDestination(
        context: Context,
        destination: Uri
    ) = withContext(
        NonCancellable + Dispatchers.IO
    ) {
        runCatching {
            DocumentsContract.deleteDocument(
                context.contentResolver,
                destination
            )
        }

        Unit
    }

    private suspend fun <T> withDownloadedPdf(
        context: Context,
        pdfUrl: String?,
        token: String,
        action: suspend (File) -> T
    ): T = withContext(Dispatchers.IO) {

        check(token.isNotBlank()) {
            "Please sign in again"
        }

        check(pdfUrl == PDF_PATH) {
            "Certificate PDF unavailable"
        }

        val directory = File(
            context.cacheDir,
            "student_certificates"
        )

        check(directory.isDirectory || directory.mkdirs())

        val temporaryFile = File.createTempFile(
            "certificate-preview-",
            ".pdf",
            directory
        )

        try {
            download(token, temporaryFile)

            currentCoroutineContext().ensureActive()

            action(temporaryFile)
        } finally {
            temporaryFile.delete()
        }
    }

    private suspend fun download(
        token: String,
        target: File
    ) = withContext(Dispatchers.IO) {

        val url = URL(ApiClient.resolveUrl(PDF_PATH))

        val connection =
            url.openConnection() as HttpURLConnection

        try {
            connection.requestMethod = "GET"
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.instanceFollowRedirects = false
            connection.useCaches = false

            connection.setRequestProperty(
                "Authorization",
                "Bearer " + token
            )

            connection.setRequestProperty(
                "Accept",
                "application/pdf"
            )

            when (val status = connection.responseCode) {
                HttpURLConnection.HTTP_OK -> Unit

                401 -> error("Session expired. Please sign in again.")

                403 -> error("Claim your certificate first.")

                else -> error("Certificate download failed (HTTP " + status + ")")
            }

            val contentType = connection.contentType
                ?.substringBefore(";")
                ?.trim()

            check(
                contentType.equals(
                    "application/pdf",
                    ignoreCase = true
                )
            ) {
                "Invalid certificate file type"
            }

            check(connection.contentLengthLong <= MAX_FILE_SIZE) {
                "Certificate PDF is too large"
            }

            connection.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    var total = 0L

                    while (true) {
                        currentCoroutineContext().ensureActive()

                        val count = input.read(buffer)

                        if (count == -1) break

                        total += count

                        check(total <= MAX_FILE_SIZE) {
                            "Certificate PDF is too large"
                        }

                        output.write(buffer, 0, count)
                    }
                }
            }

            check(target.length() >= 5) {
                "Certificate PDF is empty or incomplete"
            }

            val header = ByteArray(5)

            java.io.DataInputStream(
                target.inputStream()
            ).use {
                it.readFully(header)
            }

            check(String(header, Charsets.US_ASCII) == "%PDF-") {
                "Invalid certificate PDF"
            }

        } finally {
            connection.disconnect()
        }
    }
}
