package com.rearvy.android

import com.rearvy.android.data.model.RearvyModelsCatalog
import org.junit.Assert.assertEquals
import org.junit.Test

class ModelPickerTest {
    @Test
    fun onlyAutoIsBuiltIn() {
        assertEquals(listOf("Rearvy Auto"), RearvyModelsCatalog.models.map { it.label })
    }

    @Test
    fun oldSelectionsAndSessionOnlyClaudeFallBackToAutoForVoice() {
        for (id in listOf(null, "auto", "rearvy-general-5.5", "rearvy-expert-2.7", "kimi-k2.5",
            "deepseek-v4-pro", "nemotron-ultra", RearvyModelsCatalog.LINKED_CLAUDE)) {
            assertEquals("auto", RearvyModelsCatalog.savedModel(id))
        }
    }
}
