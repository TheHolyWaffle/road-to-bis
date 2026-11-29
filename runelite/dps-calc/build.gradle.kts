plugins {
    `java-library`
}

repositories {
    mavenCentral()
}

tasks.withType<JavaCompile> {
    // RuneLite plugins are built for Java 11.
    options.release.set(11)
}

sourceSets {
    main {
        java.srcDir("src/generated/java")
        resources.srcDir("src/generated/resources")
    }
}

dependencies {
    testImplementation("com.google.code.gson:gson:2.13.1")
    testImplementation(platform("org.junit:junit-bom:5.13.4"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    maxHeapSize = "2g"
    // Written by `npm run dps-golden` from the vendored TypeScript calc.
    val golden = rootProject.file("../scratch/dps-golden")
    systemProperty("golden.dir", golden.absolutePath)
    inputs.dir(golden).optional()
}

tasks.test {
    systemProperty("golden.inexact", layout.buildDirectory.file("golden-inexact.txt").get().asFile.absolutePath)
}

tasks.register<JavaExec>("bench") {
    description = "Times the calc on the golden cases' loadouts."
    classpath = sourceSets["test"].runtimeClasspath
    mainClass.set("com.roadtobis.dpscalc.Bench")
    // The oldest Java a RuneLite plugin may run on, unless -PbenchJava says otherwise (JFR allocation samples need 16+).
    val java = providers.gradleProperty("benchJava").orNull?.toInt() ?: 11
    javaLauncher.set(javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(java)) })
    maxHeapSize = "2g"
    systemProperty("golden.dir", rootProject.file("../scratch/dps-golden").absolutePath)
    providers.gradleProperty("benchOut").orNull?.let { systemProperty("bench.out", it) }
    providers.gradleProperty("benchRounds").orNull?.let { systemProperty("bench.rounds", it) }
    providers.gradleProperty("benchOnly").orNull?.let { systemProperty("bench.only", it) }
    providers.gradleProperty("benchTtkSpread").orNull?.let { systemProperty("bench.ttkSpread", it) }
    providers.gradleProperty("benchJfr").orNull?.let { jvmArgs("-XX:StartFlightRecording=filename=$it,settings=profile") }
}
