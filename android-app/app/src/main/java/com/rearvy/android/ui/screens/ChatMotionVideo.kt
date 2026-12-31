package com.rearvy.android.ui.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@Composable
internal fun ChatMotionVideo(file: File) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    fun notice(message: String) = Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri ->
        if (uri != null) scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    file.inputStream().use { source ->
                        checkNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { source.copyTo(it) }
                    }
                }
                notice("Video saved")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notice("Could not save the video. Check available storage.")
            }
        }
    }
    Row {
        TextButton(onClick = {
            if (!file.exists()) notice("Preview expired. Generate the video again.")
            else try {
                val uri = FileProvider.getUriForFile(context, context.packageName + ".motion", file)
                context.startActivity(Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "video/mp4")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                })
            } catch (_: ActivityNotFoundException) {
                notice("No video player found. Save the MP4 to open it elsewhere.")
            }
        }) { Text("Play video") }
        TextButton(onClick = {
            if (!file.exists()) notice("Preview expired. Generate the video again.")
            else try {
                save.launch("Rearvy.mp4")
            } catch (_: ActivityNotFoundException) {
                notice("No document picker available")
            }
        }) { Text("Save MP4") }
    }
}
