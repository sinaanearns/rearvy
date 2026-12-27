package com.rearvy.android.ui.screens

import org.junit.Assert.assertEquals
import org.junit.Test

class GlimsWebUriTest {
    @Test
    fun buildsGlimsRootAndSectionUris() {
        assertEquals("https://rearvy.example/glims", glimsWebUri("https://rearvy.example/"))
        assertEquals("https://rearvy.example/glims/reels", glimsWebUri("https://rearvy.example/", "reels"))
    }
}
