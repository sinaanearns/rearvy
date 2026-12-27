package com.rearvy.android.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.rearvy.android.AppContainer
import com.rearvy.android.data.model.AbilityTemplate
import com.rearvy.android.data.model.CloudComputerSession
import com.rearvy.android.data.model.Coworker
import com.rearvy.android.data.model.MissionActionRequest
import com.rearvy.android.data.model.PairingStatusResponse
import com.rearvy.android.data.model.WorkMission
import com.rearvy.android.data.model.WorkRun
import com.rearvy.android.data.model.WorkTask
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

data class WorkersUiState(
    val coworkers: List<Coworker> = emptyList(),
    val abilities: List<AbilityTemplate> = emptyList(),
    val missions: List<WorkMission> = emptyList(),
    val actionRequests: List<MissionActionRequest> = emptyList(),
    val runs: List<WorkRun> = emptyList(),
    val tasks: List<WorkTask> = emptyList(),
    val cloudSessions: List<CloudComputerSession> = emptyList(),
    val pairingStatus: PairingStatusResponse? = null,
    val generatedPairingToken: String? = null,
    val isLoading: Boolean = false,
    val isBusy: Boolean = false,
    val statusMessage: String? = null,
    val paused: Boolean = false,
    val rosterAvailable: Boolean = false,
    val missionsAvailable: Boolean = false,
    val errorMessage: String? = null
) {
    // Never offer a resume based on stale or missing account state.
    val canResume: Boolean get() = paused && missionsAvailable && !isLoading
}

class WorkersViewModel(private val container: AppContainer) : ViewModel() {

    private val repository = container.repository

    private val _uiState = MutableStateFlow(WorkersUiState())
    val uiState: StateFlow<WorkersUiState> = _uiState.asStateFlow()

    private var refreshJob: kotlinx.coroutines.Job? = null

    fun refreshAll(workError: String? = null) {
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            val unavailable = mutableListOf<String>()
            fun <T> Result<T>.track(section: String): Result<T> = onFailure { error ->
                if (error is kotlinx.coroutines.CancellationException) throw error
                unavailable.add(section)
            }
            _uiState.update { it.copy(isLoading = true, errorMessage = workError) }
            val j1 = launch {
                repository.getCoworkers().track("employees").onSuccess { res ->
                    _uiState.update {
                        it.copy(coworkers = res.coworkers, abilities = res.abilities)
                    }
                }
            }
            val j2 = launch {
                repository.getMissions().track("missions").onSuccess { res ->
                    _uiState.update {
                        it.copy(paused = res.paused, missions = res.missions, actionRequests = res.actionRequests)
                    }
                }
            }
            val j3 = launch {
                repository.getWorkRuns().track("runs").onSuccess { runs ->
                    _uiState.update { it.copy(runs = runs) }
                }
            }
            val j4 = launch {
                repository.getWorkTasks().track("tasks").onSuccess { tasks ->
                    _uiState.update { it.copy(tasks = tasks) }
                }
            }
            val j5 = launch {
                repository.getCloudComputerSessions().track("cloud sessions").onSuccess { sessions ->
                    _uiState.update { it.copy(cloudSessions = sessions) }
                }
            }
            val j6 = launch {
                repository.getPairingStatus().track("pairing").onSuccess { status ->
                    _uiState.update { it.copy(pairingStatus = status,
                        generatedPairingToken = if (status.devices.any { device -> device.status == "online" }) null else it.generatedPairingToken) }
                }
            }
            j1.join(); j2.join(); j3.join(); j4.join(); j5.join(); j6.join()
            _uiState.update { state ->
                state.copy(
                    isLoading = false,
                    rosterAvailable = "employees" !in unavailable,
                    missionsAvailable = "missions" !in unavailable,
                    errorMessage = if (unavailable.isEmpty()) state.errorMessage
                        else "Could not load " + unavailable.joinToString() + ". Please try again later."
                )
            }
        }
    }

    fun createCoworker(name: String, role: String, instructions: String, abilities: List<String>) {
        if (name.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorMessage = null) }
            repository.createCoworker(name.trim(), role.trim(), instructions.trim(), abilities)
                .onSuccess { worker ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            coworkers = listOf(worker) + it.coworkers,
                            statusMessage = "Created autonomous worker '${worker.name}'."
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
                }
        }
    }

    fun instructOrStartWorker(coworkerId: String, instruction: String) {
        if (instruction.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorMessage = null) }
            repository.instructCoworker(coworkerId, instruction.trim())
                .onSuccess { action ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            statusMessage = when (action) {
                                "completed" -> "Worker task completed."
                                "queued" -> "Worker task queued."
                                else -> "Worker instruction dispatched."
                            }
                        )
                    }
                    refreshAll()
                }
                .onFailure(::workFailed)
        }
    }

    fun createMission(title: String, goal: String, coworkerId: String? = null) {
        if (title.isBlank() || goal.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorMessage = null) }
            repository.createMission(title.trim(), goal.trim(), coworkerId)
                .onSuccess {
                    _uiState.update { it.copy(isBusy = false, statusMessage = "Mission created.") }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
                }
        }
    }

    fun runMissionNow(mission: WorkMission) {
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorMessage = null) }
            repository.runMissionCycle(mission.id, mission.version.coerceAtLeast(1))
                .onSuccess {
                    _uiState.update {
                        it.copy(isBusy = false, statusMessage = "Mission cycle executed for '${mission.title}'.")
                    }
                    refreshAll()
                }
                .onFailure(::workFailed)
        }
    }

    private fun workFailed(error: Throwable) {
        if (error is kotlinx.coroutines.CancellationException) throw error
        _uiState.update { it.copy(isBusy = false, statusMessage = null) }
        refreshAll(error.message ?: "Could not confirm the task result.")
    }

    fun reviewActionRequest(request: MissionActionRequest, approve: Boolean) {
        val missionId = request.mission_id ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorMessage = null) }
            repository.reviewMissionAction(
                missionId = missionId,
                requestId = request.id,
                action = if (approve) "approve" else "reject"
            ).onSuccess {
                _uiState.update {
                    it.copy(
                        isBusy = false,
                        statusMessage = if (approve) "Action approved & resumed." else "Action rejected."
                    )
                }
                refreshAll()
            }.onFailure { err ->
                _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
            }
        }
    }

    fun triggerKillSwitch(active: Boolean) {
        if (!active && (!_uiState.value.canResume || _uiState.value.isBusy)) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true) }
            repository.setUserKillSwitch(
                active = active,
                reason = if (active) "Paused from Rearvy Android app" else "Resumed from Rearvy Android app"
            ).onSuccess {
                _uiState.update {
                    it.copy(
                        isBusy = false,
                        paused = active,
                        errorMessage = null,
                        statusMessage = if (active) "All autonomous missions halted." else "Workers resumed."
                    )
                }
                refreshAll()
            }.onFailure { err ->
                _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
            }
        }
    }

    fun createTask(title: String, detail: String) {
        if (title.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true) }
            repository.createWorkTask(title.trim(), detail.trim())
                .onSuccess {
                    _uiState.update { it.copy(isBusy = false, statusMessage = "Task queued.") }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
                }
        }
    }

    fun startCloudSession(task: String) {
        if (task.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true) }
            repository.startCloudComputerSession(task.trim())
                .onSuccess { session ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            cloudSessions = listOf(session) + it.cloudSessions,
                            statusMessage = "Cloud Computer session started."
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
                }
        }
    }

    fun createDesktopPairingToken(label: String = "Android Remote", research: Boolean = false) {
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true) }
            repository.createPairingToken(label, research)
                .onSuccess { res ->
                    val token = (res["pairingToken"] as? JsonPrimitive)?.content
                        ?: (res["token"] as? JsonPrimitive)?.content
                        ?: (res["code"] as? JsonPrimitive)?.content
                        ?: run {
                            _uiState.update { it.copy(isBusy = false, errorMessage = "Missing pairing code. Try again.") }
                            return@onSuccess
                        }
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            generatedPairingToken = token,
                            statusMessage = "Desktop pairing request created."
                        )
                    }
                    kotlinx.coroutines.delay(300_000)
                    _uiState.update { if (it.generatedPairingToken == token) it.copy(generatedPairingToken = null) else it }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isBusy = false, errorMessage = err.message) }
                }
        }
    }

    fun clearNotices() {
        _uiState.update { it.copy(errorMessage = null, statusMessage = null) }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return WorkersViewModel(container) as T
        }
    }
}
