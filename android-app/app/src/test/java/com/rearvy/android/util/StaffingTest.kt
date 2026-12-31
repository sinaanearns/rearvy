package com.rearvy.android.util

import org.junit.Assert.*
import org.junit.Test

class StaffingTest {
    @Test fun routesRecruitmentAndFollowUps() {
        listOf("Analyze this CV", "Mark Ahmed as deployed for the Dubai job",
            "Read the demand letter", "Quote 20 workers", "/manpower connections",
            "Check tomorrow's shifts").forEach { assertTrue(it, isStaffing(it)) }
        assertTrue(isStaffing("confirm", "previous"))
        assertFalse(isStaffing("confirm"))
        assertFalse(isStaffing("/pdf candidate summary", "previous"))
        assertFalse(isStaffing("Edit this video"))
    }

    @Test fun acceptsOnlyIsolatedReceiptMarkers() {
        val id = "11111111-2222-3333-4444-555555555555"
        assertEquals(id, staffingResult("Manpower result #$id"))
        assertNull(staffingResult("Manpower request #$id"))
        assertNull(staffingResult("Manpower result #$id extra"))
        assertNull(staffingResult("Manpower result #123"))
    }
}
