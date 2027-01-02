package com.rearvy.android.ui.screens

import android.widget.Toast
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import com.rearvy.android.RearvyApplication
import com.rearvy.android.ui.theme.RearvyColors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

@Composable
internal fun StaffingReply(id: String, confirm: ((String) -> Unit)?, reviewSaved: Boolean) {
    val context = LocalContext.current
    val api = (context.applicationContext as RearvyApplication).container.apiClient
    val scope = rememberCoroutineScope()
    var report by remember(id) { mutableStateOf<JsonObject?>(null) }
    var status by remember(id) { mutableStateOf("Checking workspace access…") }
    var page by remember(id) { mutableIntStateOf(0) }
    var download by remember(id) { mutableStateOf<JsonObject?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val request = download
        if (uri != null && request != null) scope.launch {
            try {
                api.saveStaffingFile(request, context.contentResolver, uri)
                Toast.makeText(context, "Staffing file saved", Toast.LENGTH_SHORT).show()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toast.makeText(context, "File unavailable. Check access and try again.", Toast.LENGTH_SHORT).show()
            }
        }
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(id, lifecycle) {
        lifecycle.currentStateFlow.collect { state ->
            if (!state.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) {
                report = null
                return@collect
            }
            try {
                report = api.postJson<JsonObject>("/api/manpower", buildJsonObject {
                    put("action", "result")
                    put("id", id)
                })
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                report = null
                status = "This result is unavailable. Check your access and try again."
            }
        }
    }
    val data = report
    if (data == null) {
        Text(status, color = RearvyColors.TextSecondary)
        return
    }
    val rows = data["grid"]?.jsonArray.orEmpty()
    val files = data["files"]?.jsonArray.orEmpty()
    val text = data.getValue("text").jsonPrimitive.content
    Text(if (confirm == null) text else text.substringBefore("\nReply /manpower confirm "), color = RearvyColors.TextPrimary, fontSize = 14.sp, lineHeight = 20.sp)
    rows.drop(page * 8).take(8).forEachIndexed { i, row ->
        Text(row.jsonObject.entries.joinToString("\n") { (k,v) -> "$k: "+v.jsonPrimitive.content },
            color = RearvyColors.TextPrimary, fontSize = 14.sp)
        files.getOrNull(page * 8 + i)?.let { original ->
            TextButton(onClick = {
                download = buildJsonObject { put("action","original"); put("id", original) }
                picker.launch(row.jsonObject["file"]?.jsonPrimitive?.content ?: "Document")
            }) { Text("Download original") }
        }
    }
    if (page > 0) TextButton(onClick = { page-- }) { Text("Previous rows") }
    if ((page + 1) * 8 < rows.size) TextButton(onClick = { page++ }) { Text("Next rows") }
    data["formats"]?.jsonArray.orEmpty().forEach {
        val format = it.jsonPrimitive.content
        TextButton(onClick = {
            download = buildJsonObject { put("action","download"); put("id",id); put("format",format) }
            picker.launch("Staffing.$format")
        }) { Text("Download "+format.uppercase()) }
    }
    data["connectionOrigin"]?.jsonPrimitive?.contentOrNull?.let { origin ->
        val prompt = when(data["connectMode"]?.jsonPrimitive?.contentOrNull) {
            "broker" -> "/broker"
            "checkapps" -> "/checkapps"
            else -> "/manpower connections"
        }
        if (Regex("""https://[a-zA-Z0-9.-]+""").matches(origin)) {
            TextButton(onClick = {
                val link = Uri.parse("$origin/chat/new?prompt=${Uri.encode(prompt)}")
                try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, link))
                } catch (_: android.content.ActivityNotFoundException) {
                    Toast.makeText(context, "Open Rearvy web chat to connect an account.", Toast.LENGTH_SHORT).show()
                }
            }) { Text("Connect accounts in signed-in web chat") }
        }
        if (confirm != null) TextButton(onClick = { confirm(prompt) }) { Text("Refresh connections") }
    }
    if (!reviewSaved && confirm != null && data["confirm"]?.jsonPrimitive?.booleanOrNull == true) {
        TextButton(
            modifier = Modifier.testTag("staffing-confirm-$id"),
            onClick = { confirm("/manpower confirm $id") }
        ) { Text("Confirm changes") }
    }
}
