package com.rearvy.android.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rearvy.android.data.model.SavedMeetingNote
import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.theme.RearvyColors
import java.text.DateFormat
import java.util.Date

@Composable
internal fun ScopedMeetingNotes(
    currentOwner: MeetingNotesOwner?,
    loadedOwner: MeetingNotesOwner?,
    notes: List<SavedMeetingNote>,
    error: String?
) {
    if (currentOwner != null && currentOwner == loadedOwner) {
        androidx.compose.runtime.key(currentOwner) { SavedMeetingNotes(notes, error) }
    }
}

@Composable
private fun SavedMeetingNotes(notes: List<SavedMeetingNote>, error: String?) {
    var openedId by rememberSaveable { mutableStateOf<String?>(null) }
    val openedNote = notes.firstOrNull { it.id == openedId }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        if (error != null) item { Text(error, color = RearvyColors.TextSecondary) }
        else if (notes.isEmpty()) item { Text("No saved meeting notes yet.", color = RearvyColors.TextSecondary) }

        if (openedNote == null) {
            items(notes, key = { it.id }) { note ->
                RearvySurfaceCard(onClick = { openedId = note.id }) {
                    Text(note.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    if (note.createdAt > 0L) {
                        Text(DateFormat.getDateTimeInstance().format(Date(note.createdAt)), color = RearvyColors.TextMuted, fontSize = 12.sp)
                    }
                }
            }
        }

        openedNote?.let { note ->
            item {
                TextButton(onClick = { openedId = null }) { Text("Back to saved notes") }
                Text(note.title, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
            }
            note.summary?.let { summary ->
                item {
                    RearvySurfaceCard {
                        Text("Summary", fontWeight = FontWeight.SemiBold)
                        Text(summary.overview, fontSize = 13.sp)
                        listOf(
                            "Key points" to summary.keyPoints,
                            "Decisions" to summary.decisions,
                            "Action items" to summary.actionItems
                        ).forEach { (label, points) ->
                            if (points.isNotEmpty()) {
                                Text(label, fontWeight = FontWeight.Medium, fontSize = 13.sp)
                                points.forEach { Text("• $it", fontSize = 13.sp) }
                            }
                        }
                    }
                }
            }
            if (note.turns.isNotEmpty()) item { Text("Transcript", fontWeight = FontWeight.SemiBold) }
            items(note.turns) { turn ->
                RearvySurfaceCard {
                    Text(turn.speaker, color = RearvyColors.TextMuted, fontSize = 12.sp)
                    Text(turn.text, fontSize = 13.sp)
                }
            }
        }
    }
}
