package com.rearvy.android

import com.rearvy.android.data.model.DailyAiUsage
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DailyAiUsageTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `decodes server token allowances with unix timestamps and large counts`() {
        val usage = json.decodeFromString<DailyAiUsage>(
            """{"status":"limited","unit":"tokens","limit":4000000000,"used":3000000000,"remaining":1000000000,
                "measuredAt":1796438400000,"resetAt":1796524800000,"exhaustedBy":null,"sharedLimited":false,"remainingTokens":null}"""
        )

        assertEquals(0.25f, usage.remainingFraction)
        assertEquals(1796438400000L, usage.measuredAt)
        assertEquals("tokens", usage.unit)
        assertEquals(0f, usage.copy(remaining = 0).remainingFraction)
    }

    @Test
    fun `accepts legacy percentages without showing a quota for unmetered usage`() {
        val usage = json.decodeFromString<DailyAiUsage>(
            """{"enabled":true,"percentRemaining":60,"resetAt":"2026-12-06T00:00:00Z"}"""
        )

        assertEquals(0.6f, usage.remainingFraction)
        assertEquals(0f, usage.copy(exhausted = true).remainingFraction)
        assertNull(usage.copy(status = "unmetered").remainingFraction)
        assertNull(DailyAiUsage().remainingFraction)
    }
}
