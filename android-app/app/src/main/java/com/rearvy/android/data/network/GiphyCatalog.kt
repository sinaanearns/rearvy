package com.rearvy.android.data.network

import com.rearvy.android.BuildConfig
import com.rearvy.android.data.model.giphyIdPattern
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

internal data class GiphyResult(val id: String, val title: String, val preview: String?, val media: String?)
internal data class GiphyPage(val items: List<GiphyResult>, val next: Int?)

internal class GifRequestFailure(status: Int?) : IOException(when (status) {
    null -> "Check your connection and retry."
    401, 403 -> "GIF access unavailable."
    429 -> "GIF limit reached. Try later."
    else -> "Couldn’t load GIFs. Retry"
})

internal object GiphyCatalog {
    val available = BuildConfig.GIPHY_API_KEY.isNotEmpty()
    private val api = "https://api.giphy.com/v1/gifs".toHttpUrl()
    private val http = OkHttpClient.Builder().callTimeout(12, TimeUnit.SECONDS).build()

    suspend fun page(query: String, offset: Int): GiphyPage {
        val search = query.isNotBlank()
        val url = api.newBuilder().addPathSegment(if (search) "search" else "trending")
            .addQueryParameter("limit", "20").addQueryParameter("offset", offset.toString())
            .addQueryParameter("bundle", "messaging_non_clips")
        if (search) url.addQueryParameter("q", query)
        val result = get(url)
        val rows = (result["data"] as? JsonArray).orEmpty()
        val total = ((result["pagination"] as? JsonObject)?.get("total_count") as? JsonPrimitive)?.intOrNull
        val next = offset + rows.size
        return GiphyPage(rows.mapNotNull { (it as? JsonObject)?.let(::giphyResult) }, next.takeIf {
            rows.isNotEmpty() && it <= (if (search) 4999 else 499) && (total == null || it < total)
        })
    }

    suspend fun resolve(id: String): GiphyResult? {
        if (!available || !giphyIdPattern.matches(id)) return null
        return (get(api.newBuilder().addPathSegment(id))["data"] as? JsonObject)?.let(::giphyResult)
    }

    private suspend fun get(url: HttpUrl.Builder): JsonObject = suspendCancellableCoroutine { continuation ->
        val request = Request.Builder().url(url.addQueryParameter("api_key", BuildConfig.GIPHY_API_KEY)
            .addQueryParameter("rating", "pg").build()).build()
        val call = http.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resumeWith(Result.failure(GifRequestFailure(null)))
            }

            override fun onResponse(call: Call, response: Response) {
                continuation.resumeWith(runCatching {
                    response.use {
                        if (!it.isSuccessful) throw GifRequestFailure(it.code)
                        val body = it.body ?: throw IOException("GIPHY returned an empty response.")
                        Json.parseToJsonElement(body.string()) as JsonObject
                    }
                })
            }
        })
    }
}

internal fun giphyResult(item: JsonObject): GiphyResult? {
    val id = (item["id"] as? JsonPrimitive)?.content?.takeIf(giphyIdPattern::matches) ?: return null
    val title = (item["title"] as? JsonPrimitive)?.content?.takeIf(String::isNotBlank) ?: "GIF"
    val images = item["images"] as? JsonObject
    fun gif(name: String): String? {
        val url = ((images?.get(name) as? JsonObject)?.get("url") as? JsonPrimitive)?.content ?: return null
        val parsed = url.toHttpUrlOrNull() ?: return null
        return url.takeIf { parsed.isHttps && (parsed.host == "giphy.com" || parsed.host.endsWith(".giphy.com")) }
    }
    val preview = gif("fixed_width_small") ?: gif("fixed_height_small")
    return GiphyResult(id, title, preview, gif("fixed_width") ?: gif("fixed_height") ?: preview ?: gif("original"))
}
