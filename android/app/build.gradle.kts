plugins { id("com.android.application") }

android {
    namespace = "io.github.fileswap"
    compileSdk = 37
    defaultConfig {
        applicationId = "io.github.fileswap"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        // Signed with this computer's debug key: fine for installing it yourself.
        // Use your own key before publishing to a store.
        release { signingConfig = signingConfigs.getByName("debug") }
    }
}

// The app shows the same page as the website: copy it from the top folder on every build.
abstract class CopyWeb : DefaultTask() {
    @get:InputFiles abstract val files: ConfigurableFileCollection
    @get:OutputDirectory abstract val out: DirectoryProperty
    @TaskAction fun run() = files.forEach { it.copyTo(out.get().file("web/${it.name}").asFile, overwrite = true) }
}
val copyWeb = tasks.register<CopyWeb>("copyWeb") {
    files.from(listOf("index.html", "style.css", "app.js").map { rootDir.parentFile.resolve(it) })
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(copyWeb, CopyWeb::out) }

dependencies { implementation("com.google.android.gms:play-services-code-scanner:16.1.0") }
