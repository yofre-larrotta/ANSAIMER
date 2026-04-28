buildscript {
    repositories {
        google()
        mavenCentral()
    }
}

plugins {
    id("com.android.application") version "8.2.0" apply false
    id("org.jetbrains.kotlin.android") version "1.9.20" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "1.9.20" apply false
    // Para Firebase Cloud Messaging (descomenta junto con app/build.gradle.kts):
    // id("com.google.gms.google-services") version "4.4.0" apply false
}
