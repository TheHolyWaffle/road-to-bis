package com.roadtobis.dpscalc.runtime;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** JavaScript semantics for values and the global Math and Number functions, as used by the generated code. */
public final class Js {
    private Js() {
    }

    public static boolean truthy(double x) {
        return x != 0 && !Double.isNaN(x);
    }

    public static boolean truthy(Object x) {
        if (x == null) {
            return false;
        }
        if (x instanceof Boolean) {
            return (Boolean) x;
        }
        if (x instanceof Double) {
            return truthy((double) (Double) x);
        }
        if (x instanceof String) {
            return !((String) x).isEmpty();
        }
        return true;
    }

    /** {@code a || b}. */
    public static <T> T or(T a, T b) {
        return truthy(a) ? a : b;
    }

    public static double or(double a, double b) {
        return truthy(a) ? a : b;
    }

    public static double or(Double a, double b) {
        return truthy(a) ? a : b;
    }

    public static Double or(double a, Double b) {
        return truthy(a) ? (Double) a : b;
    }

    public static <T> T or(T a, Fn0<? extends T> b) {
        return truthy(a) ? a : b.apply();
    }

    /** {@code a && b}. */
    public static <T> T and(T a, Fn0<? extends T> b) {
        return truthy(a) ? b.apply() : a;
    }

    /** {@code a ?? b}. */
    public static <T> T coalesce(T a, T b) {
        return a != null ? a : b;
    }

    public static <T> T coalesce(T a, Fn0<? extends T> b) {
        return a != null ? a : b.apply();
    }

    public static <T, R> R opt(T x, Fn1<? super T, ? extends R> f) {
        return x == null ? null : f.apply(x);
    }

    /** {@code ===} for operands that are not both primitives. */
    public static boolean same(Object a, Object b) {
        if (a instanceof Double && b instanceof Double) {
            return (double) (Double) a == (double) (Double) b;
        }
        return a == null ? b == null : a.equals(b);
    }

    public static boolean eq(double a, double b) {
        return a == b;
    }

    /** A number that may be undefined, where it is used as a number. */
    public static double num(Double x) {
        return x == null ? Double.NaN : x;
    }

    /** A boolean that may be undefined, where it is used as a boolean. */
    public static boolean bool(Boolean x) {
        return x != null && x;
    }

    /** A number used as an object key, where -0 and 0 are the same key ("0"). */
    public static Double key(double x) {
        return x == 0 ? 0.0 : x;
    }

    public static int toInt32(double x) {
        if (Double.isNaN(x) || Double.isInfinite(x)) {
            return 0;
        }
        return (int) (long) trunc(x % 4294967296.0);
    }

    public static long toUint32(double x) {
        return toInt32(x) & 0xFFFFFFFFL;
    }

    /** {@code Number.isFinite(x)}, which is false for anything but a finite number. */
    public static boolean isFinite(Object x) {
        return x instanceof Double && isFinite((double) (Double) x);
    }

    public static boolean isFinite(double x) {
        return !Double.isNaN(x) && !Double.isInfinite(x);
    }

    /** {@code Number.isNaN(x)}, which is false for anything but NaN. */
    public static boolean isNaN(Object x) {
        return x instanceof Double && Double.isNaN((Double) x);
    }

    public static boolean isNaN(double x) {
        return Double.isNaN(x);
    }

    public static boolean isInteger(double x) {
        return !Double.isInfinite(x) && x == Math.floor(x);
    }

    public static double trunc(double x) {
        return x < 0 ? Math.ceil(x) : Math.floor(x);
    }

    public static double max(double a, double b) {
        if (Double.isNaN(a) || Double.isNaN(b)) {
            return Double.NaN;
        }
        return b > a || (b == 0 && a == 0 && 1 / a < 0) ? b : a;
    }

    public static double min(double a, double b) {
        if (Double.isNaN(a) || Double.isNaN(b)) {
            return Double.NaN;
        }
        return b < a || (b == 0 && a == 0 && 1 / b < 0) ? b : a;
    }

    public static double max(double... xs) {
        double r = Double.NEGATIVE_INFINITY;
        for (double x : xs) {
            if (Double.isNaN(x)) {
                return Double.NaN;
            }
            if (x > r || (x == 0 && r == 0 && 1 / r < 0)) {
                r = x;
            }
        }
        return r;
    }

    public static double min(double... xs) {
        double r = Double.POSITIVE_INFINITY;
        for (double x : xs) {
            if (Double.isNaN(x)) {
                return Double.NaN;
            }
            if (x < r || (x == 0 && r == 0 && 1 / x < 0)) {
                r = x;
            }
        }
        return r;
    }

    public static double round(double x) {
        if (Double.isNaN(x) || Double.isInfinite(x)) {
            return x;
        }
        double f = Math.floor(x);
        double r = x - f >= 0.5 ? f + 1 : f;
        return r == 0 && x < 0 ? -0.0 : r;
    }

    /** {@code Number(x)}, where null reads as undefined. */
    public static double toNumber(Object x) {
        if (x == null) {
            return Double.NaN;
        }
        if (x instanceof Double) {
            return (Double) x;
        }
        if (x instanceof Boolean) {
            return (Boolean) x ? 1 : 0;
        }
        if (x instanceof String) {
            return toNumber((String) x);
        }
        if (x instanceof JsBigInt) {
            return ((JsBigInt) x).doubleValue();
        }
        throw error("Can't convert " + x + " to a number");
    }

    private static final Pattern DECIMAL = Pattern.compile("[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?");

    public static double toNumber(String s) {
        if (s == null) {
            return Double.NaN;
        }
        String t = trim(s);
        if (t.isEmpty()) {
            return 0;
        }
        switch (t) {
            case "Infinity":
            case "+Infinity":
                return Double.POSITIVE_INFINITY;
            case "-Infinity":
                return Double.NEGATIVE_INFINITY;
            default:
                break;
        }
        if (t.length() > 2 && t.charAt(0) == '0') {
            char p = Character.toLowerCase(t.charAt(1));
            int radix = p == 'x' ? 16 : p == 'o' ? 8 : p == 'b' ? 2 : 0;
            if (radix != 0) {
                try {
                    return new java.math.BigInteger(t.substring(2), radix).doubleValue();
                } catch (NumberFormatException e) {
                    return Double.NaN;
                }
            }
        }
        return DECIMAL.matcher(t).matches() ? Double.parseDouble(t) : Double.NaN;
    }

    /** {@code String.prototype.trim()}, with JavaScript's whitespace. */
    public static String trim(String s) {
        int b = 0;
        int e = s.length();
        while (b < e && isSpace(s.charAt(b))) {
            b++;
        }
        while (e > b && isSpace(s.charAt(e - 1))) {
            e--;
        }
        return s.substring(b, e);
    }

    /** {@code m.delete(k)}, which is true when the key was there, whatever its value. */
    public static boolean delete(Map<?, ?> m, Object k) {
        boolean had = m.containsKey(k);
        m.remove(k);
        return had;
    }

    /**
     * The exactly rounded power for the small integer exponents the calc uses, which agrees with V8 to the last bit far
     * more often than Math.pow or StrictMath.pow.
     */
    public static double pow(double x, double y) {
        if (Double.isNaN(y) || (Math.abs(x) == 1 && Double.isInfinite(y))) {
            return Double.NaN;
        }
        if (y == Math.rint(y) && Math.abs(y) <= 64 && !Double.isNaN(x) && !Double.isInfinite(x) && x != 0) {
            if (y == 1) {
                return x;
            }
            if (y == 2) {
                return x * x;
            }
            BigDecimal p = new BigDecimal(x).pow((int) Math.abs(y));
            return y >= 0 ? p.doubleValue() : BigDecimal.ONE.divide(p, MathContext.DECIMAL128).doubleValue();
        }
        return StrictMath.pow(x, y);
    }

    public static double length(String s) {
        return s.length();
    }

    public static double length(Collection<?> c) {
        return c.size();
    }

    public static double size(Map<?, ?> m) {
        return m.size();
    }

    /** Number.prototype.toString() with no radix. */
    public static String str(double x) {
        if (Double.isNaN(x)) {
            return "NaN";
        }
        if (Double.isInfinite(x)) {
            return x > 0 ? "Infinity" : "-Infinity";
        }
        if (x == 0) {
            return "0";
        }
        if (x == Math.rint(x) && Math.abs(x) < 9007199254740992.0) {
            return Long.toString((long) x);
        }
        BigDecimal exact = new BigDecimal(x);
        BigDecimal shortest = null;
        for (int p = 1; p <= 17; p++) {
            BigDecimal d = exact.round(new MathContext(p));
            if (d.doubleValue() == x) {
                shortest = d;
                break;
            }
        }
        if (shortest == null) {
            shortest = exact;
        }
        String unscaled = shortest.unscaledValue().abs().toString();
        int end = unscaled.length();
        while (end > 1 && unscaled.charAt(end - 1) == '0') {
            end--;
        }
        String digits = unscaled.substring(0, end);
        int k = digits.length();
        // x = 0.digits * 10^n, as in the ECMAScript Number::toString algorithm.
        int n = unscaled.length() - shortest.scale();
        String sign = x < 0 ? "-" : "";
        StringBuilder sb = new StringBuilder(sign);
        if (k <= n && n <= 21) {
            sb.append(digits);
            for (int i = 0; i < n - k; i++) {
                sb.append('0');
            }
        } else if (0 < n && n <= 21) {
            sb.append(digits, 0, n).append('.').append(digits.substring(n));
        } else if (-6 < n && n <= 0) {
            sb.append("0.");
            for (int i = 0; i < -n; i++) {
                sb.append('0');
            }
            sb.append(digits);
        } else {
            int e = n - 1;
            sb.append(digits.charAt(0));
            if (k > 1) {
                sb.append('.').append(digits.substring(1));
            }
            sb.append('e').append(e >= 0 ? "+" : "-").append(Math.abs(e));
        }
        return sb.toString();
    }

    public static String str(Object x) {
        if (x == null) {
            return "null";
        }
        if (x instanceof Double) {
            return str((double) (Double) x);
        }
        return x.toString();
    }

    /** {@code typeof x}, where null reads as undefined. */
    public static String typeOf(Object x) {
        if (x == null) {
            return "undefined";
        }
        if (x instanceof Double) {
            return "number";
        }
        if (x instanceof String) {
            return "string";
        }
        if (x instanceof Boolean) {
            return "boolean";
        }
        if (x instanceof JsBigInt) {
            return "bigint";
        }
        if (x instanceof Fn0 || x instanceof Fn1 || x instanceof Fn2 || x instanceof Fn3 || x instanceof Fn4
            || x instanceof VFn0 || x instanceof VFn1 || x instanceof VFn2 || x instanceof VFn3) {
            return "function";
        }
        return "object";
    }

    public static RuntimeException error(String message) {
        return new IllegalStateException(message);
    }

    /** {@code Number.prototype.toFixed(digits)}, rounding the exact value of x half away from zero. */
    public static String toFixed(double x, double digits) {
        int f = (int) trunc(digits);
        if (Double.isNaN(digits) || f < 0 || f > 100) {
            throw error("toFixed() digits argument must be between 0 and 100");
        }
        if (Double.isNaN(x)) {
            return "NaN";
        }
        if (Math.abs(x) >= 1e21 || Double.isInfinite(x)) {
            return str(x);
        }
        String digitsOf = new BigDecimal(Math.abs(x)).setScale(f, RoundingMode.HALF_UP).toPlainString();
        return x < 0 ? "-" + digitsOf : digitsOf;
    }

    private static boolean isSpace(char c) {
        return c == '\t' || c == '\n' || c == 0x0B || c == '\f' || c == '\r' || c == 0xFEFF || c == 0x2028 || c == 0x2029
            || Character.getType(c) == Character.SPACE_SEPARATOR;
    }

    public static double parseInt(String s) {
        return parseInt(s, 0);
    }

    /** The global {@code parseInt(s, radix)}. */
    public static double parseInt(String s, double radix) {
        int i = 0;
        while (i < s.length() && isSpace(s.charAt(i))) {
            i++;
        }
        boolean negative = false;
        if (i < s.length() && (s.charAt(i) == '-' || s.charAt(i) == '+')) {
            negative = s.charAt(i) == '-';
            i++;
        }
        int r = toInt32(radix);
        boolean stripPrefix = true;
        if (r != 0) {
            if (r < 2 || r > 36) {
                return Double.NaN;
            }
            stripPrefix = r == 16;
        } else {
            r = 10;
        }
        if (stripPrefix && s.startsWith("0x", i) || stripPrefix && s.startsWith("0X", i)) {
            i += 2;
            r = 16;
        }
        int start = i;
        while (i < s.length() && Character.digit(s.charAt(i), r) >= 0 && s.charAt(i) < 128) {
            i++;
        }
        if (i == start) {
            return Double.NaN;
        }
        double v = exactDigits(s, start, i, r);
        if (Double.isNaN(v)) {
            v = new java.math.BigInteger(s.substring(start, i), r).doubleValue();
        }
        return negative ? -v : v;
    }

    /** The digits' value if it is below 2^53, so a double holds it exactly, or NaN. */
    private static double exactDigits(String s, int start, int end, int radix) {
        long v = 0;
        for (int i = start; i < end; i++) {
            if (v > (1L << 53) / radix) {
                return Double.NaN;
            }
            v = v * radix + Character.digit(s.charAt(i), radix);
        }
        return v < 1L << 53 ? v : Double.NaN;
    }

    /** Integer-like keys first, ascending, then the rest in their order, as JavaScript orders an object's keys. */
    public static List<String> orderKeys(List<String> keys) {
        List<String> r = new ArrayList<>(keys.size());
        for (int i : keyOrder(keys)) {
            r.add(keys.get(i));
        }
        return r;
    }

    /** The positions of the keys in {@link #orderKeys} order. */
    static int[] keyOrder(List<String> keys) {
        int n = keys.size();
        long[] ints = new long[n];
        int[] rest = new int[n];
        int ni = 0;
        int nr = 0;
        for (int i = 0; i < n; i++) {
            long index = arrayIndex(keys.get(i));
            if (index >= 0) {
                // The index in the high bits and the position in the low ones, so a plain sort orders by index.
                ints[ni++] = index << 31 | i;
            } else {
                rest[nr++] = i;
            }
        }
        java.util.Arrays.sort(ints, 0, ni);
        int[] order = new int[n];
        for (int i = 0; i < ni; i++) {
            order[i] = (int) (ints[i] & Integer.MAX_VALUE);
        }
        System.arraycopy(rest, 0, order, ni, nr);
        return order;
    }

    /** The key as an array index, or -1 if it isn't one. */
    private static long arrayIndex(String k) {
        if (k.isEmpty() || k.length() > 10 || (k.length() > 1 && k.charAt(0) == '0')) {
            return -1;
        }
        long v = 0;
        for (int i = 0; i < k.length(); i++) {
            char c = k.charAt(i);
            if (c < '0' || c > '9') {
                return -1;
            }
            v = v * 10 + (c - '0');
        }
        return v < 4294967295L ? v : -1;
    }

    /** {@code Object.keys(o)}. */
    public static List<String> keys(Object o) {
        if (o instanceof JsObject) {
            return ((JsObject) o).keys();
        }
        if (o instanceof JsRecord) {
            return new ArrayList<>(((JsRecord<?, ?>) o).keys());
        }
        if (o instanceof Map) {
            List<String> r = new ArrayList<>();
            for (Object k : ((Map<?, ?>) o).keySet()) {
                r.add(str(k));
            }
            return orderKeys(r);
        }
        if (o instanceof List) {
            List<String> r = new ArrayList<>();
            for (int i = 0; i < ((List<?>) o).size(); i++) {
                r.add(Integer.toString(i));
            }
            return r;
        }
        if (o == null) {
            throw error("Cannot convert undefined or null to object");
        }
        throw error("Object.keys of an unsupported value");
    }

    private static Object valueAt(Object o, String k) {
        if (o instanceof JsObject) {
            return ((JsObject) o).get(k);
        }
        if (o instanceof List) {
            return ((List<?>) o).get(Integer.parseInt(k));
        }
        Map<?, ?> m = (Map<?, ?>) o;
        if (m.containsKey(k)) {
            return m.get(k);
        }
        for (Map.Entry<?, ?> e : m.entrySet()) {
            if (e.getKey() instanceof Double && str(e.getKey()).equals(k)) {
                return e.getValue();
            }
        }
        return null;
    }

    /** A map's entries with their keys as strings, in {@link #orderKeys} order. */
    @SuppressWarnings("unchecked")
    private static <V> List<Tuple2<String, V>> mapEntries(Map<?, ?> m) {
        List<Tuple2<String, V>> entries = new ArrayList<>(m.size());
        if (m instanceof JsRecord) {
            for (Tuple2<String, ?> e : ((JsRecord<?, ?>) m).entries()) {
                entries.add(new Tuple2<>(e.e0, (V) e.e1));
            }
            return entries;
        }
        List<String> keys = new ArrayList<>(m.size());
        List<Object> values = new ArrayList<>(m.size());
        for (Map.Entry<?, ?> e : m.entrySet()) {
            keys.add(str(e.getKey()));
            values.add(e.getValue());
        }
        for (int i : keyOrder(keys)) {
            entries.add(new Tuple2<>(keys.get(i), (V) values.get(i)));
        }
        return entries;
    }

    /** {@code Object.values(o)}. */
    @SuppressWarnings("unchecked")
    public static <V> List<V> values(Object o) {
        if (o instanceof Map && !(o instanceof JsObject)) {
            List<V> r = new ArrayList<>();
            for (Tuple2<String, V> e : Js.<V>mapEntries((Map<?, ?>) o)) {
                r.add(e.e1);
            }
            return r;
        }
        List<V> r = new ArrayList<>();
        for (String k : keys(o)) {
            r.add((V) valueAt(o, k));
        }
        return r;
    }

    /** {@code Object.keys(o)} for a for-of, which only reads the list. */
    public static List<String> keysView(Object o) {
        if (o instanceof JsData) {
            return ((JsData) o).keysView();
        }
        return o instanceof JsRecord ? ((JsRecord<?, ?>) o).keys() : keys(o);
    }

    /** {@code Object.entries(o)} for a for-of, which only reads the list and copies out of its tuples. */
    @SuppressWarnings("unchecked")
    public static <V> List<Tuple2<String, V>> entriesView(Object o) {
        return o instanceof JsRecord ? ((JsRecord<?, V>) o).entries() : entries(o);
    }

    /** {@code Object.entries(o)}. */
    @SuppressWarnings("unchecked")
    public static <V> List<Tuple2<String, V>> entries(Object o) {
        if (o instanceof Map && !(o instanceof JsObject)) {
            return mapEntries((Map<?, ?>) o);
        }
        List<Tuple2<String, V>> r = new ArrayList<>();
        for (String k : keys(o)) {
            r.add(new Tuple2<>(k, (V) valueAt(o, k)));
        }
        return r;
    }

    /** {@code String.prototype.split(sep)}, which unlike Java's keeps trailing empty strings. */
    public static List<String> split(String s, String sep) {
        List<String> r = new ArrayList<>();
        if (sep.isEmpty()) {
            for (int i = 0; i < s.length(); i++) {
                r.add(s.substring(i, i + 1));
            }
            return r;
        }
        int p = 0;
        for (int q = s.indexOf(sep); q >= 0; q = s.indexOf(sep, p)) {
            r.add(s.substring(p, q));
            p = q + sep.length();
        }
        r.add(s.substring(p));
        return r;
    }

    /** {@code String.prototype.split(regex)}, with capture groups spliced in as JavaScript does. */
    public static List<String> split(String s, Pattern sep) {
        List<String> r = new ArrayList<>();
        Matcher m = sep.matcher(s).useTransparentBounds(true).useAnchoringBounds(false);
        if (s.isEmpty()) {
            if (!m.lookingAt()) {
                r.add(s);
            }
            return r;
        }
        int p = 0;
        int q = p;
        while (q < s.length()) {
            m.region(q, s.length());
            if (!m.lookingAt() || m.end() == p) {
                q++;
                continue;
            }
            r.add(s.substring(p, q));
            for (int g = 1; g <= m.groupCount(); g++) {
                r.add(m.group(g));
            }
            p = m.end();
            q = p;
        }
        r.add(s.substring(p));
        return r;
    }

    /** {@code process.env}: empty unless the embedding application fills it. */
    public static final Map<String, String> ENV = new LinkedHashMap<>();

    /** Where {@code console} output goes: the method name and the arguments; dropped by default. */
    public static volatile VFn2<String, List<Object>> console = (level, args) -> {
    };

    public static void console(String level, Object... args) {
        console.apply(level, java.util.Arrays.asList(args));
    }
}
