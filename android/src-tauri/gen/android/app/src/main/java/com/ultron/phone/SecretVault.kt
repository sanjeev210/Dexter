package com.ultron.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The encrypted key vault shared by the app's UI (BrainPlugin) and the
 * accessibility service (PilotService). One lock serialises reads and writes
 * so a vision request reads the same keys the settings screen saved.
 */
object SecretVault {
    private const val PREFS = "ultron_vault"
    private const val ALIAS = "com.ultron.phone.vault"
    private const val IV = "iv"
    private const val CT = "ct"
    private val lock = Any()

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    /** Returns the decrypted JSON, or "" when nothing is stored / it cannot be read. */
    fun read(context: Context): String = synchronized(lock) {
        try {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val ivB64 = prefs.getString(IV, null)
            val ctB64 = prefs.getString(CT, null)
            if (ivB64.isNullOrEmpty() || ctB64.isNullOrEmpty()) return ""
            val iv = Base64.decode(ivB64, Base64.NO_WRAP)
            val ct = Base64.decode(ctB64, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (e: Exception) {
            Log.w("Ultron", "Vault read", e)
            ""
        }
    }

    /** Encrypts and replaces the vault. An empty [data] clears it. Throws on failure. */
    fun write(context: Context, data: String) = synchronized(lock) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (data.isEmpty()) {
            prefs.edit().clear().commit()
        } else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val ct = cipher.doFinal(data.toByteArray(Charsets.UTF_8))
            prefs.edit()
                .putString(IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .putString(CT, Base64.encodeToString(ct, Base64.NO_WRAP))
                .commit()
        }
    }
}
