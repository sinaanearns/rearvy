package com.rearvy.android.ui.screens

import android.net.Uri
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rearvy.android.R
import com.rearvy.android.data.model.ConnectedIntegration
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.WorkspaceHubUiState

internal enum class AccountProvider(val slug: String, val title: String, @DrawableRes val logo: Int) {
    YOUTUBE("youtube", "YouTube", R.drawable.ic_provider_youtube),
    GMAIL("gmail", "Gmail", R.drawable.ic_provider_gmail)
}

internal fun workspaceAccountsUri(baseUrl: String, provider: AccountProvider?): Uri {
    val settings = Uri.Builder().path("/settings").appendQueryParameter("tab", "accounts")
    provider?.let { settings.appendQueryParameter("connect", it.slug) }
    // Use the normal login page so a fresh browser session preserves the requested provider.
    return Uri.parse("${baseUrl.trimEnd('/')}/login").buildUpon()
        .appendQueryParameter("redirect", settings.build().toString())
        .build()
}

internal fun glimsWebUri(baseUrl: String, section: String = ""): String {
    val cleanSection = section.trim('/')
    return if (cleanSection.isEmpty()) {
        "${baseUrl.trimEnd('/')}/glims"
    } else {
        "${baseUrl.trimEnd('/')}/glims/$cleanSection"
    }
}

@Composable
internal fun WorkspaceAppsScreen(
    state: WorkspaceHubUiState,
    baseUrl: String = "https://www.rearvy.com",
    onRefresh: () -> Unit,
    onManageAccounts: (AccountProvider?) -> Unit,
    onOpenSite: (String) -> Unit,
    onDeleteSite: (String) -> Unit
) {
    val accountsByProvider = state.integrations.groupBy { it.provider }
    val otherIntegrations = state.integrations.filter { item -> AccountProvider.entries.none { it.slug == item.provider } }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item(key = "rearvy-labs:glims") {
            RearvySurfaceCard(Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Image(
                        painterResource(R.drawable.ic_provider_glims),
                        contentDescription = null,
                        modifier = Modifier.size(28.dp)
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Glims", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text(
                            "Rearvy social media · Reels, posts & Rearvy AI chat",
                            color = RearvyColors.TextMuted,
                            fontSize = 12.sp
                        )
                    }
                    TextButton(
                        onClick = { onOpenSite(glimsWebUri(baseUrl, "reels")) },
                        modifier = Modifier.semantics { contentDescription = "Open Glims Reels" }
                    ) {
                        Text("Reels", color = RearvyColors.TextMuted, fontSize = 12.sp)
                    }
                    TextButton(
                        onClick = { onOpenSite(glimsWebUri(baseUrl)) },
                        modifier = Modifier.semantics { contentDescription = "Open Glims" }
                    ) {
                        Text("Open", color = RearvyColors.TextPrimary, fontSize = 12.sp)
                    }
                }
            }
        }
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "CONNECTED",
                    modifier = Modifier.weight(1f),
                    color = RearvyColors.TextMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
                TextButton(onClick = { onManageAccounts(null) }) {
                    Text("Manage accounts", color = RearvyColors.TextPrimary, fontSize = 12.sp)
                }
                IconButton(onClick = onRefresh, enabled = !state.isLoading) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh connected apps", tint = RearvyColors.TextMuted)
                }
            }
        }
        if (state.integrations.isEmpty() && state.connectedWebsites.isEmpty() && state.webApiSites.isEmpty()) {
            item {
                if (state.errorMessage == null) {
                    Text(
                        if (state.isLoading) "Loading connected apps…" else "No connected apps yet.",
                        color = RearvyColors.TextMuted,
                        fontSize = 12.sp
                    )
                }
            }
        }

        AccountProvider.entries.forEach { provider ->
            val accounts = accountsByProvider[provider.slug].orEmpty()
            if (accounts.isNotEmpty()) {
                item(key = "provider:${provider.slug}") {
                    RearvySurfaceCard(Modifier.fillMaxWidth()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Image(painterResource(provider.logo), contentDescription = null, modifier = Modifier.size(24.dp))
                            Text(provider.title, modifier = Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                            TextButton(
                                onClick = { onManageAccounts(provider) },
                                modifier = Modifier.semantics { contentDescription = "Add ${provider.title} account" }
                            ) {
                                Text("Add account", color = RearvyColors.TextPrimary, fontSize = 12.sp)
                            }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            accounts.forEach { account -> ConnectedAccountRow(account) }
                        }
                    }
                }
            }
        }
        items(otherIntegrations, key = { "integration:${it.id}" }) { account ->
            RearvySurfaceCard(Modifier.fillMaxWidth()) {
                ConnectedAccountRow(
                    account,
                    title = when (account.provider) {
                        "google_analytics" -> "Google Analytics"
                        "shopify" -> "Shopify"
                        else -> account.provider ?: "Integration"
                    }
                )
            }
        }
        items(state.connectedWebsites, key = { "website:${it.id}" }) { site ->
            RearvySurfaceCard(Modifier.fillMaxWidth()) {
                ConnectionRow(
                    title = site.name ?: site.domain ?: "Website",
                    detail = site.domain?.takeIf { site.name != null && it != site.name },
                    status = if (site.isActive) "active" else "inactive"
                )
            }
        }
        items(state.webApiSites, key = { "web-api:${it.site}" }) { site ->
            RearvySurfaceCard(Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(site.name.ifBlank { site.site }, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text(
                            "${site.operations ?: 0} operations · ${if (site.signedIn) "Signed in" else "Learned"}",
                            color = RearvyColors.TextMuted,
                            fontSize = 12.sp
                        )
                    }
                    site.baseUrl?.let { url ->
                        IconButton(onClick = { onOpenSite(url) }) {
                            Icon(Icons.Default.OpenInBrowser, contentDescription = "Open", tint = RearvyColors.TextPrimary)
                        }
                    }
                    IconButton(onClick = { onDeleteSite(site.site) }) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = "Delete", tint = RearvyColors.TextMuted)
                    }
                }
            }
        }
    }
}

@Composable
private fun ConnectedAccountRow(account: ConnectedIntegration, title: String? = null) {
    ConnectionRow(
        title = title ?: account.accountName ?: "Connected account",
        detail = account.accountName?.takeIf { title != null },
        status = account.status
    )
}

@Composable
private fun ConnectionRow(title: String, detail: String?, status: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            detail?.let { Text(it, color = RearvyColors.TextMuted, fontSize = 12.sp) }
        }
        Text(
            status.uppercase(),
            color = if (status.equals("active", ignoreCase = true)) RearvyColors.EmeraldHealthy else RearvyColors.TextMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium
        )
    }
}
