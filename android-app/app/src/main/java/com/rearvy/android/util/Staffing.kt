package com.rearvy.android.util

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import com.rearvy.android.data.network.RearvyApiClient
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

private val staffingPattern = Regex(
    """^/(manpower|staffing)\b|\b(manpower|staffing|candidates?|vacanc(y|ies)|demand letters?|cvs?|job orders?|shift shortages?|shifts|timesheets?|deployment tracker|shift coverage|staff roster|interview shortlist|recruitment|worker placements?|(?:mark|set)\b.{1,100}\bdeployed)\b|\b(quote|quotation|invoice|roster|interview|visa|passport|shift|available)\b.*\b(workers?|electricians?|welders?|plumbers?|staff|employees?|drivers?|hours?|applicants?)\b""",
    RegexOption.IGNORE_CASE
)
private val continuation = Regex("""^(confirm|sync now|connections|policies|originals|update|mark|change|save|show|find|prepare|add|list|generate|correct|export|draft|create|check|use|assign|remove|select|schedule|bill|give|set|keep|review)\b""", RegexOption.IGNORE_CASE)
internal fun isStaffing(text: String, previous: String? = null): Boolean {
    if (Regex("""^/(checkapps|broker|industries|estate|commercial|paper|market)(?:\s|$)""", RegexOption.IGNORE_CASE).containsMatchIn(text.trim())) return true
    if (text.startsWith("/") && !text.startsWith("/manpower", true) && !text.startsWith("/staffing", true)) return false
    return staffingPattern.containsMatchIn(text) || (previous != null && continuation.containsMatchIn(text))
}

internal fun staffingResult(text: String): String? =
    Regex("""Manpower result #([a-f0-9-]{36})""", RegexOption.IGNORE_CASE).matchEntire(text.trim())?.groupValues?.get(1)

internal suspend fun runStaffing(
    context: Context,
    api: RearvyApiClient,
    prompt: String,
    previous: String?,
    files: List<Uri>,
    progress: (String) -> Unit
): String = withContext(Dispatchers.IO) {
    val id = UUID.randomUUID().toString()
    val ids = mutableListOf<String>()
    val failures = mutableListOf<Int>()
    var lastFailure: String? = null
    val resolver = context.contentResolver
    files.forEachIndexed { index, uri ->
        progress("Processing staffing file "+(index+1)+" of "+files.size)
        try {
            require(uri.scheme == "content")
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            } ?: error("File name unavailable")
            val data = checkNotNull(resolver.openInputStream(uri)).use { stream ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16384)
                while (true) {
                    val n = stream.read(buffer)
                    if (n < 0) break
                    require(output.size() + n <= 15 * 1024 * 1024) { "Choose files up to 15 MB." }
                    output.write(buffer, 0, n)
                }
                output.toByteArray()
            }
            ids.add(api.uploadStaffingFile(name, data, prompt, id))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            lastFailure = e.message
            failures.add(index + 1)
        }
    }
    require(files.isEmpty() || ids.isNotEmpty()) { lastFailure ?: "Unable to read the selected files." }
    progress("Preparing workspace reply…")
    api.postJson<JsonObject>("/api/manpower", buildJsonObject {
        put("action", "run")
        put("id", id)
        put("prompt", prompt)
        previous?.let { put("previous", it) }
        put("files", JsonArray(ids.map { JsonPrimitive(it) }))
        put("failures", JsonArray(failures.map { JsonPrimitive(it) }))
    })
    "Manpower request #$id"
}
