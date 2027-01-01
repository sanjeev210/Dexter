package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceActionRegistryTest {
    @Test fun mirrorsTheFrontendActionRegistry() {
        val ids = DeviceActionRegistry.actions.map { it.id }
        assertEquals(ids.size, ids.toSet().size)
        assertEquals(
            listOf(
                "open", "settings", "alarm", "timer", "remindat", "remindin", "pause", "play", "next",
                "previous", "louder", "quieter", "volume", "torch", "battery", "call", "playthis", "toofar",
            ),
            ids,
        )
        assertNotNull(DeviceActionRegistry.find("open"))
        assertNull(DeviceActionRegistry.find("not-a-real-action"))
        assertFalse(DeviceActionRegistry.isKnown("not-a-real-action"))
    }

    @Test fun sensitiveActionsNeedExplicitConfirmationAndUnknownActionsAreRejected() {
        assertTrue(DeviceActionRegistry.isSensitive("call"))
        assertEquals("open the dialer", DeviceActionRegistry.find("call")?.label)
        assertNotNull(DeviceActionRegistry.blockReason("call", confirmed = false))
        assertNull(DeviceActionRegistry.blockReason("call", confirmed = true))
        assertNull(DeviceActionRegistry.blockReason("torch", confirmed = false))
        assertNotNull(DeviceActionRegistry.blockReason("not-a-real-action", confirmed = true))
        assertTrue(DeviceActionRegistry.blockReason("not-a-real-action", confirmed = true)!!.contains("Unknown"))
    }
}
