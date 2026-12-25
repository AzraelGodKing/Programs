plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

android {
    namespace = "dev.azrael.grocery"
    // Compose 1.13 needs API 37.1 or newer to compile against; 37.2 is what AGP recommends.
    compileSdk {
        version =
            release(37) {
                minorApiLevel = 2
            }
    }

    defaultConfig {
        applicationId = "dev.azrael.grocery"
        minSdk = 26
        targetSdk = 35
        // CI bumps this every build so each new APK installs as an update.
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionName = "0.1.${System.getenv("GITHUB_RUN_NUMBER") ?: "0"}"
    }

    signingConfigs {
        // One fixed key checked into the repo, so APKs built on any machine or CI run
        // can be installed over each other. Fine for a private, personal sideloaded app.
        getByName("debug") {
            storeFile = file("signing/debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // The Anthropic SDK is written for the JVM; this backfills newer java.* APIs on older Android versions.
        isCoreLibraryDesugaringEnabled = true
    }
    packaging {
        resources {
            // Duplicate license/metadata files from the Anthropic SDK's Jackson and OkHttp dependencies.
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/INDEX.LIST",
                "META-INF/versions/9/OSGI-INF/MANIFEST.MF",
            )
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")

    // Daily Cabinet expiry reminder.
    implementation("androidx.work:work-runtime-ktx:2.12.0")

    // Home-screen widget.
    implementation("androidx.glance:glance-appwidget:1.1.1")

    implementation("androidx.room:room-runtime:2.8.5")
    implementation("androidx.room:room-ktx:2.8.5")
    ksp("androidx.room:room-compiler:2.8.5")

    // Claude API (optional feature, off by default; the user supplies their own key).
    implementation("com.anthropic:anthropic-java:3.26.0")
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin:2.19.4")
    // Gemini Nano on the phone through Android AICore (optional, free, on supported devices only).
    implementation("com.google.mlkit:genai-prompt:1.0.0")
    // Barcode scanning through Google Play services: its own camera screen, no camera permission needed.
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    // Recipe photos: on-device text recognition through Play services (models download once, keeping the
    // APK small), language detection, and offline translation to English (one ~30 MB model per language).
    implementation("com.google.android.gms:play-services-mlkit-text-recognition:19.0.1")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition-chinese:16.0.1")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition-japanese:16.0.2")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition-korean:16.0.1")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition-devanagari:16.0.1")
    implementation("com.google.mlkit:language-id:17.0.6")
    implementation("com.google.mlkit:translate:17.0.3")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")

    testImplementation("junit:junit:4.13.2")
    // The real org.json for JVM unit tests (Android's copy is a stub off-device).
    testImplementation("org.json:json:20240303")
}
