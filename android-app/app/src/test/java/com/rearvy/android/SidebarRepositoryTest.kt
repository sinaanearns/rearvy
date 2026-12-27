package com.rearvy.android

import com.rearvy.android.data.network.RearvyApiClient
import com.rearvy.android.data.repository.RearvyRepository
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SidebarRepositoryTest {
    @Test
    fun projectsWithFirestoreTimestampsAndLegacyStringsLoadTogether() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""
                {"projects":[
                    {"id":"current","name":"Current","created_at":{"_seconds":1700000000,"_nanoseconds":0}},
                    {"id":"legacy","name":"Legacy","created_at":"2023-11-14T22:13:20.000Z"}
                ]}
            """.trimIndent()))

            val projects = repository(server).getProjects().getOrThrow()
            assertEquals(listOf("Current", "Legacy"), projects.map { it.name })
        }
    }

    @Test
    fun failedReadsStayDistinctFromEmptyLists() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(404))
            server.enqueue(MockResponse().setBody("""{"projects":[],"_fallback":true}"""))
            server.enqueue(MockResponse().setBody("""{"chats":[]}"""))
            server.enqueue(MockResponse().setBody("""{"projects":[]}"""))
            val repo = repository(server)

            assertTrue(repo.getChats().isFailure)
            assertTrue(repo.getProjects().isFailure)
            assertTrue(repo.getChats().getOrThrow().isEmpty())
            assertTrue(repo.getProjects().getOrThrow().isEmpty())
        }
    }

    private fun repository(server: MockWebServer) = RearvyRepository(
        RearvyApiClient(tokenProvider = { "test-token" }, baseUrlProvider = { server.url("/").toString() })
    )
}
