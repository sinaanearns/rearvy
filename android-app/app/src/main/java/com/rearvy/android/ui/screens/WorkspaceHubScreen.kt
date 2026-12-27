package com.rearvy.android.ui.screens

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Key
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.ui.RearvyKeyboardSettings
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.WorkspaceHubUiState
import com.rearvy.android.viewmodel.WorkspaceHubViewModel

enum class HubSection(val label: String) {
    APPS("Apps"),
    AUTOMATIONS("Automations"),
    INSIGHTS("Insights"),
    SETTINGS("Settings"),
    API_KEYS("API key")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceHubScreen(
    appState: AppUiState,
    hubState: WorkspaceHubUiState,
    hubViewModel: WorkspaceHubViewModel,
    section: HubSection,
    onSetOverlayEnabled: (Boolean) -> Unit = {}
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var showAutomationDialog by remember { mutableStateOf(false) }
    var refreshAppsOnResume by rememberSaveable { mutableStateOf(false) }

    val overlayRunning by MariaOverlayService.isRunning.collectAsState()
    var overlayPermissionGranted by remember { mutableStateOf(Settings.canDrawOverlays(context)) }

    DisposableEffect(lifecycleOwner, section, hubViewModel) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                overlayPermissionGranted = Settings.canDrawOverlays(context)
                if (section == HubSection.APPS && refreshAppsOnResume) {
                    refreshAppsOnResume = false
                    hubViewModel.refreshSection(HubSection.APPS)
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    LaunchedEffect(section) {
        hubViewModel.refreshSection(section)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(RearvyColors.Background)
    ) {
        hubState.errorMessage?.let { err ->
            Surface(
                color = RearvyColors.RedCritical.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, RearvyColors.RedCritical.copy(alpha = 0.45f)),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp)
            ) {
                Row(modifier = Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(err, color = Color(0xFFFCA5A5), fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { hubViewModel.clearNotices() }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = null, tint = Color(0xFFFCA5A5), modifier = Modifier.size(14.dp))
                    }
                }
            }
        }

        hubState.statusMessage?.let { note ->
            Surface(
                color = RearvyColors.EmeraldHealthy.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, RearvyColors.EmeraldHealthy.copy(alpha = 0.45f)),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp)
            ) {
                Row(modifier = Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(note, color = RearvyColors.EmeraldHealthy, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { hubViewModel.clearNotices() }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = null, tint = RearvyColors.EmeraldHealthy, modifier = Modifier.size(14.dp))
                    }
                }
            }
        }

        when (section) {
            HubSection.APPS -> WorkspaceAppsScreen(
                state = hubState,
                baseUrl = appState.baseUrl,
                onRefresh = { hubViewModel.refreshSection(HubSection.APPS) },
                onManageAccounts = { provider ->
                    runCatching {
                        CustomTabsIntent.Builder().build().launchUrl(
                            context,
                            workspaceAccountsUri(appState.baseUrl, provider)
                        )
                        refreshAppsOnResume = true
                    }.onFailure {
                        Toast.makeText(context, "Could not open account settings.", Toast.LENGTH_SHORT).show()
                    }
                },
                onOpenSite = { url ->
                    runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url)) }
                },
                onDeleteSite = hubViewModel::deleteWebApiSite
            )

            HubSection.AUTOMATIONS -> {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Automations", fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                            Button(
                                onClick = { showAutomationDialog = true },
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                colors = ButtonDefaults.buttonColors(containerColor = RearvyColors.TextPrimary, contentColor = RearvyColors.AuthInk)
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(4.dp))
                                Text("New automation", fontSize = 12.sp, fontWeight = FontWeight.Medium)
                            }
                        }
                    }
                    val all = hubState.automations + hubState.flows
                    items(all, key = { it.id }) { auto ->
                        RearvySurfaceCard {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(auto.name, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.weight(1f))
                                Text(auto.status.uppercase(), color = RearvyColors.TextMuted, fontSize = 11.sp)
                            }
                            (auto.instruction ?: auto.description)?.takeIf { it.isNotBlank() }?.let {
                                Spacer(Modifier.height(4.dp))
                                Text(it, color = RearvyColors.TextMuted, fontSize = 12.sp)
                            }
                            if (auto.schedule == "manual") {
                                TextButton(enabled = !hubState.isLoading, onClick = { hubViewModel.runAutomation(auto.id) }) {
                                    Text("Run now")
                                }
                                auto.result?.let { Text(it, color = RearvyColors.TextPrimary, fontSize = 13.sp) }
                            }
                        }
                    }
                }
            }

            HubSection.INSIGHTS -> {
                val ins = hubState.insights
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item {
                        Text("Insights", fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                    }
                    item {
                        RearvySurfaceCard {
                            Text(ins?.profile?.name ?: "Business Overview", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(6.dp))
                            ins?.revenueDisplay?.let {
                                Text("Revenue: $it", color = RearvyColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                            }
                            ins?.ordersCount?.let {
                                Text("Orders: $it", color = RearvyColors.TextSecondary, fontSize = 13.sp)
                            }
                            ins?.summary?.let {
                                Spacer(Modifier.height(6.dp))
                                Text(it, color = RearvyColors.TextMuted, fontSize = 13.sp)
                            }
                            if (ins == null && hubState.isLoading) {
                                Text("Loading insights...", color = RearvyColors.TextMuted, fontSize = 12.sp)
                            }
                        }
                    }
                    ins?.connected?.let { providers ->
                        items(providers) { p ->
                            RearvySurfaceCard {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(p.provider, fontWeight = FontWeight.Medium)
                                    Text(p.status.uppercase(), color = RearvyColors.EmeraldHealthy, fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }

            HubSection.SETTINGS -> {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    item { Text("Settings", fontSize = 20.sp, fontWeight = FontWeight.SemiBold) }
                    item {
                        RearvySurfaceCard {
                            Text("Maria Device Notch", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                            Spacer(Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = {
                                        onSetOverlayEnabled(true)
                                        if (!Settings.canDrawOverlays(context)) {
                                            context.startActivity(Intent(
                                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                                Uri.parse("package:${context.packageName}")
                                            ))
                                        } else {
                                            ContextCompat.startForegroundService(
                                                context,
                                                Intent(context, MariaOverlayService::class.java).apply {
                                                    action = MariaOverlayService.ACTION_EXPAND
                                                }
                                            )
                                        }
                                    },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = RearvyColors.TextPrimary,
                                        contentColor = RearvyColors.AuthInk
                                    )
                                ) {
                                    Text(if (overlayRunning && overlayPermissionGranted) "Expand Notch" else "Enable Notch", fontSize = 12.sp)
                                }
                                OutlinedButton(
                                    onClick = {
                                        runCatching { context.startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)) }
                                            .recoverCatching {
                                                context.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
                                            }
                                    },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                                ) {
                                    Text("Set Default Assist", fontSize = 12.sp)
                                }
                            }
                            OutlinedButton(
                                onClick = { runCatching { context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) } },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Media access for notch", fontSize = 12.sp)
                            }
                            Text(
                                "Enable Rearvy notch media in Android’s Notification access settings to show and control music and video.",
                                color = RearvyColors.TextMuted,
                                fontSize = 12.sp
                            )
                            Spacer(Modifier.height(8.dp))
                            RearvyKeyboardSettings()
                        }
                    }
                }
            }
            HubSection.API_KEYS -> {
                var newKeyLabel by remember { mutableStateOf("") }
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp)
                ) {
                    item {
                        RearvySurfaceCard {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("API keys & credits", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                                Text(
                                    hubState.developerCredits?.available_display ?: "Active",
                                    color = RearvyColors.EmeraldHealthy,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                OutlinedTextField(
                                    value = newKeyLabel,
                                    onValueChange = { newKeyLabel = it },
                                    label = { Text("New API key label") },
                                    singleLine = true,
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                    colors = rearvyTextFieldColors()
                                )
                                IconButton(onClick = {
                                    hubViewModel.createDeveloperKey(newKeyLabel)
                                    newKeyLabel = ""
                                }) {
                                    Icon(Icons.Default.Key, contentDescription = "Generate Key", tint = RearvyColors.TextPrimary)
                                }
                            }
                            hubState.newlyCreatedApiKey?.let { raw ->
                                Spacer(Modifier.height(6.dp))
                                Text("Secret (copy now): $raw", color = RearvyColors.AmberWarning, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                            }
                            hubState.developerKeys.forEach { k ->
                                Text("• ${k.label} (${k.prefix ?: "rk_..."})", color = RearvyColors.TextMuted, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAutomationDialog) {
        var name by remember { mutableStateOf("") }
        var instruction by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAutomationDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Create automation") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name") }, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    OutlinedTextField(value = instruction, onValueChange = { instruction = it }, label = { Text("Text instruction (run on demand)") }, minLines = 3, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        hubViewModel.createAutomation(name, instruction)
                        showAutomationDialog = false
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Create") }
            },
            dismissButton = {
                TextButton(onClick = { showAutomationDialog = false }) { Text("Cancel") }
            }
        )
    }
}
