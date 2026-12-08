plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.tarek.babycroc"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.tarek.babycroc"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }
    signingConfigs {
        create("release") {
            storeFile = file(System.getenv("BABY_KEYSTORE") ?: "../baby-release.jks")
            storePassword = System.getenv("BABY_KS_PASS") ?: ""
            keyAlias = "baby"
            keyPassword = System.getenv("BABY_KS_PASS") ?: ""
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    androidResources { noCompress += listOf("js", "html") }
}
