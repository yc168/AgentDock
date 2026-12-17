import java.util.Properties

plugins {
    id("com.android.application")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}

// 版本唯一来源是仓库根 package.json：APK 文件名、节点 /api/app-version 与安装包 versionName 保持一致。
val packageJsonFile = rootProject.file("../package.json")
val appVersion = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
    .find(packageJsonFile.readText())?.groupValues?.get(1) ?: "0.0.0"
val appVersionCode = appVersion.split(".").take(3).let { parts ->
    (0 until 3).fold(0) { total, index ->
        total * 1000 + (parts.getOrNull(index)?.takeWhile { it.isDigit() }?.toIntOrNull() ?: 0)
    }
}

android {
    namespace = "dev.codebuddy.pocket"
    compileSdk = 34

    defaultConfig {
        applicationId = "dev.codebuddy.pocket"
        minSdk = 26
        targetSdk = 34
        versionCode = appVersionCode
        versionName = appVersion
    }

    signingConfigs {
        create("release") {
            if (keystorePropsFile.exists()) {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}
