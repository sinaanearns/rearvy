package com.rearvy.android.ui.screens

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.PauseCircle
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rearvy.android.data.model.Coworker
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.components.WorkerPulseAvatar
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.WorkersUiState
import com.rearvy.android.viewmodel.WorkersViewModel

@Composable
fun WorkersScreen(
    workersState: WorkersUiState,
    workersViewModel: WorkersViewModel
) {
    val context = LocalContext.current
    var activeTab by remember { mutableIntStateOf(0) }
    var showHireDialog by remember { mutableStateOf(false) }
    var showMissionDialog by remember { mutableStateOf(false) }
    var showTaskDialog by remember { mutableStateOf(false) }
    var showCloudDialog by remember { mutableStateOf(false) }
    var instructTarget by remember { mutableStateOf<Coworker?>(null) }

    LaunchedEffect(Unit) {
        workersViewModel.refreshAll()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(RearvyColors.Background)
    ) {
        // Header matching SlaveWorkspace & COWORKER_LABEL.plural ("Employees")
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "Employees",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = RearvyColors.TextPrimary
                )
                val employeeCount = if (workersState.coworkers.size == 1) "1 employee" else "${workersState.coworkers.size} employees"
                Text(
                    text = when {
                        workersState.isLoading -> "Loading employees..."
                        !workersState.rosterAvailable -> "Employee list unavailable"
                        !workersState.missionsAvailable -> "$employeeCount · approvals unavailable"
                        else -> "$employeeCount · ${workersState.actionRequests.size} waiting for approval"
                    },
                    color = RearvyColors.TextMuted,
                    fontSize = 12.sp
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(
                    onClick = { workersViewModel.triggerKillSwitch(!workersState.canResume) },
                    enabled = !workersState.canResume || !workersState.isBusy,
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    border = BorderStroke(1.dp, RearvyColors.RedCritical.copy(alpha = 0.55f)),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Icon(if (workersState.canResume) Icons.Default.PlayArrow else Icons.Default.PauseCircle, contentDescription = null, tint = RearvyColors.RedCritical, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.size(4.dp))
                    Text(if (workersState.canResume) "Resume All" else "Pause All", color = RearvyColors.RedCritical, fontSize = 11.sp)
                }
                IconButton(onClick = { workersViewModel.refreshAll() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = RearvyColors.TextPrimary)
                }
            }
        }

        // Compact 8.dp workspace tabs matching WorkspaceModeToggle style
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp)
                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                .background(RearvyColors.Muted.copy(alpha = 0.50f))
                .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf("Roster", "Missions", "Runs", "Computer").forEachIndexed { idx, label ->
                val selected = activeTab == idx
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (selected) RearvyColors.Background else Color.Transparent)
                        .clickable { activeTab = idx }
                        .padding(vertical = 7.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label,
                        color = if (selected) RearvyColors.TextPrimary else RearvyColors.TextMuted,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp
                    )
                }
            }
        }

        Spacer(Modifier.height(8.dp))

        // Notices
        workersState.errorMessage?.let { err ->
            Surface(
                color = RearvyColors.RedCritical.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, RearvyColors.RedCritical.copy(alpha = 0.45f)),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp)
            ) {
                Row(modifier = Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(err, color = Color(0xFFFCA5A5), fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { workersViewModel.clearNotices() }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = null, tint = Color(0xFFFCA5A5), modifier = Modifier.size(14.dp))
                    }
                }
            }
        }

        workersState.statusMessage?.let { note ->
            Surface(
                color = RearvyColors.EmeraldHealthy.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, RearvyColors.EmeraldHealthy.copy(alpha = 0.45f)),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp)
            ) {
                Row(modifier = Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(note, color = RearvyColors.EmeraldHealthy, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { workersViewModel.clearNotices() }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = null, tint = RearvyColors.EmeraldHealthy, modifier = Modifier.size(14.dp))
                    }
                }
            }
        }

        if (workersState.isLoading && workersState.coworkers.isEmpty() && workersState.missions.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = RearvyColors.TextPrimary)
            }
        } else {
            when (activeTab) {
                0 -> {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        item {
                            Button(
                                onClick = { showHireDialog = true },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = RearvyColors.TextPrimary,
                                    contentColor = RearvyColors.AuthInk
                                )
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("Add an employee", fontWeight = FontWeight.Medium)
                            }
                        }

                        if (workersState.rosterAvailable && workersState.coworkers.isEmpty()) {
                            item {
                                RearvySurfaceCard {
                                    Text(
                                        text = "No employees yet. Add an autonomous worker for research, outreach, browser execution, or operations.",
                                        color = RearvyColors.TextMuted,
                                        fontSize = 13.sp
                                    )
                                }
                            }
                        } else {
                            items(workersState.coworkers, key = { it.id }) { worker ->
                                val working = worker.status.lowercase() in setOf("working", "running", "active", "busy")
                                RearvySurfaceCard {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                                    ) {
                                        WorkerPulseAvatar(name = worker.name, isWorking = working)
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(worker.name, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                                            worker.role?.takeIf { it.isNotBlank() }?.let {
                                                Text(it, color = RearvyColors.TextMuted, fontSize = 12.sp)
                                            }
                                            Text(
                                                text = if (working) "Working" else worker.status.replaceFirstChar { it.uppercase() },
                                                color = if (working) RearvyColors.SkyBlue else RearvyColors.TextMuted,
                                                fontSize = 11.sp
                                            )
                                        }
                                        OutlinedButton(
                                            onClick = { instructTarget = worker },
                                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                            border = BorderStroke(1.dp, RearvyColors.BorderInput),
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                        ) {
                                            Text("Message", color = RearvyColors.TextPrimary, fontSize = 12.sp)
                                        }
                                    }
                                    if (worker.abilities.isNotEmpty()) {
                                        Spacer(Modifier.height(8.dp))
                                        Text(
                                            text = worker.abilities.joinToString(" · "),
                                            color = RearvyColors.TextMuted,
                                            fontSize = 11.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                1 -> {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        item {
                            Button(
                                onClick = { showMissionDialog = true },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = RearvyColors.TextPrimary,
                                    contentColor = RearvyColors.AuthInk
                                )
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("New mission", fontWeight = FontWeight.Medium)
                            }
                        }

                        if (workersState.actionRequests.isNotEmpty()) {
                            item {
                                Text(
                                    "WAITING FOR APPROVAL",
                                    color = RearvyColors.AmberWarning,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            items(workersState.actionRequests, key = { it.id }) { req ->
                                RearvySurfaceCard(borderColor = RearvyColors.AmberWarning.copy(alpha = 0.6f)) {
                                    Text(req.title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                                    if (req.summary.isNotBlank()) {
                                        Spacer(Modifier.height(4.dp))
                                        Text(req.summary, color = RearvyColors.TextMuted, fontSize = 12.sp)
                                    }
                                    Spacer(Modifier.height(8.dp))
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(
                                            onClick = { workersViewModel.reviewActionRequest(req, true) },
                                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                            colors = ButtonDefaults.buttonColors(
                                                containerColor = RearvyColors.TextPrimary,
                                                contentColor = RearvyColors.AuthInk
                                            )
                                        ) {
                                            Text("Approve", fontSize = 12.sp)
                                        }
                                        OutlinedButton(
                                            onClick = { workersViewModel.reviewActionRequest(req, false) },
                                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                            border = BorderStroke(1.dp, RearvyColors.RedCritical.copy(alpha = 0.6f))
                                        ) {
                                            Text("Reject", color = RearvyColors.RedCritical, fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }

                        items(workersState.missions, key = { it.id }) { mission ->
                            RearvySurfaceCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(mission.title.ifBlank { "Mission" }, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                                        Text(mission.goal, color = RearvyColors.TextMuted, fontSize = 12.sp, maxLines = 3)
                                        Spacer(Modifier.height(4.dp))
                                        Text(
                                            text = mission.status.replaceFirstChar { it.uppercase() },
                                            color = RearvyColors.TextSecondary,
                                            fontSize = 11.sp
                                        )
                                    }
                                    IconButton(onClick = { workersViewModel.runMissionNow(mission) }) {
                                        Icon(Icons.Default.PlayArrow, contentDescription = "Run cycle", tint = RearvyColors.TextPrimary)
                                    }
                                }
                            }
                        }
                    }
                }

                2 -> {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        item {
                            OutlinedButton(
                                onClick = { showTaskDialog = true },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                border = BorderStroke(1.dp, RearvyColors.BorderInput)
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp), tint = RearvyColors.TextPrimary)
                                Spacer(Modifier.size(6.dp))
                                Text("Queue work task", color = RearvyColors.TextPrimary)
                            }
                        }

                        item {
                            Text("RECENT RUNS", color = RearvyColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }

                        items(workersState.runs, key = { it.id }) { run ->
                            RearvySurfaceCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(run.task?.ifBlank { run.source } ?: run.source, fontWeight = FontWeight.Medium, fontSize = 13.sp, modifier = Modifier.weight(1f))
                                    Text(run.status.uppercase(), color = RearvyColors.TextMuted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                                }
                                run.summary?.takeIf { it.isNotBlank() }?.let {
                                    Spacer(Modifier.height(4.dp))
                                    Text(it, color = RearvyColors.TextMuted, fontSize = 12.sp)
                                }
                            }
                        }

                        if (workersState.tasks.isNotEmpty()) {
                            item {
                                Spacer(Modifier.height(6.dp))
                                Text("TASK QUEUE", color = RearvyColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            }
                            items(workersState.tasks, key = { it.id }) { task ->
                                RearvySurfaceCard {
                                    Text(task.title, fontWeight = FontWeight.Medium, fontSize = 13.sp)
                                    task.detail?.let {
                                        Text(it, color = RearvyColors.TextMuted, fontSize = 12.sp)
                                    }
                                    Text(task.status.uppercase(), color = RearvyColors.TextMuted, fontSize = 10.sp)
                                }
                            }
                        }
                    }
                }

                else -> {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        item {
                            Button(
                                enabled = workersState.pairingStatus?.cloudAvailable == true,
                                onClick = { showCloudDialog = true },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = RearvyColors.TextPrimary,
                                    contentColor = RearvyColors.AuthInk
                                )
                            ) {
                                Text(if (workersState.pairingStatus?.cloudAvailable == false) "Cloud computer unavailable" else "Start cloud computer session", fontWeight = FontWeight.Medium)
                            }
                        }

                        items(workersState.cloudSessions, key = { it.id }) { session ->
                            RearvySurfaceCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(session.task ?: "Cloud Browser Session", fontWeight = FontWeight.Medium, fontSize = 14.sp)
                                        Text(
                                            "${session.status} · ${session.provider ?: "cloud"}",
                                            color = RearvyColors.TextMuted,
                                            fontSize = 12.sp
                                        )
                                    }
                                    session.liveUrl?.let { url ->
                                        IconButton(onClick = {
                                            runCatching {
                                                CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url))
                                            }
                                        }) {
                                            Icon(Icons.Default.OpenInBrowser, contentDescription = "Open Live", tint = RearvyColors.TextPrimary)
                                        }
                                    }
                                }
                            }
                        }

                        item {
                            HorizontalDivider(color = RearvyColors.BorderSubtle, modifier = Modifier.padding(vertical = 6.dp))
                            Text("DESKTOP PAIRING", color = RearvyColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }

                        item {
                            RearvySurfaceCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Icon(Icons.Default.Computer, contentDescription = null, tint = RearvyColors.TextPrimary)
                                        Text(
                                            text = when {
                                                workersState.pairingStatus?.localRuntime == true -> "Desktop paired"
                                                workersState.pairingStatus?.devices?.any { it.status == "online" } == true -> "Desktop online"
                                                workersState.pairingStatus?.pairingAvailable == false -> "Desktop pairing unavailable"
                                                else -> "Pair desktop"
                                            },
                                            fontWeight = FontWeight.Medium,
                                            fontSize = 14.sp
                                        )
                                    }
                                    OutlinedButton(
                                        enabled = !workersState.isBusy && workersState.pairingStatus?.pairingAvailable == true,
                                        onClick = { workersViewModel.createDesktopPairingToken() },
                                        shape = RoundedCornerShape(RearvyColors.RadiusMd)
                                    ) {
                                        Text("New link", color = RearvyColors.TextPrimary, fontSize = 12.sp)
                                    }
                                }
                                OutlinedButton(
                                    enabled = !workersState.isBusy && workersState.pairingStatus?.pairingAvailable == true,
                                    onClick = { workersViewModel.createDesktopPairingToken(research = true) },
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                                ) { Text("Pair for research") }
                                Text("For one hour your desktop can receive ChatGPT research requests and retry unavailable flight prices. This replaces the current link.",
                                    color = RearvyColors.TextMuted, fontSize = 12.sp)
                                workersState.generatedPairingToken?.let { code ->
                                    Spacer(Modifier.height(8.dp))
                                    if (code.startsWith("https://rearvy-chat.sinaan030.workers.dev/pair#")) {
                                        Text("Open on your desktop within 5 minutes. Presence only. Refresh to check status.",
                                            color = RearvyColors.TextMuted, fontSize = 12.sp)
                                        OutlinedButton(onClick = {
                                            val send = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                                                type = "text/plain"
                                                putExtra(android.content.Intent.EXTRA_TEXT, code)
                                            }
                                            context.startActivity(android.content.Intent.createChooser(send, "Send to your desktop"))
                                        }) { Text("Share private link") }
                                    } else if (code.startsWith("rearvy-research:")) {
                                        Text("Paste this private code only into your own Rearvy desktop research helper within 5 minutes.",
                                            color = RearvyColors.TextMuted, fontSize = 12.sp)
                                        androidx.compose.foundation.text.selection.SelectionContainer {
                                            Text(code, fontFamily = FontFamily.Monospace, color = RearvyColors.TextPrimary, fontSize = 13.sp)
                                        }
                                    } else {
                                        Text("Pairing code: $code", fontFamily = FontFamily.Monospace,
                                            color = RearvyColors.TextPrimary, fontSize = 13.sp)
                                    }
                                }
                                workersState.pairingStatus?.devices?.forEach { dev ->
                                    Spacer(Modifier.height(6.dp))
                                    Text(
                                        text = "• ${dev.label} (${dev.platform ?: "desktop"}) — ${dev.status}",
                                        color = RearvyColors.TextMuted,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showHireDialog) {
        var name by remember { mutableStateOf("") }
        var role by remember { mutableStateOf("") }
        var instructions by remember { mutableStateOf("") }
        val selectedAbilities = remember { mutableStateListOf<String>() }

        AlertDialog(
            onDismissRequest = { showHireDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Add an employee") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name") }, singleLine = true, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    OutlinedTextField(value = role, onValueChange = { role = it }, label = { Text("Role (e.g., Investor Scout)") }, singleLine = true, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    OutlinedTextField(value = instructions, onValueChange = { instructions = it }, label = { Text("Standing instructions") }, minLines = 2, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    if (workersState.abilities.isNotEmpty()) {
                        Text("Abilities", fontSize = 12.sp, color = RearvyColors.TextMuted)
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            workersState.abilities.take(8).forEach { ab ->
                                val active = ab.id in selectedAbilities
                                FilterChip(
                                    selected = active,
                                    onClick = { if (active) selectedAbilities.remove(ab.id) else selectedAbilities.add(ab.id) },
                                    label = { Text(ab.name.ifBlank { ab.id }, fontSize = 11.sp) }
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        workersViewModel.createCoworker(name, role, instructions, selectedAbilities.toList())
                        showHireDialog = false
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Create") }
            },
            dismissButton = {
                TextButton(onClick = { showHireDialog = false }) { Text("Cancel") }
            }
        )
    }

    instructTarget?.let { worker ->
        var text by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { instructTarget = null },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Message ${worker.name}") },
            text = {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text("Task or follow-up instruction") },
                    minLines = 3,
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = rearvyTextFieldColors()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        workersViewModel.instructOrStartWorker(worker.id, text)
                        instructTarget = null
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Send") }
            },
            dismissButton = {
                TextButton(onClick = { instructTarget = null }) { Text("Cancel") }
            }
        )
    }

    if (showMissionDialog) {
        var title by remember { mutableStateOf("") }
        var goal by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showMissionDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("New mission") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Mission title") }, singleLine = true, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    OutlinedTextField(value = goal, onValueChange = { goal = it }, label = { Text("Goal & success criteria") }, minLines = 3, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        workersViewModel.createMission(title, goal)
                        showMissionDialog = false
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Launch") }
            },
            dismissButton = {
                TextButton(onClick = { showMissionDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showTaskDialog) {
        var title by remember { mutableStateOf("") }
        var detail by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showTaskDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Queue work task") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                    OutlinedTextField(value = detail, onValueChange = { detail = it }, label = { Text("Instructions") }, minLines = 2, shape = RoundedCornerShape(RearvyColors.RadiusMd), colors = rearvyTextFieldColors())
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        workersViewModel.createTask(title, detail)
                        showTaskDialog = false
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Queue") }
            },
            dismissButton = {
                TextButton(onClick = { showTaskDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showCloudDialog) {
        var task by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCloudDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Start cloud computer session") },
            text = {
                OutlinedTextField(
                    value = task,
                    onValueChange = { task = it },
                    label = { Text("Browser goal") },
                    minLines = 3,
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = rearvyTextFieldColors()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        workersViewModel.startCloudSession(task)
                        showCloudDialog = false
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Start Session") }
            },
            dismissButton = {
                TextButton(onClick = { showCloudDialog = false }) { Text("Cancel") }
            }
        )
    }
}
