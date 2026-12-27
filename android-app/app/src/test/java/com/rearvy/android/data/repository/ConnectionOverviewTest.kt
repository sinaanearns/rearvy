package com.rearvy.android.data.repository

import com.rearvy.android.data.model.ConnectedIntegration
import com.rearvy.android.data.model.ConnectedIntegrationsResponse
import com.rearvy.android.data.model.ConnectedWebsite
import org.junit.Assert.*
import org.junit.Test

class ConnectionOverviewTest {
    @Test fun preservesStatusWithoutInventingMetrics() {
        val overview = ConnectedIntegrationsResponse(
            listOf(ConnectedIntegration("a", provider = "Mail", status = "expired")),
            listOf(ConnectedWebsite("b", domain = "example.org", isActive = false))
        ).connectionOverview()
        assertEquals(listOf("Mail", "example.org"), overview.connected.map { it.provider })
        assertEquals(listOf("expired", "inactive"), overview.connected.map { it.status })
        assertNull(overview.ordersCount)
        assertNull(overview.revenueDisplay)
    }

    @Test fun emptyAccountHasNoConnections() {
        val overview = ConnectedIntegrationsResponse().connectionOverview()
        assertTrue(overview.connected.isEmpty())
        assertEquals("No connected apps yet.", overview.summary)
    }
}
