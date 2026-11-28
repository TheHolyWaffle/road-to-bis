package com.roadtobis.dpscalc.runtime;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.Collection;
import java.util.Map;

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

    public static boolean isInteger(double x) {
        return !Double.isInfinite(x) && x == Math.floor(x);
    }

    public static double trunc(double x) {
        return x < 0 ? Math.ceil(x) : Math.floor(x);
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
        return x - f >= 0.5 ? f + 1 : f;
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
        BigDecimal shortest = null;
        for (int p = 1; p <= 17; p++) {
            BigDecimal d = new BigDecimal(x).round(new MathContext(p));
            if (d.doubleValue() == x) {
                shortest = d;
                break;
            }
        }
        if (shortest == null) {
            shortest = new BigDecimal(x);
        }
        String unscaled = shortest.unscaledValue().abs().toString();
        String digits = unscaled.replaceAll("0+$", "");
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
        if (x instanceof java.math.BigInteger) {
            return "bigint";
        }
        if (x instanceof Fn0 || x instanceof Fn1 || x instanceof Fn2 || x instanceof Fn3 || x instanceof Fn4
            || x instanceof VFn0 || x instanceof VFn1 || x instanceof VFn2 || x instanceof VFn3) {
            return "function";
        }
        return "object";
    }

    public static String typeOf(double x) {
        return "number";
    }

    public static String typeOf(boolean x) {
        return "boolean";
    }

    public static RuntimeException error(String message) {
        return new IllegalStateException(message);
    }
}
