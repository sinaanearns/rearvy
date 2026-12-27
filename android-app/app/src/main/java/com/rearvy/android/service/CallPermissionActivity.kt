package com.rearvy.android.service

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.ContactsContract.CommonDataKinds.Phone
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TARGET = "call_target"
private const val OWNER = "call_owner"
private const val STARTED = "call_started"

private fun requiredPermissions(target: String) = if (directCallNumber(target) != null) {
    arrayOf(Manifest.permission.CALL_PHONE)
} else {
    arrayOf(Manifest.permission.READ_CONTACTS, Manifest.permission.CALL_PHONE)
}

private fun Context.canCall(target: String) = requiredPermissions(target).all {
    ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
}

internal suspend fun matchingNumbers(context: Context, target: String): Set<String> = withContext(Dispatchers.IO) {
    val contact = contactSelector(target)
    val exact = numbersForName(context, contact.name)
    val candidates = if (exact.isEmpty() && ' ' !in contact.name) {
        numbersForName(context, "${contact.name} ${contact.name}")
    } else exact
    candidates.filterTo(mutableSetOf()) { it.endsWith(contact.suffix) }
}

private fun numbersForName(context: Context, target: String): Set<String> {
    val numbers = mutableSetOf<String>()
    context.contentResolver.query(
        Phone.CONTENT_URI, arrayOf(Phone.NUMBER, Phone.NORMALIZED_NUMBER),
        "${Phone.DISPLAY_NAME} = ? COLLATE NOCASE", arrayOf(target), null
    )?.use { cursor ->
        while (cursor.moveToNext()) {
            val raw = cursor.getString(0) ?: continue
            val number = directCallNumber(raw) ?: continue
            numbers.add(cursor.getString(1)?.let(::directCallNumber) ?: number)
        }
    }
    return numbers
}

internal suspend fun placePhoneCall(context: Context, target: String, uid: String): String {
    val app = context.applicationContext as RearvyApplication
    if (!context.canCall(target)) {
        context.startActivity(Intent(context, CallPermissionActivity::class.java)
            .putExtra(TARGET, target)
            .putExtra(OWNER, uid)
            .putExtra(STARTED, SystemClock.elapsedRealtime())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return "Allow calling access."
    }
    val number = directCallNumber(target) ?: run {
        val matches = matchingNumbers(context, target)
        if (matches.isEmpty()) return "No matching contact. What number?"
        matches.singleOrNull() ?: return "Which number? Say the name and last four digits."
    }
    if (app.container.authManager.currentUser.value?.uid != uid) return "Account changed. Try again."
    if (context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked != false) return "Unlock to call."
    context.startActivity(Intent(Intent.ACTION_CALL, Uri.fromParts("tel", number, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    return "Calling…"
}

/** Resume only the explicit call that opened the system permission sheet. */
class CallPermissionActivity : ComponentActivity() {
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val target = intent.getStringExtra(TARGET) ?: return@registerForActivityResult finish()
        val uid = intent.getStringExtra(OWNER) ?: return@registerForActivityResult finish()
        lifecycleScope.launch {
            val elapsed = SystemClock.elapsedRealtime() - intent.getLongExtra(STARTED, 0)
            val result = when {
                !canCall(target) -> "Call permission denied."
                elapsed !in 0L..60_000L -> "Call expired. Try again."
                else -> try {
                    placePhoneCall(this@CallPermissionActivity, target, uid)
                } catch (_: android.content.ActivityNotFoundException) {
                    "No calling app available."
                } catch (_: SecurityException) {
                    "Call permission denied."
                }
            }
            if (result != "Calling…") {
                android.widget.Toast.makeText(this@CallPermissionActivity, result, android.widget.Toast.LENGTH_SHORT).show()
            }
            finish()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val target = intent.getStringExtra(TARGET) ?: return finish()
        if (savedInstanceState == null) permissions.launch(requiredPermissions(target))
    }
}
