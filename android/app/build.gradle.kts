plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val buildNumber = (project.findProperty("miradgeBuild") as String?)?.toIntOrNull() ?: 1
val releaseKeystorePath = System.getenv("MIRADGE_KEYSTORE")
val releaseSigningConfigured = !releaseKeystorePath.isNullOrBlank() &&
    !System.getenv("MIRADGE_KEYSTORE_PASSWORD").isNullOrBlank() &&
    !System.getenv("MIRADGE_KEY_ALIAS").isNullOrBlank() &&
    !System.getenv("MIRADGE_KEY_PASSWORD").isNullOrBlank()

android {
    namespace = "com.miradge.agent"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.miradge.agent"
        minSdk = 26
        targetSdk = 36
        versionCode = buildNumber
        versionName = "1.0." + buildNumber
    }

    if (releaseSigningConfigured) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = System.getenv("MIRADGE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MIRADGE_KEY_ALIAS")
                keyPassword = System.getenv("MIRADGE_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Never ship a debug-signed APK. Release builds fail closed without the owner-held key.
            if (releaseSigningConfigured) {
                signingConfig = signingConfigs.getByName("release")
            } else {
                signingConfig = null
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

tasks.configureEach {
    if (name == "assembleRelease" || name == "bundleRelease" || name == "packageRelease") {
        doFirst {
            if (!releaseSigningConfigured) {
                throw GradleException("Production Android release signing is not configured. Set the four MIRADGE signing environment variables. Debug signing is never used for release.")
            }
        }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
