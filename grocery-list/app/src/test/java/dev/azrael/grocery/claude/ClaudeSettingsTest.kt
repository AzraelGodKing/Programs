package dev.azrael.grocery.claude

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ClaudeSettingsTest {
    @Test fun keyIsStoredSealed() {
        val prefs = MemoryPrefs()
        ClaudeSettings(prefs, FakeBox).setApiKey(" sk-ant-123 ")

        assertNull(prefs.values["api_key"])
        assertEquals("sealed:sk-ant-123", prefs.values["api_key_sealed"])
        assertEquals("sk-ant-123", ClaudeSettings(prefs, FakeBox).config.value.apiKey)
    }

    @Test fun plainKeyFromOlderVersionIsSealedOnRead() {
        val prefs = MemoryPrefs(mutableMapOf("api_key" to "sk-ant-old"))
        val settings = ClaudeSettings(prefs, FakeBox)

        assertEquals("sk-ant-old", settings.config.value.apiKey)
        assertEquals(ClaudeMode.API_KEY, settings.config.value.mode)
        assertFalse(prefs.values.containsKey("api_key"))
        assertEquals("sealed:sk-ant-old", prefs.values["api_key_sealed"])
    }

    @Test fun blankPlainKeyIsDropped() {
        val prefs = MemoryPrefs(mutableMapOf("api_key" to ""))
        val settings = ClaudeSettings(prefs, FakeBox)

        assertEquals("", settings.config.value.apiKey)
        assertEquals(ClaudeMode.CLAUDE_APP, settings.config.value.mode)
        assertTrue(prefs.values.isEmpty())
    }

    @Test fun unreadableSealedKeyIsCleared() {
        val prefs = MemoryPrefs(mutableMapOf("api_key_sealed" to "garbage"))
        val settings = ClaudeSettings(prefs, FakeBox)

        assertEquals("", settings.config.value.apiKey)
        assertFalse(prefs.values.containsKey("api_key_sealed"))
    }

    @Test fun clearingTheKeyRemovesIt() {
        val prefs = MemoryPrefs()
        val settings = ClaudeSettings(prefs, FakeBox)
        settings.setApiKey("sk-ant-123")
        settings.setApiKey("")

        assertFalse(prefs.values.containsKey("api_key_sealed"))
    }

    @Test fun otherSettingsDoNotResealTheKey() {
        val prefs = MemoryPrefs()
        val box = CountingBox()
        val settings = ClaudeSettings(prefs, box)
        settings.setApiKey("sk-ant-123")
        settings.setEnabled(true)
        settings.setMode(ClaudeMode.API_KEY)

        assertEquals(1, box.sealed)
        assertEquals(true, prefs.values["enabled"])
    }

    private object FakeBox : SecretBox {
        override fun seal(plain: String) = "sealed:$plain"
        override fun open(sealed: String) = sealed.removePrefix("sealed:").takeIf { it != sealed }
    }

    private class CountingBox : SecretBox {
        var sealed = 0
        override fun seal(plain: String): String {
            sealed++
            return FakeBox.seal(plain)
        }
        override fun open(sealed: String) = FakeBox.open(sealed)
    }

    /** Just enough SharedPreferences for ClaudeSettings, backed by a map. */
    private class MemoryPrefs(val values: MutableMap<String, Any?> = mutableMapOf()) : SharedPreferences {
        override fun getAll(): MutableMap<String, *> = values
        override fun getString(key: String, defValue: String?) = values[key] as String? ?: defValue
        override fun getStringSet(key: String, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String, defValue: Int) = values[key] as Int? ?: defValue
        override fun getLong(key: String, defValue: Long) = values[key] as Long? ?: defValue
        override fun getFloat(key: String, defValue: Float) = values[key] as Float? ?: defValue
        override fun getBoolean(key: String, defValue: Boolean) = values[key] as Boolean? ?: defValue
        override fun contains(key: String) = values.containsKey(key)
        override fun edit(): SharedPreferences.Editor = Editor()
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {}

        inner class Editor : SharedPreferences.Editor {
            private val puts = mutableMapOf<String, Any?>()
            private val removes = mutableSetOf<String>()
            private var clear = false

            override fun putString(key: String, value: String?) = also { puts[key] = value }
            override fun putStringSet(key: String, values: MutableSet<String>?) = also { puts[key] = values }
            override fun putInt(key: String, value: Int) = also { puts[key] = value }
            override fun putLong(key: String, value: Long) = also { puts[key] = value }
            override fun putFloat(key: String, value: Float) = also { puts[key] = value }
            override fun putBoolean(key: String, value: Boolean) = also { puts[key] = value }
            override fun remove(key: String) = also { removes.add(key) }
            override fun clear() = also { clear = true }
            override fun commit(): Boolean {
                save()
                return true
            }
            override fun apply() = save()

            private fun save() {
                if (clear) values.clear()
                removes.forEach { values.remove(it) }
                values.putAll(puts)
            }
        }
    }
}
