package com.rearvy.android.ui.screens

import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.decode.GifDecoder
import coil.decode.ImageDecoderDecoder
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.rearvy.android.R
import com.rearvy.android.data.model.MariaReactionGif
import com.rearvy.android.data.network.GiphyCatalog
import com.rearvy.android.data.network.GifRequestFailure
import com.rearvy.android.data.network.GiphyResult
import com.rearvy.android.ui.theme.RearvyColors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatGifPicker(
    onDismiss: () -> Unit,
    onSelectGiphy: (GiphyResult) -> Unit
) {
    var query by remember { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Color.Black) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it.take(50) },
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                singleLine = true,
                label = { Text("Search GIFs") }
            )
            if (GiphyCatalog.available) {
                key(query) { GiphyGrid(query, onSelectGiphy) }
                Box(
                    Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp),
                    contentAlignment = Alignment.CenterEnd
                ) {
                    GiphyAttribution()
                }
            } else {
                Text(
                    "GIF search is unavailable in this build.",
                    color = RearvyColors.TextSecondary,
                    modifier = Modifier.padding(vertical = 16.dp)
                )
            }
        }
    }
}

@Composable
private fun GiphyGrid(query: String, onSelect: (GiphyResult) -> Unit) {
    var items by remember { mutableStateOf<List<GiphyResult>>(emptyList()) }
    var offset by remember { mutableStateOf<Int?>(0) }
    var nextOffset by remember { mutableStateOf<Int?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableStateOf(0) }

    LaunchedEffect(offset, retry) {
        val requested = offset ?: return@LaunchedEffect
        failure = null
        if (requested == 0 && query.isNotBlank()) delay(320)
        try {
            val page = GiphyCatalog.page(query, requested)
            items = (items + page.items).distinctBy { it.id }
            nextOffset = page.next
            offset = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = (error as? GifRequestFailure)?.message ?: "Couldn’t load GIFs. Retry"
        }
    }

    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        modifier = Modifier.height(290.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        items(items, key = { it.id }) { gif ->
            PickerGifImage(gif.preview ?: gif.media, gif.title, Modifier.gifTile { onSelect(gif) }, remote = true)
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                when {
                    failure != null -> TextButton(onClick = { retry++ }) { Text(failure.orEmpty()) }
                    offset != null -> CircularProgressIndicator()
                    nextOffset != null -> TextButton(onClick = { offset = nextOffset }) { Text("More GIFs") }
                    items.isEmpty() -> Text("No GIFs found", color = RearvyColors.TextSecondary)
                }
            }
        }
    }
}

private fun Modifier.gifTile(onClick: () -> Unit): Modifier = fillMaxWidth().height(96.dp)
    .clip(androidx.compose.foundation.shape.RoundedCornerShape(RearvyColors.RadiusMd))
    .background(RearvyColors.Muted).clickable(role = Role.Button, onClick = onClick)

@Composable
private fun GiphyAttribution() {
    Image(painterResource(R.drawable.powered_by_giphy), "Powered by GIPHY", Modifier.width(100.dp))
}

@Composable
internal fun GiphyChatGif(id: String, modifier: Modifier = Modifier) {
    val gif by produceState<GiphyResult?>(null, id) {
        value = try {
            GiphyCatalog.resolve(id)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }
    Column {
        PickerGifImage(gif?.media, gif?.title ?: "GIPHY GIF", modifier, remote = true)
        GiphyAttribution()
    }
}

@Composable
internal fun MariaChatReactionGif(reaction: MariaReactionGif, messageId: String, modifier: Modifier) {
    val media by produceState<String?>(null, reaction, messageId) {
        value = null
        if (!GiphyCatalog.available) return@produceState
        val query = when (reaction) {
            MariaReactionGif.WAVE -> "friendly wave"
            MariaReactionGif.LAUGH -> "funny laughing reaction"
            MariaReactionGif.CELEBRATE -> "funny celebration reaction"
        }
        try {
            val candidates = GiphyCatalog.page(query, 0).items.mapNotNull { it.media }.take(8)
            if (candidates.isNotEmpty()) value = candidates[Math.floorMod(messageId.hashCode(), candidates.size)]
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The bundled animation is already visible.
        }
    }
    Column {
        PickerGifImage(media ?: reaction.resource, reaction.title, modifier, remote = media != null,
            fallbackResource = reaction.resource)
        if (media != null) GiphyAttribution()
    }
}

@Composable
internal fun PickerGifImage(
    data: Any?, title: String, modifier: Modifier, remote: Boolean = false, fallbackResource: Int? = null
) {
    val context = LocalContext.current
    val request = remember(context, data, remote) {
        data?.let {
            ImageRequest.Builder(context).data(it)
                .decoderFactory(if (Build.VERSION.SDK_INT >= 28) ImageDecoderDecoder.Factory() else GifDecoder.Factory())
                .apply {
                    if (remote) {
                        diskCachePolicy(CachePolicy.DISABLED)
                        memoryCachePolicy(CachePolicy.DISABLED)
                    }
                }.build()
        }
    }
    var failed by remember(data) { mutableStateOf(false) }
    Box(modifier, contentAlignment = Alignment.Center) {
        if (failed && fallbackResource != null && data != fallbackResource) {
            PickerGifImage(fallbackResource, title, Modifier.fillMaxSize())
        } else if (request == null || failed) {
            Text(title, color = RearvyColors.TextSecondary, fontSize = 12.sp)
        } else {
            AsyncImage(request, title, Modifier.fillMaxSize(), contentScale = ContentScale.Fit, onError = { failed = true })
        }
    }
}
