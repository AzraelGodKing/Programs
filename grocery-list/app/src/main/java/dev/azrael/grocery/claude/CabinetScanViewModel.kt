package dev.azrael.grocery.claude

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import dev.azrael.grocery.GroceryApp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed interface ScanState {
    /** No photo yet. */
    data object Start : ScanState

    /** Claude app mode: the photo was handed to Claude; waiting for the reply to be shared or pasted. */
    data class SentToApp(val photo: Uri) : ScanState

    /** Copying a picked photo in; it may have to download from the cloud first. */
    data object Opening : ScanState
    data object Working : ScanState
    data class Review(val items: List<String>, val note: String) : ScanState
    data class Failed(val message: String) : ScanState
}

/** Photo of a cupboard or fridge → Claude lists the items → the user reviews → they go in the Cabinet. */
class CabinetScanViewModel(
    private val app: Application,
    val settings: ClaudeSettings,
    private val nano: () -> GeminiNano,
) : AndroidViewModel(app) {
    private val _state = MutableStateFlow<ScanState>(ScanState.Start)
    val state: StateFlow<ScanState> = _state.asStateFlow()

    private var job: Job? = null

    /** A photo was picked from another app: copies it in off the main thread, then carries on as [onPhoto]. */
    fun onPickedPhoto(picked: Uri, sendToApp: (Uri) -> Unit) {
        job?.cancel()
        _state.value = ScanState.Opening
        job = viewModelScope.launch {
            val photo = try {
                withContext(Dispatchers.IO) { Photos.copyIn(app, picked) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ensureActive() // cancelled while copying: drop the late error
                _state.value = ScanState.Failed("Couldn't open that photo. Check your connection if it's stored online, or pick another.")
                return@launch
            }
            onPhoto(photo, sendToApp)
        }
    }

    /** A photo is ready to read. API mode scans it here; Claude app mode hands it over. */
    fun onPhoto(photo: Uri, sendToApp: (Uri) -> Unit) {
        val config = settings.config.value
        if (!config.enabled) {
            _state.value = ScanState.Start
            return
        }
        if (!config.inApp) {
            sendToApp(photo)
            _state.value = ScanState.SentToApp(photo)
            return
        }
        if (config.usesApi && !config.hasKey) {
            _state.value = ScanState.Failed("Add your API key in AI settings, or switch to the Claude app.")
            return
        }
        job?.cancel()
        _state.value = ScanState.Working
        job = viewModelScope.launch {
            _state.value = try {
                val scan = if (config.onDevice) {
                    val nano = nano()
                    nano.ensureReady()
                    val bitmap = withContext(Dispatchers.IO) { Photos.loadBitmap(app, photo, maxEdge = 1024) }
                    nano.identifyItems(bitmap)
                } else {
                    withContext(Dispatchers.IO) {
                        val jpeg = Photos.loadJpeg(app, photo)
                        ClaudeRecipeClient(config.apiKey, config.model).use { it.identifyItems(jpeg) }
                    }
                }
                review(scan)
            } catch (e: ClaudeException) {
                ensureActive()
                ScanState.Failed(e.message ?: "Something went wrong.")
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                ScanState.Failed("Couldn't scan the photo: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    /** Claude's reply from the Claude app, shared or pasted back in. */
    fun onReplyText(text: String) {
        job?.cancel()
        if (text.contains(CabinetScan.PHOTO_INSTRUCTIONS.lineSequence().first())) {
            _state.value = ScanState.Failed("That's the prompt sent to Claude, not its reply. Copy Claude's answer and paste that.")
            return
        }
        _state.value = review(CabinetScan.parseReplyText(text))
    }

    private fun review(scan: CabinetScan): ScanState {
        val items = scan.cleanItems
        return if (items.isEmpty()) {
            ScanState.Failed(scan.note.ifBlank { "${settings.config.value.assistant} didn't find any groceries in that photo." })
        } else {
            ScanState.Review(items, scan.note)
        }
    }

    fun reset() {
        job?.cancel()
        _state.value = ScanState.Start
    }

    companion object {
        val Factory = viewModelFactory {
            initializer {
                val app = this[APPLICATION_KEY] as GroceryApp
                CabinetScanViewModel(app, app.claudeSettings) { app.nano }
            }
        }
    }
}
