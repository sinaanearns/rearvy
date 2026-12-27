package com.rearvy.android

import com.rearvy.android.data.model.ActivityResponse
import com.rearvy.android.data.model.AiActivityItem
import com.rearvy.android.data.model.IslandActivityDto
import com.rearvy.android.data.model.IslandClockDto
import com.rearvy.android.data.model.IslandProgressDto
import com.rearvy.android.data.model.IslandSnapshotResponse
import com.rearvy.android.data.model.MeetingCopilotCard
import com.rearvy.android.data.model.MissionActionRequest
import com.rearvy.android.data.model.WorkMission
import com.rearvy.android.data.model.WorkRun
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.service.NotchStage
import com.rearvy.android.service.notchUpdatePercent
import com.rearvy.android.ui.components.notchActivities
import com.rearvy.android.ui.components.mariaOrbScale
import com.rearvy.android.ui.components.notchReportedProgress
import com.rearvy.android.ui.components.selectNotchActivity
import com.rearvy.android.viewmodel.MariaTimelineKind
import com.rearvy.android.viewmodel.MariaUiState
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MariaIslandNotchTest {

    @Test
    fun `orb grows only during audible input and resets on silence or end of listening`() {
        val input = MariaUiState(isListening = true, micAmplitude = 0.12f)
        assertEquals(1.16f, mariaOrbScale(input), 0f)
        assertEquals(1f, mariaOrbScale(input.copy(micAmplitude = 0.001f)), 0f)
        assertEquals(1f, mariaOrbScale(input.copy(isListening = false)), 0f)
        assertEquals(1f, mariaOrbScale(input.copy(isListening = false, isSpeaking = true)), 0f)
    }

    @Test
    fun `urgent activity interrupts a pinned item and an old snapshot disappears`() {
        val state = MariaUiState(
            isListening = true,
            islandActivities = listOf(
                IslandActivityDto(id = "old", title = "Old warning", urgent = true, updatedAt = 1000, staleAfterMs = 500),
                IslandActivityDto(id = "insight", title = "Maria needs your attention", urgent = true, updatedAt = 1900, staleAfterMs = 500),
                IslandActivityDto(id = "reminder", title = "Upcoming meeting", kind = "reminder", dueAt = 6000)
            )
        )
        val items = notchActivities(state, null, null, null, null, now = 2000, elapsedNow = 2000)
        assertEquals(listOf("insight", "voice", "reminder"), items.map { it.id })
        assertEquals("insight", selectNotchActivity(items, "reminder")?.id)
        assertEquals("reminder", selectNotchActivity(items.drop(1), "reminder")?.id)
    }

    @Test
    fun `progress reflects valid source numbers and falls back to elapsed time`() {
        val activity = IslandActivityDto(
            progress = IslandProgressDto(kind = "steps", current = 3, total = 5),
            clock = IslandClockDto(elapsedMs = 11_000, asOf = 1000, running = true)
        )
        assertEquals("3 of 5 steps", notchReportedProgress(activity, now = 2000))
        assertEquals("0:12", notchReportedProgress(activity.copy(progress = IslandProgressDto(kind = "percent", percent = 101)), now = 2000))
        assertNull(notchReportedProgress(activity.copy(progress = null), now = 999))
        assertEquals(45, notchUpdatePercent(9, 20))
        assertNull(notchUpdatePercent(30, 20))
        assertNull(notchUpdatePercent(0, 0))
    }

    @Test
    fun `Maria starts folded over other apps`() {
        assertEquals(NotchStage.COLLAPSED, MariaUiState().notchStage)
    }

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `parses IslandSnapshotResponse from cloud endpoint`() {
        val raw = """
            {
              "userId": "user-123",
              "generatedAt": 1730000000000,
              "activities": [
                {
                  "id": "suggestion:revenue-drop",
                  "kind": "suggestion",
                  "source": "insight",
                  "status": "waiting",
                  "title": "Checkout conversion dipped 12%",
                  "detail": "Observed across the last 24h",
                  "actions": [
                    { "id": "start", "label": "Start", "primary": true },
                    { "id": "later", "label": "Later", "primary": false }
                  ],
                  "suggestion": {
                    "key": "revenue-drop",
                    "fingerprint": "fp-1",
                    "why": "Mobile checkout errors spiked.",
                    "nextStep": "Inspect payment gateway logs.",
                    "observed": ["14 failed Stripe webhooks"],
                    "hypotheses": ["Webhook secret rotated"]
                  }
                }
              ]
            }
        """.trimIndent()

        val parsed = json.decodeFromString(IslandSnapshotResponse.serializer(), raw)
        assertEquals("user-123", parsed.userId)
        assertEquals(1, parsed.activities.size)
        val first = parsed.activities.first()
        assertEquals("suggestion:revenue-drop", first.id)
        assertEquals("Checkout conversion dipped 12%", first.title)
        assertEquals(2, first.actions.size)
        assertTrue(first.actions.first().primary)
        assertEquals("Inspect payment gateway logs.", first.suggestion?.nextStep)
    }

    @Test
    fun `parses activity with null detail`() {
        val raw = """{"activity":[{"id":"activity-1","title":"Completed task","detail":null}]}"""

        val parsed = json.decodeFromString(ActivityResponse.serializer(), raw)

        assertNull(parsed.activity.single().detail)
    }

    @Test
    fun `work timeline combines activity and worker sources and reflects paused missions`() {
        val state = MariaUiState(
            islandActivities = listOf(IslandActivityDto(id = "island-1", title = "Suggestion")),
            pendingApprovals = listOf(MissionActionRequest(id = "approval-1", title = "Send email")),
            activityItems = listOf(AiActivityItem(id = "history-1", title = "History item")),
            activeMissions = listOf(WorkMission(id = "mission-1", title = "Follow up")),
            pausedMissionIds = setOf("mission-1"),
            activeRuns = listOf(WorkRun(id = "run-1", status = "running", task = "Research")),
            meetingCards = listOf(MeetingCopilotCard(id = "meeting-1", title = "Meeting note"))
        )

        assertEquals(
            listOf(
                MariaTimelineKind.APPROVAL,
                MariaTimelineKind.ISLAND_ACTIVITY,
                MariaTimelineKind.HISTORY,
                MariaTimelineKind.MISSION,
                MariaTimelineKind.RUN,
                MariaTimelineKind.MEETING
            ),
            state.workTimeline.map { it.kind }
        )
        assertEquals("Paused", state.workTimeline.single { it.kind == MariaTimelineKind.MISSION }.status)
    }

    @Test
    fun `totalLiveCount sums island activities, pending approvals, and active runs`() {
        val state = MariaUiState(
            notchStage = NotchStage.COMPACT,
            islandActivities = listOf(IslandActivityDto(id = "a1", title = "Reminder")),
            pendingApprovals = listOf(MissionActionRequest(id = "req-1", title = "Send email")),
            activeRuns = listOf(
                WorkRun(id = "r1", status = "running", task = "Lead outreach"),
                WorkRun(id = "r2", status = "completed", task = "Finished task")
            )
        )
        assertEquals(3, state.totalLiveCount)
    }

    @Test
    fun `shouldShowOverlay hides collapsed and compact notch inside Rearvy and during auth`() {
        assertFalse(
            MariaOverlayService.shouldShowOverlay(
                workspaceVisible = true,
                authFlowActive = false,
                notchStage = NotchStage.COLLAPSED
            )
        )
        assertFalse(
            MariaOverlayService.shouldShowOverlay(
                workspaceVisible = true,
                authFlowActive = false,
                notchStage = NotchStage.COMPACT
            )
        )
        assertTrue(
            MariaOverlayService.shouldShowOverlay(
                workspaceVisible = true,
                authFlowActive = false,
                notchStage = NotchStage.EXPANDED
            )
        )
        assertFalse(
            MariaOverlayService.shouldShowOverlay(
                workspaceVisible = false,
                authFlowActive = true,
                notchStage = NotchStage.COLLAPSED
            )
        )
        assertTrue(
            MariaOverlayService.shouldShowOverlay(
                workspaceVisible = false,
                authFlowActive = false,
                notchStage = NotchStage.COLLAPSED
            )
        )
    }

    @Test
    fun `clampOverlayOffsets prevents horizontal clipping off right and left edges`() {
        val (clampedRightX, clampedTopY) = MariaOverlayService.clampOverlayOffsets(
            screenWidthPx = 720,
            screenHeightPx = 1612,
            viewWidthPx = 432,
            viewHeightPx = 64,
            minTopPx = 85,
            marginPx = 16,
            desiredX = 350,
            desiredY = 10
        )
        // maxOffsetX = (720 - 432) / 2 - 16 = 144 - 16 = 128
        assertEquals(128, clampedRightX)
        assertEquals(85, clampedTopY)

        val (clampedLeftX, clampedBottomY) = MariaOverlayService.clampOverlayOffsets(
            screenWidthPx = 720,
            screenHeightPx = 1612,
            viewWidthPx = 432,
            viewHeightPx = 64,
            minTopPx = 85,
            marginPx = 16,
            desiredX = -500,
            desiredY = 2000
        )
        assertEquals(-128, clampedLeftX)
        assertEquals(1516, clampedBottomY)
    }

    @Test
    fun `parses UpcomingMeetingsResponse and Maria (Rearvy) CallSessionResponse`() {
        val upcomingJson = """
            {
              "calendarConnected": true,
              "capabilities": {
                "configured": true,
                "activeProvider": "attendee",
                "availableProviders": ["attendee"],
                "ttsConfigured": true
              },
              "upcoming": [
                {
                  "calendarEventId": "evt_2026",
                  "title": "2026 year in review",
                  "startTime": "2026-11-30T10:00:00Z",
                  "endTime": "2026-11-30T10:45:00Z",
                  "meetingUrl": "https://meet.google.com/abc-defg-hij",
                  "platform": "google_meet",
                  "attendees": [
                    { "name": "Rosa", "email": "rosa@example.com", "initials": "R" },
                    { "name": "Daniel", "email": "daniel@example.com", "initials": "D" }
                  ],
                  "activeSessionId": null
                }
              ],
              "activeSessions": [
                {
                  "id": "sess_1",
                  "title": "2026 year in review",
                  "platform": "google_meet",
                  "botDisplayName": "Maria (Rearvy)",
                  "presenceMode": "both",
                  "voiceMode": "muted_until_asked",
                  "status": "in_call",
                  "provider": "attendee",
                  "publicTurns": [
                    { "order": 1, "speaker": "Rosa", "text": "Hey Maria, what are our Q4 numbers?", "startMs": 1200 }
                  ],
                  "privateCopilotCards": [
                    { "id": "c1", "kind": "pricing", "title": "Q4 Margin Floor", "body": "Do not go below 18%." }
                  ],
                  "backgroundActions": [
                    { "id": "a1", "instruction": "Check last invoice", "answer": "Paid $4,200 on Nov 12", "audience": "owner_private" }
                  ]
                }
              ]
            }
        """.trimIndent()

        val parsed = json.decodeFromString(
            com.rearvy.android.data.model.UpcomingMeetingsResponse.serializer(),
            upcomingJson
        )
        assertTrue(parsed.calendarConnected)
        assertEquals(1, parsed.upcoming.size)
        assertEquals("2026 year in review", parsed.upcoming.first().title)
        assertEquals(2, parsed.upcoming.first().attendees.size)

        val session = parsed.activeSessions.first()
        assertEquals("Maria (Rearvy)", session.botDisplayName)
        assertEquals("both", session.presenceMode)
        assertTrue(session.isLive())
        assertEquals(1, session.publicTurns.size)
        assertEquals(1, session.privateCopilotCards.size)
        assertEquals("owner_private", session.backgroundActions.first().audience)
    }
}
