import java.io.File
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
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

// Dexter branding: extra copies of successful APK builds (Dexter.apk / Dexter-debug.apk).
// Additive only: Tauri/cargo-mobile2's own outputs keep their names and paths, and the
// copies run in doLast, so they happen only after the assemble task succeeded.
val dexterApkDir = layout.buildDirectory.dir("outputs/apk/dexter")
val dexterVariantAssemble = Regex("^assemble(.+)(Debug|Release)$")
val dexterAggregateAssemble = mapOf("assembleDebug" to "debug", "assembleRelease" to "release")
tasks.configureEach {
    val flavor: String
    val buildType: String
    val aggregateBuildType = dexterAggregateAssemble[name]
    if (aggregateBuildType != null) {
        // Aggregate assembleDebug / assembleRelease build every flavor, including universal.
        flavor = "universal"
        buildType = aggregateBuildType
    } else {
        val match = dexterVariantAssemble.matchEntire(name) ?: return@configureEach
        flavor = match.groupValues[1].replaceFirstChar { it.lowercase() }
        buildType = match.groupValues[2].replaceFirstChar { it.lowercase() }
    }
    val apkName = if (buildType == "release") "Dexter.apk" else "Dexter-$buildType.apk"
    val srcDir = layout.buildDirectory.dir("outputs/apk/$flavor/$buildType")
    val destDir = dexterApkDir
    doLast {
        val allApks = srcDir.get().asFile.listFiles { f -> f.isFile && f.extension == "apk" } ?: return@doLast
        // Prefer signed APKs and never rely on listFiles() order. Caveat: when a release
        // build has no signing config, AGP only produces app-*-release-unsigned.apk; the
        // ifEmpty fallback then still copies it as "Dexter.apk". So "Dexter.apk" is not a
        // guarantee of signing — check the source APK / signing config before distributing.
        // Kept as-is on purpose: renaming or skipping the copy would break existing
        // consumers that expect outputs/apk/dexter/Dexter.apk to always exist.
        val candidates = allApks.filterNot { it.name.endsWith("-unsigned.apk") }.ifEmpty { allApks.toList() }
        val apk = candidates.firstOrNull { it.name == "app-$flavor-$buildType.apk" }
            ?: candidates.sortedBy { it.name }.firstOrNull()
            ?: return@doLast
        val flavorDir = destDir.get().dir(flavor).asFile
        flavorDir.mkdirs()
        apk.copyTo(File(flavorDir, apkName), overwrite = true)
        if (flavor == "universal") {
            val top = destDir.get().asFile
            top.mkdirs()
            apk.copyTo(File(top, apkName), overwrite = true)
        }
    }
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
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
