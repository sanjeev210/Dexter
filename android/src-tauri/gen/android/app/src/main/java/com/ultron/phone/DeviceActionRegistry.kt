package com.ultron.phone

/**
 * Explicit registry of the instant device actions CommandPlugin may run.
 * Mirrors frontend/src/lib/commands.ts: unknown ids are rejected instead of
 * being treated as success, and sensitive actions need prior confirmation.
 */
object DeviceActionRegistry {
    data class ActionSpec(val id: String, val label: String, val sensitive: Boolean = false)

    val actions: List<ActionSpec> = listOf(
        ActionSpec("open", "open an app"),
        ActionSpec("settings", "open Android settings"),
        ActionSpec("alarm", "set an alarm"),
        ActionSpec("timer", "start a timer"),
        ActionSpec("remindat", "set a reminder"),
        ActionSpec("remindin", "set a reminder"),
        ActionSpec("pause", "pause music"),
        ActionSpec("play", "play music"),
        ActionSpec("next", "skip to the next track"),
        ActionSpec("previous", "go to the previous track"),
        ActionSpec("louder", "turn the volume up"),
        ActionSpec("quieter", "turn the volume down"),
        ActionSpec("volume", "set the volume"),
        ActionSpec("torch", "switch the flashlight"),
        ActionSpec("battery", "read the battery"),
        ActionSpec("call", "open the dialer", sensitive = true),
        ActionSpec("playthis", "search for music"),
        ActionSpec("toofar", "set a reminder further ahead"),
    )

    private val byId: Map<String, ActionSpec> = actions.associateBy { it.id }

    fun find(id: String): ActionSpec? = byId[id]

    fun isKnown(id: String): Boolean = id in byId

    fun isSensitive(id: String): Boolean = byId[id]?.sensitive == true

    /** Why the native side must reject this call, or null when it may run. */
    fun blockReason(id: String, confirmed: Boolean): String? {
        val spec = byId[id] ?: return "Unknown action: $id"
        if (spec.sensitive && !confirmed) return "This action needs your confirmation first."
        return null
    }
}
