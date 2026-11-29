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
        versionCode = 1
        versionName = "1.0"
    }

    // A fixed key, so each new APK installs over the previous one.
    signingConfigs {
        create("phonedesk") {
            storeFile = file("phonedesk.keystore")
            storePassword = "phonedesk"
            keyAlias = "phonedesk"
            keyPassword = "phonedesk"
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("phonedesk")
        }
        debug {
            signingConfig = signingConfigs.getByName("phonedesk")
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
