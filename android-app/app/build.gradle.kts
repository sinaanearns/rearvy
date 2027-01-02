plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val giphyApiKey = providers.environmentVariable("REARVY_GIPHY_API_KEY").orElse("").get().trim()
require(giphyApiKey.matches(Regex("[A-Za-z0-9_-]*"))) { "Invalid REARVY_GIPHY_API_KEY format" }
val localAuth = providers.gradleProperty("rearvyAuthEmulator").orNull == "true"
val emulatorApiPort = providers.gradleProperty("rearvyEmulatorApiPort").orNull?.let {
    requireNotNull(it.toIntOrNull()?.takeIf { port -> port in 1..65535 }) {
        "rearvyEmulatorApiPort must be a valid TCP port"
    }
} ?: 0

android {
    namespace = "com.rearvy.android"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.rearvy.android"
        minSdk = 26
        targetSdk = 36
        versionCode = 15
        versionName = "0.1.60"
        buildConfigField("String", "GIPHY_API_KEY", "\"$giphyApiKey\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            buildConfigField("boolean", "LOCAL_AUTH", "false")
            buildConfigField("int", "EMULATOR_API_PORT", "0")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            buildConfigField("boolean", "LOCAL_AUTH", (localAuth && emulatorApiPort != 0).toString())
            buildConfigField("int", "EMULATOR_API_PORT", emulatorApiPort.toString())
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.camera:camera-camera2:1.4.2")
    implementation("androidx.camera:camera-lifecycle:1.4.2")
    implementation("androidx.camera:camera-view:1.4.2")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition:19.0.2")
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.activity.compose)
    // Transitive dependencies pull an older Fragment version incompatible with
    // Activity Result permission callbacks. Keep the transitive runtime current.
    implementation(libs.androidx.fragment)

    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.security.crypto)

    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.coil.compose)
    implementation(libs.coil.gif)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.messaging)

    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.play.app.update)

    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)

    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)

    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
