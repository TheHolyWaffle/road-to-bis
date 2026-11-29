package com.roadtobis.dpscalc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import com.roadtobis.dpscalc.runtime.Js;
import com.roadtobis.dpscalc.runtime.JsObject;
import com.roadtobis.dpscalc.runtime.Tuple2;
import com.roadtobis.dpscalc.runtime.Tuple3;
import com.roadtobis.dpscalc.runtime.Tuple4;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
        if (diff != 0) {
            Inexact.add(what + ": expected " + e + " but was " + actual);
        }
    }

    /**
     * A value as JSON.stringify gives it, against the Java one: data classes by their keys in order, maps by their keys
     * as strings, lists and tuples element by element, numbers to within the tolerance.
     */
    static void assertDeep(JsonElement expected, Object actual, String what) {
        if (expected == null || expected.isJsonNull()) {
            assertTrue(actual == null, () -> what + ": expected null but was " + actual);
            return;
        }
        if (expected.isJsonPrimitive()) {
            JsonPrimitive p = expected.getAsJsonPrimitive();
            if (actual instanceof Number) {
                assertNum(p, ((Number) actual).doubleValue(), what);
            } else if (p.isBoolean()) {
                assertEquals(p.getAsBoolean(), actual, what);
            } else {
                assertEquals(p.getAsString(), actual, what);
            }
            return;
        }
        if (expected.isJsonArray()) {
            List<?> xs = elements(actual, what);
            JsonArray a = expected.getAsJsonArray();
            assertEquals(a.size(), xs.size(), what + " length");
            for (int i = 0; i < a.size(); i++) {
                assertDeep(a.get(i), xs.get(i), what + "[" + i + "]");
            }
            return;
        }
        JsonObject o = expected.getAsJsonObject();
        // Java has one null for JSON's null and the undefined that JSON.stringify leaves out, so a key whose value is
        // null on either side is only checked to be null on the other.
        List<String> want = new ArrayList<>();
        for (Map.Entry<String, JsonElement> e : o.entrySet()) {
            if (!e.getValue().isJsonNull()) {
                want.add(e.getKey());
            }
        }
        Map<String, Object> got = new LinkedHashMap<>();
        if (actual instanceof JsObject) {
            JsObject x = (JsObject) actual;
            for (String k : x.keys()) {
                Object v = x.get(k);
                if (v != null && !isFunction(v)) {
                    got.put(k, v);
                }
            }
        } else if (actual instanceof Map) {
            Map<String, Object> byKey = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : ((Map<?, ?>) actual).entrySet()) {
                Object k = e.getKey();
                byKey.put(k instanceof Double ? Js.str((double) (Double) k) : String.valueOf(k), e.getValue());
            }
            for (String k : Js.orderKeys(new ArrayList<>(byKey.keySet()))) {
                if (byKey.get(k) != null) {
                    got.put(k, byKey.get(k));
                }
            }
        } else {
            throw new AssertionError(what + ": expected an object but was " + actual);
        }
        assertEquals(want, new ArrayList<>(got.keySet()), what + " keys");
        for (String k : want) {
            assertDeep(o.get(k), got.get(k), what + "." + k);
        }
    }

    private static boolean isFunction(Object v) {
        return v.getClass().isSynthetic() || v.getClass().getSimpleName().contains("$$Lambda");
    }

    private static List<?> elements(Object actual, String what) {
        if (actual instanceof List) {
            return (List<?>) actual;
        }
        if (actual instanceof Tuple2) {
            Tuple2<?, ?> t = (Tuple2<?, ?>) actual;
            return Arrays.asList(t.e0, t.e1).subList(0, t.length);
        }
        if (actual instanceof Tuple3) {
            Tuple3<?, ?, ?> t = (Tuple3<?, ?, ?>) actual;
            return Arrays.asList(t.e0, t.e1, t.e2).subList(0, t.length);
        }
        if (actual instanceof Tuple4) {
            Tuple4<?, ?, ?, ?> t = (Tuple4<?, ?, ?, ?>) actual;
            return Arrays.asList(t.e0, t.e1, t.e2, t.e3).subList(0, t.length);
        }
        throw new AssertionError(what + ": expected an array but was " + actual);
    }
}
