package com.rearvy.android.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.rearvy.android.AppContainer
import com.rearvy.android.data.model.AutomationItem
import com.rearvy.android.data.model.ConnectedIntegration
import com.rearvy.android.data.model.ConnectedWebsite
import com.rearvy.android.data.model.CreditBalance
import com.rearvy.android.data.model.DeveloperKey
import com.rearvy.android.data.model.InsightsOverview
import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.data.model.SavedMeetingNote
import com.rearvy.android.data.model.WebApiSite
import com.rearvy.android.ui.screens.HubSection
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

data class WorkspaceHubUiState(
    val integrations: List<ConnectedIntegration> = emptyList(),
    val connectedWebsites: List<ConnectedWebsite> = emptyList(),
    val webApiSites: List<WebApiSite> = emptyList(),
    val automations: List<AutomationItem> = emptyList(),
    val flows: List<AutomationItem> = emptyList(),
    val savedMeetingNotes: List<SavedMeetingNote> = emptyList(),
    val savedMeetingNotesError: String? = null,
    val savedMeetingNotesOwner: MeetingNotesOwner? = null,
    val insights: InsightsOverview? = null,
    val developerKeys: List<DeveloperKey> = emptyList(),
    val developerCredits: CreditBalance? = null,
    val newlyCreatedApiKey: String? = null,
    val isLoading: Boolean = false,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

class WorkspaceHubViewModel(private val container: AppContainer) : ViewModel() {

    private val repository = container.repository

    private val _uiState = MutableStateFlow(WorkspaceHubUiState())
    val uiState: StateFlow<WorkspaceHubUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            combine(container.authManager.currentUser, container.configStore.baseUrl, container.meetingNotes.changes) { user, url, _ ->
                user?.let { MeetingNotesOwner(it.uid, url) }
            }.collectLatest { owner ->
                if (owner != _uiState.value.savedMeetingNotesOwner) {
                    refreshJob?.cancel()
                    _uiState.value = WorkspaceHubUiState(savedMeetingNotesOwner = owner)
                }
                if (owner != null) {
                    try {
                        val notes = container.meetingNotes.list(owner)
                        _uiState.update { it.copy(savedMeetingNotes = notes, savedMeetingNotesError = null) }
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Exception) {
                        _uiState.update { it.copy(savedMeetingNotesError = "Could not load saved meeting notes.") }
                    }
                }
            }
        }
    }

    private var refreshJob: Job? = null

    fun refreshSection(section: HubSection) {
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val jobs = mutableListOf<Job>()
            when (section) {
                HubSection.APPS -> {
                    jobs += launch {
                        repository.getConnectedIntegrations()
                            .onSuccess { res ->
                                _uiState.update {
                                    it.copy(integrations = res.integrations, connectedWebsites = res.websites)
                                }
                            }
                            .onFailure { error ->
                                if (error is CancellationException) throw error
                                _uiState.update { it.copy(errorMessage = "Could not load connected apps.") }
                            }
                    }
                    jobs += launch {
                        repository.getWebApiSites().onSuccess { sites ->
                            _uiState.update { it.copy(webApiSites = sites) }
                        }
                    }
                }
                HubSection.AUTOMATIONS -> {
                    jobs += launch {
                        repository.getAutomations().onFailure { error ->
                            if (error is CancellationException) throw error
                            _uiState.update { it.copy(errorMessage = "Could not load automations. Please try again later.") }
                        }.onSuccess { res ->
                            _uiState.update {
                                it.copy(automations = res.automations, flows = res.flows)
                            }
                        }
                    }
                }
                HubSection.INSIGHTS -> {
                    jobs += launch {
                        repository.getInsightsOverview().onFailure { error ->
                            if (error is CancellationException) throw error
                            _uiState.update { it.copy(errorMessage = "Could not load insights. Please try again later.") }
                        }.onSuccess { ov ->
                            _uiState.update { it.copy(insights = ov) }
                        }
                    }
                }
                HubSection.SETTINGS -> Unit
                HubSection.API_KEYS -> {
                    jobs += launch {
                        repository.getDeveloperKeys().onSuccess { res ->
                            _uiState.update { it.copy(developerKeys = res.keys) }
                        }
                    }
                    jobs += launch {
                        repository.getDeveloperCredits().onSuccess { res ->
                            _uiState.update { it.copy(developerCredits = res.credit_balance) }
                        }
                    }
                }
            }
            jobs.forEach { it.join() }
            _uiState.update { it.copy(isLoading = false) }
        }
    }

    fun runAutomation(id: String) {
        if (_uiState.value.isLoading) return
        val owner = _uiState.value.savedMeetingNotesOwner ?: return
        refreshJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, statusMessage = null) }
            val result = repository.runAutomation(id)
            if (_uiState.value.savedMeetingNotesOwner != owner) return@launch
            result.onSuccess { refreshSection(HubSection.AUTOMATIONS) }
                .onFailure { error ->
                    if (error is CancellationException) throw error
                    _uiState.update { it.copy(isLoading = false, errorMessage = error.message) }
                }
        }
    }

    fun createAutomation(name: String, instruction: String) {
        if (name.isBlank() || instruction.isBlank()) return
        viewModelScope.launch {
            repository.createAutomation(name.trim(), instruction.trim())
                .onSuccess {
                    _uiState.update { it.copy(statusMessage = "Automation '$name' saved.") }
                    repository.getAutomations().onSuccess { res ->
                        _uiState.update { it.copy(automations = res.automations, flows = res.flows) }
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    fun deleteWebApiSite(site: String) {
        viewModelScope.launch {
            repository.deleteWebApiSite(site)
                .onSuccess {
                    _uiState.update { cur ->
                        cur.copy(
                            webApiSites = cur.webApiSites.filterNot { it.site == site },
                            statusMessage = "Removed $site from Rearvy Auth."
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    fun createDeveloperKey(label: String) {
        if (label.isBlank()) return
        viewModelScope.launch {
            repository.createDeveloperKey(label.trim())
                .onSuccess { res ->
                    val rawKey = (res["key"] as? JsonPrimitive)?.content
                        ?: (res["apiKey"] as? JsonPrimitive)?.content
                    _uiState.update {
                        it.copy(
                            newlyCreatedApiKey = rawKey,
                            statusMessage = "API Key '$label' created."
                        )
                    }
                    repository.getDeveloperKeys().onSuccess { keysRes ->
                        _uiState.update { it.copy(developerKeys = keysRes.keys) }
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    fun clearNotices() {
        _uiState.update { it.copy(errorMessage = null, statusMessage = null) }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return WorkspaceHubViewModel(container) as T
        }
    }
}
