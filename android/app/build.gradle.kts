plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val buildNumber = (project.findProperty("miradgeBuild") as String?)?.toIntOrNull() ?: 1

android {
    namespace = "com.miradge.agent"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.miradge.agent"
        minSdk = 26
        targetSdk = 34
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
    }

    signingConfigs {
        val ksPath = System.getenv("MIRADGE_KEYSTORE")
        if (!ksPath.isNullOrBlank()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("MIRADGE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MIRADGE_KEY_ALIAS")
                keyPassword = System.getenv("MIRADGE_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Without a release keystore the APK is signed with the debug key so it can still be installed.
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
