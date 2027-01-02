package com.rearvy.android.data.network

import com.rearvy.android.data.auth.AuthManager
import com.rearvy.android.data.config.RearvyConfigStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.BufferedReader
import java.io.IOException
import java.util.concurrent.TimeUnit

sealed class ChatStreamEvent {
    data class Started(val chatId: String?, val messageId: String?) : ChatStreamEvent()
    data class TextDelta(val delta: String) : ChatStreamEvent()
    data class UserReaction(val userMessageId: String?, val reaction: String) : ChatStreamEvent()
    data class ToolInput(
        val toolCallId: String,
        val toolName: String,
        val input: JsonElement?
    ) : ChatStreamEvent()
    data class ToolOutput(
        val toolCallId: String,
        val output: JsonElement?
    ) : ChatStreamEvent()
    data class Finished(val chatId: String?, val voiceNote: Boolean = false) : ChatStreamEvent()
    data class Error(val message: String) : ChatStreamEvent()
}

class RearvyApiException(
    val statusCode: Int,
    override val message: String
) : Exception(message)

class RearvyApiClient(
    private val tokenProvider: suspend (forceRefresh: Boolean) -> String?,
    private val baseUrlProvider: () -> String
) {
    constructor(
        authManager: AuthManager,
        configStore: RearvyConfigStore
    ) : this(
        tokenProvider = { force -> authManager.getIdToken(force) },
        baseUrlProvider = { configStore.baseUrl.value }
    )

    val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
    }

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(180, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val original = chain.request()
            val token = runBlocking { tokenProvider(false) }
            val builder = original.newBuilder()
                .header("Accept", "application/json")
                .header("X-Rearvy-Client", "android")
            if (!token.isNullOrBlank()) {
                builder.header("Authorization", "Bearer $token")
            }
            val response = chain.proceed(builder.build())
            if (response.code == 401) {
                val refreshed = runBlocking { tokenProvider(true) }
                if (!refreshed.isNullOrBlank() && refreshed != token) {
                    response.close()
                    val retryReq = original.newBuilder()
                        .header("Accept", "application/json")
                        .header("X-Rearvy-Client", "android")
                        .header("Authorization", "Bearer $refreshed")
                        .build()
                    return@addInterceptor chain.proceed(retryReq)
                }
            }
            response
        }
        .build()

    fun baseUrl(): String = baseUrlProvider().trimEnd('/')

    fun endpoint(path: String): String {
        val origin = baseUrl()
        val route = path.substringBefore('?')
        val hosted = when (route) {
            "/api/chat", "/api/manpower", "/api/phone-plan", "/api/dashboard/chats", "/api/dashboard/projects",
            "/api/integrations/connected", "/api/integrations/claude",
            "/api/assistant/alerts", "/api/audio/transcribe", "/api/ai/usage",
            "/api/knowledge", "/api/knowledge/search", "/api/memories",
            "/api/insights/overview", "/api/automations", "/api/cloud-computer/sessions",
            "/api/work/coworkers", "/api/work/missions", "/api/work/missions/kill-switch",
            "/api/work/runs", "/api/work/tasks", "/api/work/pairing" -> true
            else -> route.matches(Regex("/api/(automations/[a-zA-Z0-9_-]+/run|work/(coworkers/[a-zA-Z0-9_-]+/(start|instruct)|missions/[a-zA-Z0-9_-]+/run))")) ||
                route.startsWith("/api/dashboard/chats/") || route.startsWith("/api/assistant/alerts/") ||
                route.startsWith("/api/chat/voice-notes/")
        }
        return if (origin == RearvyConfigStore.PROD_URL && hosted) {
            "https://rearvy-chat.sinaan030.workers.dev$path"
        } else "$origin$path"
    }

    suspend inline fun <reified T> get(path: String): T = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(endpoint(path))
            .get()
            .build()
        executeJson(request)
    }

    suspend fun getVoiceNote(path: String): ByteArray = suspendCancellableCoroutine { continuation ->
        val call = client.newCall(Request.Builder().url(endpoint(path)).get().build())
        call.timeout().timeout(40, TimeUnit.SECONDS)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resumeWith(Result.failure(e))
            }

            override fun onResponse(call: Call, response: Response) {
                continuation.resumeWith(runCatching {
                    response.use {
                        val body = it.body
                        if (!it.isSuccessful || body == null || body.contentType()?.toString() != "audio/mpeg") {
                            throw IOException("Voice note unavailable.")
                        }
                        val source = body.source()
                        if (source.request(512L * 1024 + 1) || source.exhausted()) throw IOException("Invalid voice note.")
                        source.readByteArray()
                    }
                })
            }
        })
    }

    suspend inline fun <reified T> postJson(path: String, body: JsonElement): T =
        withContext(Dispatchers.IO) {
            val mediaType = "application/json; charset=utf-8".toMediaType()
            val request = Request.Builder()
                .url(endpoint(path))
                .post(body.toString().toRequestBody(mediaType))
                .build()
            executeJson(request)
        }

    suspend inline fun <reified T> patchJson(path: String, body: JsonElement): T =
        withContext(Dispatchers.IO) {
            val mediaType = "application/json; charset=utf-8".toMediaType()
            val request = Request.Builder()
                .url(endpoint(path))
                .patch(body.toString().toRequestBody(mediaType))
                .build()
            executeJson(request)
        }

    suspend inline fun <reified T> delete(path: String): T = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(endpoint(path))
            .delete()
            .build()
        executeJson(request)
    }

    suspend fun uploadStaffingFile(name: String, bytes: ByteArray, prompt: String, batch: String): String = withContext(Dispatchers.IO) {
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("prompt", prompt)
            .addFormDataPart("batch", batch)
            .addFormDataPart("file", name, bytes.toRequestBody("application/octet-stream".toMediaType()))
            .build()
        val result = executeJson<JsonObject>(Request.Builder().url(endpoint("/api/manpower")).post(body).build())
        result.getValue("file").jsonPrimitive.content
    }

    suspend fun saveStaffingFile(input: JsonObject, resolver: android.content.ContentResolver, uri: android.net.Uri) =
        withContext(Dispatchers.IO) {
            val body = input.toString().toRequestBody("application/json".toMediaType())
            val request = Request.Builder().url(endpoint("/api/manpower")).post(body).build()
            client.newCall(request).execute().use { response ->
                check(response.isSuccessful) { "This file is unavailable. Check your permissions." }
                checkNotNull(resolver.openOutputStream(uri)).use { output ->
                    checkNotNull(response.body).byteStream().copyTo(output)
                }
            }
        }

    suspend fun postMultipartAudio(path: String, wavBytes: ByteArray, fileName: String = "rearvy-voice.wav"): String {
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("file", fileName, wavBytes.toRequestBody("audio/wav".toMediaType()))
            .build()
        val request = Request.Builder().url(endpoint(path)).post(body).build()
        return suspendCancellableCoroutine { continuation ->
            val call = client.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    continuation.resumeWith(Result.failure(e))
                }

                override fun onResponse(call: Call, response: Response) {
                    continuation.resumeWith(runCatching {
                        response.use {
                            val raw = it.body?.string().orEmpty()
                            if (!it.isSuccessful) {
                                throw RearvyApiException(it.code, extractErrorMessage(raw, it.code))
                            }
                            raw
                        }
                    })
                }
            })
        }
    }

    @PublishedApi
    internal fun executeRaw(request: Request): String {
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw RearvyApiException(response.code, extractErrorMessage(raw, response.code))
            }
            return raw
        }
    }

    inline fun <reified T> executeJson(request: Request): T {
        val raw = executeRaw(request)
        return json.decodeFromString(raw)
    }

    suspend fun cancelAnswer(id: String) = withContext(Dispatchers.IO) {
        val payload = buildJsonObject { put("cancelAnswer", id) }
        val request = Request.Builder().url(endpoint("/api/chat"))
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()
        executeRaw(request)
        Unit
    }

    fun streamChat(
        chatId: String?,
        projectId: String?,
        messagesPayload: JsonArray,
        aiModel: String,
        permissionMode: String,
        thinkingMode: Boolean,
        surface: String? = null,
        giphyGifId: String? = null,
        giphyGifOnly: Boolean = false,
        giphyGifTitle: String? = null,
        mariaFamiliarity: String? = null,
        onBackgroundAnswer: (String) -> Unit = {}
    ): Flow<ChatStreamEvent> = callbackFlow {
        val payload = buildJsonObject {
            put("messages", messagesPayload)
            if (!chatId.isNullOrBlank()) put("chatId", chatId)
            if (!projectId.isNullOrBlank()) put("projectId", projectId)
            put("aiModel", aiModel)
            put("chatPermissionMode", permissionMode)
            put("thinkingMode", thinkingMode)
            put("timeZone", java.time.ZoneId.systemDefault().id)
            if (!surface.isNullOrBlank()) put("surface", surface)
            if (surface == "maria-chat" && mariaFamiliarity != null) put("mariaFamiliarity", mariaFamiliarity)
            if (giphyGifId != null) {
                put("giphyGifId", giphyGifId)
                put("giphyGifOnly", giphyGifOnly)
                giphyGifTitle?.takeIf { it.isNotBlank() }?.let { put("giphyGifTitle", it.take(160)) }
            }
        }

        val request = Request.Builder()
            .url(endpoint("/api/chat"))
            .header("Accept", "text/event-stream")
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        val call: Call = client.newCall(request)
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (!call.isCanceled()) {
                    trySend(ChatStreamEvent.Error(e.message ?: "Network error while streaming."))
                }
                close()
            }

            override fun onResponse(call: Call, response: Response) {
                response.use { res ->
                    if (!res.isSuccessful) {
                        val raw = res.body?.string().orEmpty()
                        val isMissingChatService = res.code == 404 &&
                            res.body?.contentType()?.let { it.type == "text" && it.subtype == "html" } == true
                        val message = if (isMissingChatService) {
                            "Maria’s chat service is temporarily unavailable. Try again in a bit."
                        } else {
                            extractErrorMessage(raw, res.code)
                        }
                        trySend(ChatStreamEvent.Error(message))
                        close()
                        return
                    }

                    val source = res.body?.charStream()
                    if (source == null) {
                        trySend(ChatStreamEvent.Error("Empty response stream."))
                        close()
                        return
                    }

                    res.header("X-Rearvy-Background")
                        ?.takeIf { it.matches(Regex("[a-f0-9-]{36}")) }
                        ?.let(onBackgroundAnswer)
                    val reader = BufferedReader(source)
                    var lastChatId = chatId
                    var voiceNote = false
                    var terminalEmitted = false
                    try {
                        var line: String?
                        while (reader.readLine().also { line = it } != null) {
                            val current = line?.trimEnd() ?: continue
                            if (current.isEmpty() || current.startsWith(":")) continue
                            if (!current.startsWith("data:")) continue

                            val dataStr = current.removePrefix("data:").trim()
                            if (dataStr == "[DONE]") {
                                if (!terminalEmitted) {
                                    terminalEmitted = true
                                    trySend(ChatStreamEvent.Finished(lastChatId, voiceNote))
                                }
                                break
                            }

                            val obj = runCatching {
                                json.parseToJsonElement(dataStr).jsonObject
                            }.getOrNull() ?: continue

                            val eventType = obj["type"]?.jsonPrimitive?.content.orEmpty()
                            val metadata = obj["messageMetadata"] as? JsonObject
                            val metaChatId = metadata?.get("chatId")?.let {
                                (it as? JsonPrimitive)?.content
                            }
                            if (!metaChatId.isNullOrBlank()) {
                                lastChatId = metaChatId
                            }
                            if (metadata?.get("voiceNote") == JsonPrimitive(true)) voiceNote = true
                            val userMsgReaction = (metadata?.get("userMessageReaction") as? JsonPrimitive)?.content
                            if (!userMsgReaction.isNullOrBlank()) {
                                val targetUserMsgId = (metadata["userMessageId"] as? JsonPrimitive)?.content
                                trySend(ChatStreamEvent.UserReaction(targetUserMsgId, userMsgReaction))
                            }

                            when (eventType) {
                                "start" -> {
                                    val msgId = (obj["messageId"] as? JsonPrimitive)?.content
                                    trySend(ChatStreamEvent.Started(lastChatId, msgId))
                                }
                                "text-delta" -> {
                                    val delta = (obj["delta"] as? JsonPrimitive)?.content.orEmpty()
                                    if (delta.isNotEmpty()) {
                                        trySend(ChatStreamEvent.TextDelta(delta))
                                    }
                                }
                                "tool-input-available" -> {
                                    val callId = (obj["toolCallId"] as? JsonPrimitive)?.content.orEmpty()
                                    val toolName = (obj["toolName"] as? JsonPrimitive)?.content.orEmpty()
                                    trySend(ChatStreamEvent.ToolInput(callId, toolName, obj["input"]))
                                }
                                "tool-output-available" -> {
                                    val callId = (obj["toolCallId"] as? JsonPrimitive)?.content.orEmpty()
                                    trySend(ChatStreamEvent.ToolOutput(callId, obj["output"]))
                                }
                                "error" -> {
                                    val errMsg = (obj["errorText"] as? JsonPrimitive)?.content
                                        ?: (obj["error"] as? JsonPrimitive)?.content
                                        ?: "AI response failed."
                                    terminalEmitted = true
                                    trySend(ChatStreamEvent.Error(errMsg))
                                }
                                "finish" -> {
                                    if (!terminalEmitted) {
                                        terminalEmitted = true
                                        trySend(ChatStreamEvent.Finished(lastChatId, voiceNote))
                                    }
                                }
                            }
                        }
                        if (!terminalEmitted && !call.isCanceled()) {
                            terminalEmitted = true
                            trySend(ChatStreamEvent.Finished(lastChatId, voiceNote))
                        }
                    } catch (e: Exception) {
                        if (!call.isCanceled()) {
                            terminalEmitted = true
                            trySend(ChatStreamEvent.Error(e.message ?: "Stream interrupted."))
                        }
                    } finally {
                        close()
                    }
                }
            }
        })

        awaitClose { call.cancel() }
    }

    fun buildUserMessagesPayload(
        history: List<Pair<String, String>>,
        latestUserText: String,
        imageBase64DataUrl: String? = null,
        latestUserMessageId: String? = null,
        historyReactions: List<String?> = emptyList()
    ): JsonArray = buildJsonArray {
        history.forEachIndexed { index, (role, text) ->
            val reaction = historyReactions.getOrNull(index)?.takeIf { it.isNotBlank() }
            add(buildJsonObject {
                put("role", role)
                put("content", text)
                put("parts", buildJsonArray {
                    add(buildJsonObject {
                        put("type", "text")
                        put("text", text)
                    })
                })
                if (reaction != null) {
                    put("metadata", buildJsonObject {
                        put("userReaction", reaction)
                    })
                }
            })
        }
        add(buildJsonObject {
            if (latestUserMessageId != null) put("id", latestUserMessageId)
            put("role", "user")
            put("content", latestUserText)
            put("parts", buildJsonArray {
                if (latestUserText.isNotBlank()) {
                    add(buildJsonObject {
                        put("type", "text")
                        put("text", latestUserText)
                    })
                }
                if (!imageBase64DataUrl.isNullOrBlank()) {
                    add(buildJsonObject {
                        put("type", "file")
                        put("mediaType", imageBase64DataUrl.substringAfter("data:").substringBefore(';'))
                        put("url", imageBase64DataUrl)
                    })
                }
            })
        })
    }

    fun extractErrorMessage(raw: String, code: Int): String {
        val parsed = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        val msg = (parsed?.get("error") as? JsonPrimitive)?.content
            ?: (parsed?.get("message") as? JsonPrimitive)?.content
        return msg?.takeIf { it.isNotBlank() } ?: "Request failed ($code)"
    }
}
