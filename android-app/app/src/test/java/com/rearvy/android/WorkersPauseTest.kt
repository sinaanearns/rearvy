package com.rearvy.android

import com.rearvy.android.viewmodel.WorkersUiState
import com.rearvy.android.data.repository.checkedWorkAction
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkersPauseTest {
    @Test fun failedResultsDoNotShowSuccess() {
        fun action(raw: String) = Json.parseToJsonElement(raw).checkedWorkAction()
        for (raw in listOf("""{"action":"failed"}""", """{"action":"sent","run":{"status":"failed"}}""")) {
            assertTrue(runCatching { action(raw) }.exceptionOrNull() is IllegalStateException)
        }
        assertEquals("queued", action("""{"action":"queued"}"""))
        assertEquals("completed", action("""{"run":{"status":"completed"}}"""))
        assertEquals("sent", action("{}"))
    }

    @Test fun resumeRequiresConfirmedPausedState() {
        val paused = WorkersUiState(paused = true, missionsAvailable = true)
        assertTrue(paused.canResume)
        assertFalse(paused.copy(isLoading = true).canResume)
        assertFalse(paused.copy(missionsAvailable = false).canResume)
        assertFalse(paused.copy(paused = false).canResume)
        assertFalse(WorkersUiState().canResume)
    }
}
