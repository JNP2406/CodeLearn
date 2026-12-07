package com.example.codelearn.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.example.codelearn.data.remote.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.roundToInt

object PdfThumbnailHelper {

    private const val MAX_FILE_SIZE = 10 * 1024 * 1024
    private const val THUMBNAIL_WIDTH = 800

    suspend fun generateThumbnail(
        context: Context,
        pdfUrl: String
    ): Bitmap? = withContext(Dispatchers.IO) {

        var temporaryFile: File? = null
        var connection: HttpURLConnection? = null

        try {
            val finalUrl = ApiClient.resolveUrl(pdfUrl)

            temporaryFile = File.createTempFile(
                "mentor_certificate_",
                ".pdf",
                context.cacheDir
            )

            connection = URL(finalUrl).openConnection() as HttpURLConnection
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.requestMethod = "GET"

            if (connection.responseCode != HttpURLConnection.HTTP_OK) {
                return@withContext null
            }

            if (connection.contentLengthLong > MAX_FILE_SIZE) {
                return@withContext null
            }

            connection.inputStream.use { input ->
                temporaryFile.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    var totalBytes = 0L

                    while (true) {
                        val bytesRead = input.read(buffer)

                        if (bytesRead == -1) break

                        totalBytes += bytesRead

                        if (totalBytes > MAX_FILE_SIZE) {
                            return@withContext null
                        }

                        output.write(buffer, 0, bytesRead)
                    }
                }
            }

            ParcelFileDescriptor.open(
                temporaryFile,
                ParcelFileDescriptor.MODE_READ_ONLY
            ).use { descriptor ->

                PdfRenderer(descriptor).use { renderer ->

                    if (renderer.pageCount == 0) {
                        return@withContext null
                    }

                    renderer.openPage(0).use { page ->

                        val scale = minOf(
                            THUMBNAIL_WIDTH.toFloat() / page.width,
                            THUMBNAIL_WIDTH.toFloat() / page.height
                        )

                        val width = (page.width * scale)
                            .roundToInt().coerceAtLeast(1)

                        val height = (page.height * scale)
                            .roundToInt().coerceAtLeast(1)

                        val bitmap = Bitmap.createBitmap(
                            width,
                            height,
                            Bitmap.Config.ARGB_8888
                        )

                        bitmap.eraseColor(Color.WHITE)

                        page.render(
                            bitmap,
                            null,
                            null,
                            PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY
                        )

                        bitmap
                    }
                }
            }

        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } finally {
            connection?.disconnect()
            temporaryFile?.delete()
        }
    }
}