package com.roadtobis.dpscalc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/** Golden cases from the TypeScript calc, written by `npm run dps-golden`. */
final class Golden {
    /** Relative to the larger value; the same operations in the same order should agree to the last bit or so. */
    private static final double TOLERANCE = 1e-12;

    private Golden() {
    }

    static JsonArray load(String name) {
        Path p = Paths.get(System.getProperty("golden.dir"), name);
        if (!Files.exists(p)) {
            fail("Missing " + p + "; run `npm run dps-golden` first.");
        }
        try {
            return JsonParser.parseString(new String(Files.readAllBytes(p), StandardCharsets.UTF_8)).getAsJsonArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A number as the generator wrote it, with NaN and the infinities as strings. */
    static double num(JsonElement e) {
        if (e.isJsonPrimitive() && e.getAsJsonPrimitive().isString()) {
            switch (e.getAsString()) {
                case "NaN":
                    return Double.NaN;
                case "Infinity":
                    return Double.POSITIVE_INFINITY;
                case "-Infinity":
                    return Double.NEGATIVE_INFINITY;
                default:
                    throw new IllegalArgumentException(e.getAsString());
            }
        }
        return e.getAsDouble();
    }

    static void assertNum(JsonElement expected, double actual, String what) {
        double e = num(expected);
        if (Double.isNaN(e) || Double.isInfinite(e)) {
            assertEquals(e, actual, what);
            return;
        }
        double diff = Math.abs(e - actual);
        assertTrue(diff <= TOLERANCE * Math.max(1, Math.abs(e)), () -> what + ": expected " + e + " but was " + actual);
    }
}
