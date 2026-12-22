package dev.azrael.grocery.update

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import dev.azrael.grocery.BuildConfig
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

sealed interface UpdateState {
    data object Idle : UpdateState

    /** [manual] when the user asked for it, so it shows; the launch check stays out of sight. */
    data class Checking(val manual: Boolean) : UpdateState
    data object UpToDate : UpdateState
    data class Available(val update: AvailableUpdate) : UpdateState
    data class Downloading(val update: AvailableUpdate, val progress: Float) : UpdateState
    data class ReadyToInstall(val update: AvailableUpdate, val apk: File) : UpdateState
    data class Failed(val message: String) : UpdateState
}

class UpdateViewModel(private val app: Application) : AndroidViewModel(app) {
    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    private var job: Job? = null

    val currentBuild: Int = BuildConfig.VERSION_CODE
    val versionName: String = BuildConfig.VERSION_NAME

    init {
        check(manual = false)
    }

    /**
     * [manual] checks show that they're running and report "up to date" and errors; the quiet launch check only
     * speaks up for an update. Asking while the quiet check is still running turns that one into a manual check.
     */
    fun check(manual: Boolean) {
        val current = _state.value
        if (current is UpdateState.Downloading) return
        if (current is UpdateState.Checking) {
            if (manual) _state.value = UpdateState.Checking(manual = true)
            return
        }
        _state.value = UpdateState.Checking(manual)
        job = viewModelScope.launch {
            val result = try {
                UpdateClient.findNewer(currentBuild)?.let { UpdateState.Available(it) } ?: UpdateState.UpToDate
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ensureActive() // cancelled while waiting: drop the late error
                UpdateState.Failed("Couldn't reach GitHub: ${e.message ?: "unknown error"}")
            }
            val asked = (_state.value as? UpdateState.Checking)?.manual == true
            _state.value = if (asked || result is UpdateState.Available) result else UpdateState.Idle
        }
    }

    fun download(update: AvailableUpdate) {
        job?.cancel()
        _state.value = UpdateState.Downloading(update, 0f)
        job = viewModelScope.launch {
            _state.value = try {
                val apk = UpdateClient.download(app, update) { p ->
                    // Reported from the download thread, so it can arrive just after a cancel: never reopen the dialog.
                    _state.update { if (it is UpdateState.Downloading) it.copy(progress = p) else it }
                }
                UpdateState.ReadyToInstall(update, apk)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ensureActive() // cancelled while waiting: drop the late error
                UpdateState.Failed("Download failed: ${e.message ?: "unknown error"}")
            }
        }
    }

    /** Returns false when Android still needs the "install unknown apps" permission. */
    fun install(apk: File): Boolean {
        if (!UpdateClient.canInstall(app)) {
            UpdateClient.openInstallPermissionSettings(app)
            return false
        }
        UpdateClient.install(app, apk)
        return true
    }

    /** Closes the update dialog, stopping a check or download that's still running. */
    fun dismiss() {
        job?.cancel()
        _state.value = UpdateState.Idle
    }

    companion object {
        val Factory = viewModelFactory {
            initializer { UpdateViewModel(this[APPLICATION_KEY]!!) }
        }
    }
}
