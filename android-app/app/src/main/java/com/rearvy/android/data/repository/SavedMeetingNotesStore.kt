package com.rearvy.android.data.repository

import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.data.model.SavedMeetingNote
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

internal class SavedMeetingNotesStore(private val directory: File) {
    private val lock = Mutex()
    private val revision = MutableStateFlow(0L)
    val changes = revision.asStateFlow()
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun save(owner: MeetingNotesOwner, note: SavedMeetingNote) = withContext(Dispatchers.IO) {
        require(note.id.matches(Regex("[a-f0-9-]{36}")))
        require(note.turns.isNotEmpty())
        lock.withLock {
            val folder = Files.createDirectories(ownerDirectory(owner).toPath())
            val pending = Files.createTempFile(folder, "meeting-", ".tmp")
            try {
                pending.toFile().writeText(json.encodeToString(note))
                Files.move(pending, folder.resolve("${note.id}.json"),
                    StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                revision.update { it + 1 }
            } finally {
                Files.deleteIfExists(pending)
            }
        }
    }

    suspend fun list(owner: MeetingNotesOwner): List<SavedMeetingNote> = withContext(Dispatchers.IO) {
        lock.withLock {
            val folder = ownerDirectory(owner)
            if (!folder.exists()) return@withLock emptyList()
            requireNotNull(folder.listFiles { file -> file.extension == "json" })
                .map { json.decodeFromString<SavedMeetingNote>(it.readText()) }
                .sortedByDescending { it.createdAt }
        }
    }

    private fun ownerDirectory(owner: MeetingNotesOwner): File {
        val scope = "${owner.userId}\n${owner.baseUrl}"
        val hash = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(directory, hash)
    }
}
