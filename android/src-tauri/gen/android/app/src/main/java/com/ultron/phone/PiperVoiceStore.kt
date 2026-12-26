package com.ultron.phone

import android.content.Context
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream

/** A progress update for an offline Piper voice download (mapped to the JS `piperProgress` event). */
data class PiperProgressEvent(
    val language: String,
    val phase: String,
    val received: Long = 0,
    val total: Long = 0,
    val percent: Int = 0,
    val message: String = "",
)

/**
 * Downloads, verifies and extracts Piper model archives into app-private storage.
 * Models are never bundled in the APK; they live under files/piper/<language>/.
 */
class PiperVoiceStore(context: Context) {
    private val filesDir: File = context.applicationContext.filesDir
    private val cacheDir: File = context.applicationContext.cacheDir
    private val locks = ConcurrentHashMap<String, Any>()

    private fun lockFor(spec: PiperModelSpec): Any = locks.getOrPut(spec.language) { Any() }

    fun isInstalled(spec: PiperModelSpec): Boolean = PiperModels.isInstalled(filesDir, spec)

    fun modelDir(spec: PiperModelSpec): File = PiperModels.modelDir(filesDir, spec)

    /**
     * Ensure the model is on disk, downloading and verifying it if needed.
     * Progress callbacks run on the calling thread. [isActive] lets Stop cancel
     * an in-progress download; throws IOException on failure or cancellation.
     */
    fun ensureModel(
        spec: PiperModelSpec,
        isActive: () -> Boolean = { true },
        onProgress: (PiperProgressEvent) -> Unit,
    ): File = synchronized(lockFor(spec)) {
        val dest = modelDir(spec)
        if (PiperModels.isInstalled(filesDir, spec)) return dest

        val cache = File(cacheDir, "piper-download").apply { mkdirs() }
        val archive = File(cache, spec.archiveName)
        val partial = File(cache, spec.archiveName + ".part")
        val temp = File(dest.parentFile, dest.name + ".tmp")
        try {
            if (!isActive()) throw IOException("stopped")
            if (!archive.isFile || !sha256(archive).equals(spec.sha256, ignoreCase = true)) {
                archive.delete()
                partial.delete()
                onProgress(PiperProgressEvent(spec.language, "download", 0, spec.bytes, 0))
                download(spec, partial, isActive, onProgress)
                if (!isActive()) throw IOException("stopped")
                val actual = sha256(partial)
                if (!actual.equals(spec.sha256, ignoreCase = true)) {
                    partial.delete()
                    throw IOException("checksum mismatch")
                }
                if (!partial.renameTo(archive)) throw IOException("could not keep downloaded voice")
            }

            if (!isActive()) throw IOException("stopped")
            onProgress(PiperProgressEvent(spec.language, "extract"))
            if (temp.exists()) temp.deleteRecursively()
            temp.mkdirs()
            extract(archive, temp, isActive)

            // The release archive normally has one top-level directory named after the model;
            // find the model's directory in case the archive layout changes.
            val root = temp.walkTopDown().firstOrNull { File(it, spec.modelFile).isFile }?.parentFile
                ?: File(temp, spec.rootDir).takeIf { it.isDirectory }
                ?: temp
            val source = if (root != temp) root else temp
            if (dest.exists()) dest.deleteRecursively()
            dest.parentFile?.mkdirs()
            if (!source.renameTo(dest)) source.copyRecursively(dest, overwrite = true)
            temp.deleteRecursively()
            if (!PiperModels.isInstalled(filesDir, spec)) throw IOException("downloaded voice is incomplete")
            archive.delete() // free cache space; the extracted voice remains in files/piper
            onProgress(PiperProgressEvent(spec.language, "ready"))
            dest
        } catch (e: Exception) {
            partial.delete()
            if (temp.exists()) temp.deleteRecursively()
            throw if (e is IOException) e else IOException(e.message ?: "voice download failed", e)
        }
    }

    private fun download(
        spec: PiperModelSpec,
        outFile: File,
        isActive: () -> Boolean,
        onProgress: (PiperProgressEvent) -> Unit,
    ) {
        val connection = (URL(spec.url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "Dexter-Android")
            setRequestProperty("Accept-Encoding", "identity")
        }
        try {
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            val total = connection.contentLengthLong.takeIf { it > 0 } ?: spec.bytes
            var received = 0L
            var lastEmit = 0L
            connection.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        if (!isActive()) throw IOException("stopped")
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        received += read
                        val now = System.currentTimeMillis()
                        if (now - lastEmit >= 120) {
                            lastEmit = now
                            val percent = ((received * 100) / total).toInt().coerceIn(0, 100)
                            onProgress(PiperProgressEvent(spec.language, "download", received, total, percent))
                        }
                    }
                }
            }
            onProgress(PiperProgressEvent(spec.language, "download", received, total, 100))
        } finally {
            connection.disconnect()
        }
    }

    private fun extract(archive: File, dest: File, isActive: () -> Boolean) {
        val destPath = dest.canonicalFile.path
        val destPrefix = if (destPath.endsWith(File.separator)) destPath else destPath + File.separator
        BZip2CompressorInputStream(BufferedInputStream(FileInputStream(archive))).use { bz ->
            TarArchiveInputStream(bz).use { tar ->
                var entry = tar.nextEntry
                while (entry != null) {
                    if (!isActive()) throw IOException("stopped")
                    val name = entry.name.removePrefix("./")
                    if (name.isNotEmpty()) {
                        val target = File(dest, name).canonicalFile
                        // Reject ../ or absolute paths that escape the voice directory.
                        if (target.path != destPath && !target.path.startsWith(destPrefix)) {
                            throw IOException("unsafe archive path")
                        }
                        if (entry.isDirectory) {
                            target.mkdirs()
                        } else {
                            target.parentFile?.mkdirs()
                            FileOutputStream(target).use { output ->
                                val buffer = ByteArray(64 * 1024)
                                while (true) {
                                    val read = tar.read(buffer)
                                    if (read < 0) break
                                    output.write(buffer, 0, read)
                                }
                            }
                        }
                    }
                    entry = tar.nextEntry
                }
            }
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { String.format(Locale.ROOT, "%02x", it) }
    }
}
