package dev.azrael.grocery.claude

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Which AI the app uses, and how. Subscription sign-in isn't allowed in third-party apps, so "Claude app"
 * hands off instead. [ON_DEVICE] isn't Claude at all: it's Google's Gemini Nano running on the phone.
 */
enum class ClaudeMode(val label: String) {
    /** Hand the request or photo to the official Claude app (your Pro/Max plan); share the reply back. */
    CLAUDE_APP("Claude app (your subscription)"),

    /** Call the Claude API in the background with your own API key, billed per use. */
    API_KEY("Claude API key"),

    /** Gemini Nano inside Android (AICore): free, offline, on supported phones only, and less capable. */
    ON_DEVICE("Gemini Nano on this phone (free)");

    companion object {
        fun fromName(name: String?): ClaudeMode = entries.firstOrNull { it.name == name } ?: CLAUDE_APP
    }
}

data class ClaudeConfig(
    /** Off by default. When off the app never contacts Anthropic and hides every Claude button. */
    val enabled: Boolean = false,
    val apiKey: String = "",
    val model: ClaudeModel = ClaudeModel.DEFAULT,
    val mode: ClaudeMode = ClaudeMode.CLAUDE_APP,
) {
    val hasKey: Boolean get() = apiKey.isNotBlank()

    /** True when requests run inside this app through the API. */
    val usesApi: Boolean get() = mode == ClaudeMode.API_KEY

    /** True when requests run on the phone with Gemini Nano. */
    val onDevice: Boolean get() = mode == ClaudeMode.ON_DEVICE

    /** True when the answer comes back inside this app (API or on-device), not through the Claude app. */
    val inApp: Boolean get() = usesApi || onDevice

    /** Name shown on buttons and progress text. */
    val assistant: String get() = if (onDevice) "Gemini Nano" else "Claude"
}

/**
 * Claude on/off, API key and model, kept in this app's private storage on the phone.
 * The API key is encrypted with a key held in the Android Keystore ([SecretBox]), and the file is
 * excluded from Android backups (see res/xml/backup_rules.xml), so the key never leaves the device
 * except in requests to api.anthropic.com.
 */
class ClaudeSettings(
    private val prefs: SharedPreferences,
    private val box: SecretBox,
) {
    constructor(context: Context) : this(context.getSharedPreferences(FILE, Context.MODE_PRIVATE), KeystoreSecretBox())

    private val _config = MutableStateFlow(read())
    val config: StateFlow<ClaudeConfig> = _config.asStateFlow()

    fun setEnabled(enabled: Boolean) = edit { copy(enabled = enabled) }
    fun setApiKey(key: String) = edit { copy(apiKey = key.trim()) }
    fun setModel(model: ClaudeModel) = edit { copy(model = model) }
    fun setMode(mode: ClaudeMode) = edit { copy(mode = mode) }

    private fun edit(change: ClaudeConfig.() -> ClaudeConfig) {
        val next = _config.value.change()
        val editor = prefs.edit()
            .putBoolean(KEY_ENABLED, next.enabled)
            .putString(KEY_MODEL, next.model.id)
            .putString(KEY_MODE, next.mode.name)
        if (next.apiKey != _config.value.apiKey) {
            if (next.apiKey.isBlank()) editor.remove(KEY_API_KEY_SEALED) else editor.putString(KEY_API_KEY_SEALED, box.seal(next.apiKey))
        }
        editor.apply()
        _config.value = next
    }

    private fun read(): ClaudeConfig {
        val apiKey = readApiKey()
        return ClaudeConfig(
            enabled = prefs.getBoolean(KEY_ENABLED, false),
            apiKey = apiKey,
            model = ClaudeModel.fromId(prefs.getString(KEY_MODEL, null)),
            // Anyone who saved a key before modes existed keeps using it.
            mode = prefs.getString(KEY_MODE, null)?.let { ClaudeMode.fromName(it) }
                ?: if (apiKey.isBlank()) ClaudeMode.CLAUDE_APP else ClaudeMode.API_KEY,
        )
    }

    /**
     * Reads the sealed key. A plain-text key left by an older version is sealed and the plain copy removed.
     * A sealed key that can no longer be opened (the Keystore key was reset) is dropped, so the user is asked again.
     */
    private fun readApiKey(): String {
        val legacy = prefs.getString(KEY_API_KEY, null)
        if (legacy != null) {
            val editor = prefs.edit().remove(KEY_API_KEY)
            if (legacy.isNotBlank()) editor.putString(KEY_API_KEY_SEALED, box.seal(legacy))
            editor.apply()
            return legacy
        }
        val sealed = prefs.getString(KEY_API_KEY_SEALED, null) ?: return ""
        return box.open(sealed) ?: "".also { prefs.edit().remove(KEY_API_KEY_SEALED).apply() }
    }

    companion object {
        /** Must match the exclude entries in res/xml/backup_rules.xml and data_extraction_rules.xml. */
        const val FILE = "claude_settings"
        private const val KEY_ENABLED = "enabled"

        /** Plain-text key written by older versions; moved to [KEY_API_KEY_SEALED] on first read. */
        private const val KEY_API_KEY = "api_key"
        private const val KEY_API_KEY_SEALED = "api_key_sealed"
        private const val KEY_MODEL = "model"
        private const val KEY_MODE = "mode"
    }
}
