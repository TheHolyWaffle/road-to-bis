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
