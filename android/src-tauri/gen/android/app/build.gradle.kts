import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// sherpa-onnx's Android JNI libraries are not on Maven Central. Fetch the
// pinned release archive at build time (never checked into git or the APK
// sources) and expose its jniLibs to the Android build. Piper voice models
// themselves are downloaded on the phone on demand, not bundled here.
val sherpaOnnxVersion = "v2.0.4"
val sherpaOnnxSha256 = "f173fd0253aba5a2258816a72dc2789e34f9a7ac27d29994e347adb9bdfe7305"
val sherpaOnnxArchive = layout.buildDirectory.file("sherpa-onnx/sherpa-onnx-$sherpaOnnxVersion-android.tar.bz2").get().asFile
val sherpaOnnxExtractDir = layout.buildDirectory.dir("sherpa-onnx/extracted").get().asFile
val sherpaOnnxJniDir = File(sherpaOnnxExtractDir, "jniLibs")

val downloadSherpaOnnx = tasks.register("downloadSherpaOnnx") {
    val archive = sherpaOnnxArchive
    val expectedSha = sherpaOnnxSha256
    val url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/$sherpaOnnxVersion/sherpa-onnx-$sherpaOnnxVersion-android.tar.bz2"
    outputs.file(archive)
    doLast {
        fun sha256(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                }
            }
            return digest.digest().joinToString("") { String.format("%02x", it) }
        }
        if (archive.isFile && sha256(archive).equals(expectedSha, ignoreCase = true)) return@doLast
        archive.parentFile?.mkdirs()
        val partial = File(archive.parentFile, archive.name + ".part")
        partial.delete()
        val connection = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = true
            connection.connectTimeout = 30_000
            connection.readTimeout = 60_000
            connection.setRequestProperty("User-Agent", "Dexter-Android")
            val code = connection.responseCode
            if (code !in 200..299) throw GradleException("Downloading sherpa-onnx failed: HTTP $code")
            connection.inputStream.use { input ->
                partial.outputStream().use { output -> input.copyTo(output) }
            }
        } finally {
            connection.disconnect()
        }
        if (!sha256(partial).equals(expectedSha, ignoreCase = true)) {
            partial.delete()
            throw GradleException("sherpa-onnx archive checksum mismatch")
        }
        if (!partial.renameTo(archive)) {
            partial.copyTo(archive, overwrite = true)
            partial.delete()
        }
    }
}

val extractSherpaOnnxJni = tasks.register("extractSherpaOnnxJni") {
    dependsOn(downloadSherpaOnnx)
    val archive = sherpaOnnxArchive
    val extractRoot = sherpaOnnxExtractDir
    val jniDir = sherpaOnnxJniDir
    inputs.file(archive)
    outputs.dir(jniDir)
    doLast {
        if (extractRoot.exists()) extractRoot.deleteRecursively()
        extractRoot.mkdirs()
        val process = ProcessBuilder("tar", "-xjf", archive.absolutePath, "-C", extractRoot.absolutePath)
            .redirectErrorStream(true)
            .start()
        val output = process.inputStream.bufferedReader().use { it.readText() }
        val code = process.waitFor()
        if (code != 0) throw GradleException("Extracting sherpa-onnx failed (exit $code): $output")
        if (!File(jniDir, "arm64-v8a/libsherpa-onnx-jni.so").isFile) {
            throw GradleException("sherpa-onnx archive did not contain expected JNI libraries")
        }
    }
}

android {
    compileSdk = 37
    namespace = "com.ultron.phone"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.ultron.phone"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    sourceSets {
        getByName("main") {
            jniLibs.srcDir(sherpaOnnxJniDir)
        }
    }
}

tasks.configureEach {
    if (name == "preBuild") dependsOn(extractSherpaOnnxJni)
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("com.google.zxing:core:3.5.3") // reads the PC's link code
    // Gemma on the phone. 0.17+ needs a newer Kotlin than this project has.
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.21.0")
    // Offline Piper frontend (piper-phonemize + espeak-ng assets) and tar.bz2 reader.
    implementation("com.github.csukuangfj.piper-phonemize:piper-phonemize:v1.6.1")
    implementation("org.apache.commons:commons-compress:1.26.2")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
