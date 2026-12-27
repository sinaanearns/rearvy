package com.rearvy.android.ui.screens

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rearvy.android.R
import com.rearvy.android.data.model.ClaudeConnection
import com.rearvy.android.data.model.RearvyModelsCatalog
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.theme.RearvyColors

@Composable
internal fun ChatModelPicker(
    selectedModel: String,
    freeAllowance: Boolean,
    claude: ClaudeConnection?,
    checkingClaude: Boolean,
    browserError: String?,
    thinkingMode: Boolean,
    onSelect: (String) -> Unit,
    onManageClaude: () -> Unit,
    onOpenProvider: (String) -> Unit,
    onToggleThinking: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        PickerHeading("AVAILABLE MODELS")
        RearvyModelsCatalog.models.forEach { option ->
            ModelCard(
                label = option.label,
                description = option.description,
                logo = R.drawable.rearvy_logo,
                badge = if (freeAllowance) "Free" else "Official",
                selected = option.id == selectedModel,
                onClick = { onSelect(option.id) }
            )
        }

        PickerHeading("PROVIDER ACCOUNTS")
        val claudeLinked = claude?.linked == true
        val canManageClaude = claude?.available == true && claude.canManage
        ModelCard(
            label = "Claude",
            description = when {
                claudeLinked -> "Text chat billed to your linked Claude organization"
                checkingClaude -> "Checking connection…"
                canManageClaude -> "Link your Claude organization"
                else -> "Open Claude in your browser · Separate sign-in"
            },
            logo = R.drawable.model_logo_claude,
            badge = if (claudeLinked) "Linked" else null,
            selected = selectedModel == RearvyModelsCatalog.LINKED_CLAUDE,
            onClick = when {
                claudeLinked -> { { onSelect(RearvyModelsCatalog.LINKED_CLAUDE) } }
                canManageClaude -> onManageClaude
                checkingClaude -> null
                else -> { { onOpenProvider("https://claude.ai/") } }
            }
        )
        if (claudeLinked && canManageClaude) {
            TextButton(onClick = onManageClaude) { Text("Manage Claude connection") }
        }
        browserError?.let { Text(it, color = RearvyColors.TextSecondary, fontSize = 12.sp) }
        ModelCard(
            label = "ChatGPT",
            description = "Open ChatGPT in your browser · Separate sign-in",
            onClick = { onOpenProvider("https://chatgpt.com/") },
            logo = R.drawable.model_logo_chatgpt,
            lightLogoTile = true
        )

        HorizontalDivider(color = RearvyColors.BorderSubtle, modifier = Modifier.padding(vertical = 4.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Extended Thinking", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                Text("Deeper multi-step reasoning before acting", color = RearvyColors.TextMuted, fontSize = 11.sp)
            }
            OutlinedButton(
                onClick = onToggleThinking,
                enabled = selectedModel != RearvyModelsCatalog.LINKED_CLAUDE,
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                border = BorderStroke(1.dp, RearvyColors.BorderInput)
            ) {
                Text(if (thinkingMode) "On" else "Off", fontSize = 12.sp)
            }
        }
        Spacer(Modifier.height(18.dp))
    }
}

@Composable
private fun PickerHeading(text: String) {
    Text(text, color = RearvyColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp)
}

@Composable
private fun ModelCard(
    label: String,
    description: String,
    @DrawableRes logo: Int,
    lightLogoTile: Boolean = false,
    badge: String? = null,
    selected: Boolean = false,
    onClick: (() -> Unit)? = null
) {
    RearvySurfaceCard(
        modifier = Modifier.fillMaxWidth().semantics { if (onClick != null) this.selected = selected },
        borderColor = if (selected) RearvyColors.TextPrimary.copy(alpha = 0.4f) else RearvyColors.BorderSubtle,
        containerColor = if (selected) RearvyColors.SidebarAccent else RearvyColors.Card,
        onClick = onClick
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier.size(32.dp).clip(RoundedCornerShape(7.dp))
                    .background(if (lightLogoTile) RearvyColors.TextPrimary else RearvyColors.SidebarAccent),
                contentAlignment = Alignment.Center
            ) {
                Image(painterResource(logo), contentDescription = null, modifier = Modifier.size(24.dp))
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(label, modifier = Modifier.weight(1f, fill = false), fontWeight = FontWeight.Medium, fontSize = 13.sp)
                    badge?.let {
                        Text(
                            it,
                            color = RearvyColors.TextPrimary,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.clip(RoundedCornerShape(4.dp))
                                .background(RearvyColors.TextPrimary.copy(alpha = 0.14f))
                                .padding(horizontal = 5.dp, vertical = 1.dp)
                        )
                    }
                }
                Text(description, color = RearvyColors.TextMuted, fontSize = 11.sp)
            }
            if (selected) {
                Text("✓", modifier = Modifier.width(14.dp), fontSize = 14.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}
