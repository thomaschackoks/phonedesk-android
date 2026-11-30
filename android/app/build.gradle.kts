plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.thomas.phonedesk"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.thomas.phonedesk"
        minSdk = 29          // Android 10: needed for screen-sound capture
        targetSdk = 35
        // CI passes the build number, so every release is newer than the last and matches the PC app.
        val build = System.getenv("BUILD_NUMBER")?.toIntOrNull()
        versionCode = build ?: 2
        versionName = if (build != null) "1.2.$build" else "1.1"
    }

    // Release APKs are built unsigned; android/sign-release.sh signs them (key lives in GitHub secrets, not in the repo).
    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { abortOnError = false; checkReleaseBuilds = false }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
