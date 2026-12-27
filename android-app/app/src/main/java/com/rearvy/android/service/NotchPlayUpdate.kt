package com.rearvy.android.service

import android.content.Context
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal class NotchPlayUpdate(context: Context) {
    data class Activity(val status: Int, val percent: Int? = null, val available: Boolean = false)

    private val manager = AppUpdateManagerFactory.create(context.applicationContext)
    private val current = MutableStateFlow<Activity?>(null)
    val activity = current.asStateFlow()
    private var requesting = false

    init {
        manager.registerListener { update ->
            publish(update.installStatus(), update.bytesDownloaded(), update.totalBytesToDownload())
        }
    }

    fun refresh() {
        manager.appUpdateInfo.addOnSuccessListener {
            publish(it.installStatus(), it.bytesDownloaded(), it.totalBytesToDownload())
            if (current.value == null && it.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE &&
                it.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)
            ) {
                current.value = Activity(InstallStatus.UNKNOWN, available = true)
            }
        }
    }

    fun request(launcher: ActivityResultLauncher<IntentSenderRequest>, report: (String) -> Unit) {
        if (requesting) return
        requesting = true
        manager.appUpdateInfo.addOnSuccessListener { info ->
            requesting = false
            if (info.installStatus() == InstallStatus.DOWNLOADED) {
                publish(InstallStatus.DOWNLOADED)
                report("Update ready. Tap Restart to update.")
                return@addOnSuccessListener
            }
            if (info.installStatus() in setOf(InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING)) {
                publish(info.installStatus(), info.bytesDownloaded(), info.totalBytesToDownload())
                report("Update in progress")
                return@addOnSuccessListener
            }
            if (info.updateAvailability() != UpdateAvailability.UPDATE_AVAILABLE ||
                !info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)) {
                report("No in-app update available")
                return@addOnSuccessListener
            }
            val started = runCatching {
                manager.startUpdateFlowForResult(info, launcher, AppUpdateOptions.defaultOptions(AppUpdateType.FLEXIBLE))
            }.getOrDefault(false)
            if (!started) report("Could not open the Google Play update")
        }.addOnFailureListener {
            requesting = false
            report("Google Play could not check for an update")
        }
    }

    fun complete(report: (String) -> Unit) {
        if (current.value?.status != InstallStatus.DOWNLOADED) return
        manager.completeUpdate().addOnFailureListener { report("Could not install the update") }
    }

    private fun publish(status: Int, downloaded: Long = 0, total: Long = 0) {
        current.value = when (status) {
            InstallStatus.PENDING, InstallStatus.DOWNLOADED, InstallStatus.INSTALLING, InstallStatus.FAILED -> Activity(status)
            InstallStatus.DOWNLOADING -> Activity(status, notchUpdatePercent(downloaded, total))
            else -> null
        }
    }
}

internal fun notchUpdatePercent(downloaded: Long, total: Long): Int? =
    if (total > 0 && downloaded in 0..total) (downloaded.toDouble() / total * 100).toInt() else null
