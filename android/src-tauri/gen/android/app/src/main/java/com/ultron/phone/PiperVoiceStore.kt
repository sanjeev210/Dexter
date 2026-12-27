package com.ultron.phone

import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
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
 *
 * Every stage has a deadline and checks cancellation, so a stalled network,
 * slow checksum or pathological archive fails with a visible reason instead of
 * leaving "Preparing..." on screen forever.
 */
class PiperVoiceStore(
    private val filesDir: File,
    private val cacheDir: File,
    private val timeouts: PiperTimeouts = PiperTimeouts(),
) {
    private val locks = ConcurrentHashMap<String, ReentrantLock>()

    private fun lockFor(spec: PiperModelSpec): ReentrantLock = locks.getOrPut(spec.language) { ReentrantLock() }

    fun isInstalled(spec: PiperModelSpec): Boolean = PiperModels.isInstalled(filesDir, spec)

    fun modelDir(spec: PiperModelSpec): File = PiperModels.modelDir(filesDir, spec)

    /**
     * Ensure the model is on disk, downloading and verifying it if needed.
     * Progress callbacks run on the calling thread. [isActive] lets shutdown cancel
     * an in-progress download; throws IOException on failure, timeout or cancellation.
     */
    fun ensureModel(
        spec: PiperModelSpec,
        isActive: () -> Boolean = { true },
        onProgress: (PiperProgressEvent) -> Unit,
    ): File {
        val lock = lockFor(spec)
        val acquired = try {
            lock.tryLock(timeouts.lockWaitMs, TimeUnit.MILLISECONDS)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            throw IOException("voice preparation was interrupted", e)
        }
        if (!acquired) throw IOException("another offline voice preparation is still running")
        try {
            return ensureModelLocked(spec, isActive, onProgress)
        } finally {
            lock.unlock()
        }
    }

    private fun ensureModelLocked(
        spec: PiperModelSpec,
        isActive: () -> Boolean,
        onProgress: (PiperProgressEvent) -> Unit,
    ): File {
        val dest = modelDir(spec)
        if (PiperModels.isInstalled(filesDir, spec)) return dest

        val cache = File(cacheDir, "piper-download").apply { mkdirs() }
        val archive = File(cache, spec.archiveName)
        val partial = File(cache, spec.archiveName + ".part")
        val temp = File(dest.parentFile, dest.name + ".tmp")
        try {
            checkActive(isActive)
            if (archive.isFile && !matchesChecksum(archive, spec, isActive)) {
                archive.delete()
            }
            if (!archive.isFile) {
                downloadWithRetry(spec, archive, partial, isActive, onProgress)
            }

            checkActive(isActive)
            onProgress(PiperProgressEvent(spec.language, "extract"))
            val extractDeadline = deadlineAfter(timeouts.extractMs)
            if (temp.exists()) temp.deleteRecursively()
            temp.mkdirs()
            extract(archive, temp, isActive, extractDeadline)

            // The release archive normally has one top-level directory named after the model;
            // find the directory holding the model file, falling back to known layouts.
            val root = temp.walkTopDown()
                .firstOrNull { it.isDirectory && File(it, spec.modelFile).isFile }
                ?: File(temp, spec.rootDir).takeIf { it.isDirectory }
                ?: temp
            val source = root
            if (dest.exists()) dest.deleteRecursively()
            dest.parentFile?.mkdirs()
            if (!source.renameTo(dest)) source.copyRecursively(dest, overwrite = true)
            temp.deleteRecursively()
            if (!PiperModels.isInstalled(filesDir, spec)) throw IOException("downloaded voice is incomplete")
            archive.delete() // free cache space; the extracted voice remains in files/piper
            onProgress(PiperProgressEvent(spec.language, "ready"))
            return dest
        } catch (e: Exception) {
            partial.delete()
            if (temp.exists()) temp.deleteRecursively()
            throw if (e is IOException) e else IOException(e.message ?: "voice download failed", e)
        }
    }

    private fun matchesChecksum(file: File, spec: PiperModelSpec, isActive: () -> Boolean): Boolean {
        val deadline = deadlineAfter(timeouts.checksumMs)
        return try {
            sha256(file, isActive, deadline).equals(spec.sha256, ignoreCase = true)
        } catch (e: IOException) {
            file.delete()
            throw e
        }
    }

    private fun downloadWithRetry(
        spec: PiperModelSpec,
        archive: File,
        partial: File,
        isActive: () -> Boolean,
        onProgress: (PiperProgressEvent) -> Unit,
    ) {
        var attempt = 0
        while (true) {
            attempt++
            partial.delete()
            try {
                onProgress(PiperProgressEvent(spec.language, "download", 0, spec.bytes, 0))
                download(spec, partial, isActive, onProgress)
                checkActive(isActive)
                val checksumDeadline = deadlineAfter(timeouts.checksumMs)
                val actual = sha256(partial, isActive, checksumDeadline)
                if (!actual.equals(spec.sha256, ignoreCase = true)) {
                    throw ChecksumMismatch()
                }
                if (!partial.renameTo(archive)) {
                    partial.copyTo(archive, overwrite = true)
                    partial.delete()
                }
                return
            } catch (e: ChecksumMismatch) {
                partial.delete()
                if (attempt >= timeouts.downloadAttempts || !isActive()) throw IOException("checksum mismatch")
                if (timeouts.retryDelayMs > 0L) {
                    try {
                        Thread.sleep(timeouts.retryDelayMs)
                    } catch (interrupted: InterruptedException) {
                        Thread.currentThread().interrupt()
                        throw IOException("voice preparation was interrupted", interrupted)
                    }
                }
            } catch (e: IOException) {
                partial.delete()
                if (e is ChecksumMismatch) throw IOException("checksum mismatch", e)
                throw e
            }
        }
    }

    private class ChecksumMismatch : IOException("checksum mismatch")

    private fun download(
        spec: PiperModelSpec,
        outFile: File,
        isActive: () -> Boolean,
        onProgress: (PiperProgressEvent) -> Unit,
    ) {
        val deadline = deadlineAfter(timeouts.downloadMs)
        val connection = (URL(spec.url).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeouts.connectMs
            readTimeout = timeouts.readMs
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "Dexter-Android")
            setRequestProperty("Accept-Encoding", "identity")
        }
        try {
            checkDeadline(deadline, "voice download timed out", isActive)
            val code = try {
                connection.responseCode
            } catch (e: SocketTimeoutException) {
                throw IOException("voice download timed out", e)
            }
            if (code !in 200..299) throw IOException("HTTP $code")
            val total = connection.contentLengthLong.takeIf { it > 0 } ?: spec.bytes
            var received = 0L
            var lastEmit = 0L
            connection.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        checkDeadline(deadline, "voice download timed out", isActive)
                        val read = try {
                            input.read(buffer)
                        } catch (e: SocketTimeoutException) {
                            throw IOException("voice download timed out", e)
                        }
                        if (read < 0) break
                        checkDeadline(deadline, "voice download timed out", isActive)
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
        } catch (e: IOException) {
            throw e
        } finally {
            connection.disconnect()
        }
    }

    private fun extract(archive: File, dest: File, isActive: () -> Boolean, deadline: Long) {
        val destPath = dest.canonicalFile.path
        val destPrefix = if (destPath.endsWith(File.separator)) destPath else destPath + File.separator
        var entries = 0
        var extractedBytes = 0L
        BZip2CompressorInputStream(BufferedInputStream(FileInputStream(archive))).use { bz ->
            TarArchiveInputStream(bz).use { tar ->
                var entry = tar.nextEntry
                while (entry != null) {
                    checkDeadline(deadline, "voice extraction timed out", isActive)
                    if (++entries > MAX_ENTRIES) throw IOException("voice archive has too many files")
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
                                    checkDeadline(deadline, "voice extraction timed out", isActive)
                                    val read = tar.read(buffer)
                                    if (read < 0) break
                                    extractedBytes += read
                                    if (extractedBytes > MAX_EXTRACTED_BYTES) {
                                        throw IOException("voice archive is too large")
                                    }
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

    private fun sha256(file: File, isActive: () -> Boolean, deadline: Long): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                checkDeadline(deadline, "voice checksum timed out", isActive)
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { String.format(Locale.ROOT, "%02x", it) }
    }

    private fun deadlineAfter(ms: Long): Long = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms)

    private fun checkActive(isActive: () -> Boolean) {
        if (!isActive()) throw IOException("stopped")
    }

    private fun checkDeadline(deadline: Long, message: String, isActive: () -> Boolean) {
        checkActive(isActive)
        if (System.nanoTime() - deadline >= 0L) throw IOException(message)
    }

    private companion object {
        const val MAX_ENTRIES = 10_000
        const val MAX_EXTRACTED_BYTES = 512L * 1024L * 1024L
    }
}
