package com.ultron.phone

import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class PiperVoiceStoreTest {
    private class TestServer(
        private val valid: ByteArray,
        private val corruptFirst: Boolean = false,
        private val stall: Boolean = false,
    ) : AutoCloseable {
        val requests = AtomicInteger(0)
        private val released = AtomicBoolean(false)
        private val executor = Executors.newCachedThreadPool()
        private val server: HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)

        init {
            server.executor = executor
            server.createContext("/voice.tar.bz2") { exchange ->
                val n = requests.incrementAndGet()
                try {
                    if (stall) {
                        exchange.sendResponseHeaders(200, 10_000_000L)
                        val out = exchange.responseBody
                        val chunk = ByteArray(1024) { 1 }
                        val until = System.currentTimeMillis() + 5_000L
                        while (!released.get() && System.currentTimeMillis() < until) {
                            out.write(chunk)
                            out.flush()
                            Thread.sleep(20)
                        }
                        out.close()
                    } else {
                        val body = if (corruptFirst && n == 1) {
                            ByteArray(valid.size) { (valid[it].toInt() xor 0x5a).toByte() }
                        } else {
                            valid
                        }
                        exchange.responseHeaders.add("Content-Type", "application/octet-stream")
                        exchange.sendResponseHeaders(200, body.size.toLong())
                        exchange.responseBody.use { it.write(body) }
                    }
                } catch (_: IOException) {
                    // The client closed early on timeout/cancel.
                } finally {
                    exchange.close()
                }
            }
            server.start()
        }

        fun url(): String = "http://127.0.0.1:${server.address.port}/voice.tar.bz2"

        override fun close() {
            released.set(true)
            server.stop(0)
            executor.shutdownNow()
        }
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun buildArchive(): ByteArray {
        val out = ByteArrayOutputStream()
        BZip2CompressorOutputStream(out).use { bz ->
            TarArchiveOutputStream(bz).use { tar ->
                for ((name, bytes) in listOf(
                    "test-voice/model.onnx" to "model-bytes".toByteArray(),
                    "test-voice/tokens.txt" to "tokens".toByteArray(),
                    "test-voice/model.onnx.json" to "{}".toByteArray(),
                )) {
                    val entry = TarArchiveEntry(name)
                    entry.size = bytes.size.toLong()
                    tar.putArchiveEntry(entry)
                    tar.write(bytes)
                    tar.closeArchiveEntry()
                }
                tar.finish()
            }
        }
        return out.toByteArray()
    }

    private fun specFor(url: String, archive: ByteArray): PiperModelSpec = PiperModelSpec(
        language = "en",
        label = "English",
        archiveName = "test-voice.tar.bz2",
        rootDir = "test-voice",
        modelFile = "model.onnx",
        tokensFile = "tokens.txt",
        configFile = "model.onnx.json",
        phonemizerVoice = "en-us",
        url = url,
        sha256 = sha256(archive),
        bytes = archive.size.toLong(),
    )

    private fun tempDirs(): Pair<File, File> {
        val root = Files.createTempDirectory("piper-store-test").toFile()
        return File(root, "files") to File(root, "cache")
    }

    @Test fun downloadsVerifiesExtractsAndReportsProgress() {
        val archive = buildArchive()
        val (filesDir, cacheDir) = tempDirs()
        TestServer(archive).use { server ->
            val spec = specFor(server.url(), archive)
            val phases = mutableListOf<String>()
            val store = PiperVoiceStore(filesDir, cacheDir, PiperTimeouts(retryDelayMs = 0))

            val dir = store.ensureModel(spec, onProgress = { phases.add(it.phase) })

            assertTrue(PiperModels.isInstalled(filesDir, spec))
            assertEquals(store.modelDir(spec), dir)
            assertTrue(File(dir, spec.modelFile).isFile)
            assertEquals("download", phases.first())
            assertTrue(phases.contains("extract"))
            assertEquals("ready", phases.last())
            assertEquals(1, server.requests.get())
            assertFalse(File(store.modelDir(spec).parentFile, "${spec.language}.tmp").exists())

            // Already installed: no second download or progress spam.
            phases.clear()
            assertEquals(dir, store.ensureModel(spec, onProgress = { phases.add(it.phase) }))
            assertEquals(1, server.requests.get())
            assertTrue(phases.isEmpty())
        }
    }

    @Test fun retriesOnceWhenTheFirstDownloadFailsChecksum() {
        val archive = buildArchive()
        val (filesDir, cacheDir) = tempDirs()
        TestServer(archive, corruptFirst = true).use { server ->
            val spec = specFor(server.url(), archive)
            val store = PiperVoiceStore(
                filesDir,
                cacheDir,
                PiperTimeouts(downloadAttempts = 2, retryDelayMs = 0),
            )

            store.ensureModel(spec) { }

            assertTrue(PiperModels.isInstalled(filesDir, spec))
            assertEquals(2, server.requests.get())
            assertFalse(File(cacheDir, "piper-download/${spec.archiveName}.part").exists())
        }
    }

    @Test fun stopsAStalledDownloadWithAVisibleTimeout() {
        val archive = buildArchive()
        val (filesDir, cacheDir) = tempDirs()
        TestServer(archive, stall = true).use { server ->
            val spec = specFor(server.url(), archive)
            val store = PiperVoiceStore(
                filesDir,
                cacheDir,
                PiperTimeouts(readMs = 500, downloadMs = 150, downloadAttempts = 1),
            )
            val started = System.currentTimeMillis()
            try {
                store.ensureModel(spec) { }
                fail("Expected a download timeout")
            } catch (e: IOException) {
                assertTrue(e.message.orEmpty(), e.message.orEmpty().contains("download timed out"))
            }
            val elapsed = System.currentTimeMillis() - started
            assertTrue("timed out after ${elapsed}ms", elapsed < 2_000L)
            assertFalse(PiperModels.isInstalled(filesDir, spec))
            assertFalse(File(cacheDir, "piper-download/${spec.archiveName}.part").exists())
        }
    }

    @Test fun boundsChecksumAndExtractionTime() {
        val archive = buildArchive()
        val (filesDir, cacheDir) = tempDirs()
        TestServer(archive).use { server ->
            val spec = specFor(server.url(), archive)
            val checksumStore = PiperVoiceStore(
                filesDir,
                cacheDir,
                PiperTimeouts(checksumMs = 0, downloadAttempts = 1),
            )
            try {
                checksumStore.ensureModel(spec) { }
                fail("Expected a checksum timeout")
            } catch (e: IOException) {
                assertTrue(e.message.orEmpty(), e.message.orEmpty().contains("checksum timed out"))
            }
            assertFalse(PiperModels.isInstalled(filesDir, spec))

            // Keep a verified archive in cache, then fail extraction: it reports a visible timeout
            // and can be retried without downloading the voice again.
            val cache = File(cacheDir, "piper-download").apply { mkdirs() }
            File(cache, spec.archiveName).writeBytes(archive)
            val extractStore = PiperVoiceStore(
                filesDir,
                cacheDir,
                PiperTimeouts(extractMs = 0, downloadAttempts = 1),
            )
            try {
                extractStore.ensureModel(spec) { }
                fail("Expected an extraction timeout")
            } catch (e: IOException) {
                assertTrue(e.message.orEmpty(), e.message.orEmpty().contains("extraction timed out"))
            }
            assertFalse(PiperModels.isInstalled(filesDir, spec))
            assertFalse(File(cacheDir, "piper-download/${spec.archiveName}.part").exists())
        }
    }
}
