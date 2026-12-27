package com.rearvy.android

import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.data.model.MeetingSummaryData
import com.rearvy.android.data.model.MeetingTurn
import com.rearvy.android.data.model.SavedMeetingNote
import com.rearvy.android.data.repository.SavedMeetingNotesStore
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.UUID

class SavedMeetingNotesStoreTest {
    @get:Rule val folder = TemporaryFolder()
    private val owner = MeetingNotesOwner("account", "https://rearvy.example")

    @Test
    fun transcriptPersistsAndSummaryUpdatesTheSameNote() = runBlocking {
        val root = folder.newFolder()
        val note = note(100, "Ship the Android build")
        SavedMeetingNotesStore(root).save(owner, note)
        val reopened = SavedMeetingNotesStore(root)
        assertEquals(listOf(note), reopened.list(owner))

        val summarized = note.copy(summary = MeetingSummaryData(overview = "The team agreed to ship."))
        reopened.save(owner, summarized)
        assertEquals(listOf(summarized), SavedMeetingNotesStore(root).list(owner))
    }

    @Test
    fun concurrentNotesAreSortedAndIsolatedAcrossAccountsAndServers() = runBlocking {
        val store = SavedMeetingNotesStore(folder.newFolder())
        val older = note(100, "Older note")
        val newer = note(200, "Newer note")
        listOf(async { store.save(owner, older) }, async { store.save(owner, newer) }).awaitAll()
        assertEquals(listOf(newer, older), store.list(owner))
        assertTrue(store.list(owner.copy(userId = "different-account")).isEmpty())
        assertTrue(store.list(owner.copy(baseUrl = "https://other.example")).isEmpty())
    }

    private fun note(at: Long, text: String) =
        SavedMeetingNote(UUID.randomUUID().toString(), "Meeting notes", at, listOf(MeetingTurn("Speaker", text)))
}
