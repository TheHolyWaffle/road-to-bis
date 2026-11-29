package com.roadtobis.dpscalc;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

/**
 * Golden values that pass the tolerance without matching to the bit, written to {@code golden.inexact} when the test JVM
 * exits. Faster code must not add to them, so the hillclimb gate compares their count with the baseline.
 */
final class Inexact {
    private static final List<String> VALUES = new ArrayList<>();

    static {
        String out = System.getProperty("golden.inexact");
        if (out != null) {
            Runtime.getRuntime().addShutdownHook(new Thread(() -> write(Paths.get(out))));
        }
    }

    private Inexact() {
    }

    static synchronized void add(String what) {
        VALUES.add(what);
    }

    private static synchronized void write(Path out) {
        try {
            Files.createDirectories(out.getParent());
            List<String> lines = new ArrayList<>();
            lines.add(String.valueOf(VALUES.size()));
            lines.addAll(VALUES.subList(0, Math.min(100, VALUES.size())));
            Files.write(out, lines, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
