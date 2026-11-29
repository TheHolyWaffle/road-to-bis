package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Array.prototype methods over Java lists. Every list returned is a new, mutable ArrayList. */
public final class JsArray {
    private JsArray() {
    }

    @SafeVarargs
    public static <T> List<T> of(T... xs) {
        List<T> r = new ArrayList<>(Math.max(xs.length, 4));
        Collections.addAll(r, xs);
        return r;
    }

    /** {@code new Array(n)}: n holes, which read as undefined. */
    public static <T> List<T> ofLength(double n) {
        if (n < 0 || n != Math.floor(n) || n > 4294967295.0) {
            throw Js.error("Invalid array length");
        }
        return new ArrayList<>(Collections.nCopies((int) n, (T) null));
    }

    /** The values a Map's keys() or values() iterates, read into a new list. */
    public static <T> List<T> from(Collection<? extends T> c) {
        return new ArrayList<>(c);
    }

    /** The entries a Map's entries() iterates, read into a new list. */
    public static <K, V> List<Tuple2<K, V>> entries(Map<K, V> m) {
        List<Tuple2<K, V>> r = new ArrayList<>(m.size());
        for (Map.Entry<K, V> e : m.entrySet()) {
            r.add(new Tuple2<>(e.getKey(), e.getValue()));
        }
        return r;
    }

    public static <T> List<T> fill(List<T> a, T v) {
        return fill(a, v, 0, a.size());
    }

    public static <T> List<T> fill(List<T> a, T v, double start) {
        return fill(a, v, start, a.size());
    }

    public static <T> List<T> fill(List<T> a, T v, double start, double end) {
        int n = a.size();
        for (int i = clampIndex(start, n), e = clampIndex(end, n); i < e; i++) {
            a.set(i, v);
        }
        return a;
    }

    public static <R> List<R> flat(List<?> a) {
        return flat(a, 1);
    }

    /** {@code a.flat(depth)}. */
    @SuppressWarnings("unchecked")
    public static <R> List<R> flat(List<?> a, double depth) {
        List<R> r = new ArrayList<>();
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            Object x = a.get(i);
            if (x instanceof List && depth >= 1) {
                r.addAll(JsArray.<R>flat((List<?>) x, depth - 1));
            } else {
                r.add((R) x);
            }
        }
        return r;
    }

    /** {@code a.sort()}: by the elements' strings, in UTF-16 code unit order, with undefined last. */
    public static <T> List<T> sort(List<T> a) {
        return sortDefined(a, (x, y) -> Js.str(x).compareTo(Js.str(y)));
    }

    /** {@code a.sort(cmp)}: stable, with undefined last. */
    public static <T> List<T> sort(List<T> a, Fn2<? super T, ? super T, Double> cmp) {
        return sortDefined(a, (x, y) -> {
            double r = cmp.apply(x, y);
            return r < 0 ? -1 : r > 0 ? 1 : 0;
        });
    }

    private static <T> List<T> sortDefined(List<T> a, java.util.Comparator<T> c) {
        List<T> defined = new ArrayList<>();
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            if (x != null) {
                defined.add(x);
            }
        }
        defined.sort(c);
        for (int i = 0; i < a.size(); i++) {
            a.set(i, i < defined.size() ? defined.get(i) : null);
        }
        return a;
    }

    /** Array spread: {@code [...a, ...b]}. */
    @SafeVarargs
    @SuppressWarnings("unchecked")
    public static <T> List<T> concat(List<? extends T>... lists) {
        boolean nums = true;
        for (List<? extends T> l : lists) {
            nums &= l instanceof JsNumList;
        }
        List<T> r = nums ? (List<T>) new JsNumList() : new ArrayList<>();
        for (List<? extends T> l : lists) {
            r.addAll(l);
        }
        return r;
    }

    /** {@code a[i]}, which is undefined out of range. */
    public static <T> T get(List<T> a, double i) {
        int idx = (int) i;
        return idx == i && idx >= 0 && idx < a.size() ? a.get(idx) : null;
    }

    /** {@code a[i]} of a number array, which keeps number arrays out of {@link #get}'s profile. */
    public static Double numAt(List<Double> a, double i) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).at(i);
        }
        int idx = (int) i;
        return idx == i && idx >= 0 && idx < a.size() ? a.get(idx) : null;
    }

    public static <T> T set(List<T> a, double i, T v) {
        int idx = (int) i;
        if (idx != i || idx < 0) {
            throw Js.error("Unsupported array index " + i);
        }
        while (a.size() <= idx) {
            a.add(null);
        }
        a.set(idx, v);
        return v;
    }

    public static <T> double push(List<T> a, T v) {
        a.add(v);
        return a.size();
    }

    public static <T> double pushAll(List<T> a, List<? extends T> vs) {
        a.addAll(vs);
        return a.size();
    }

    /** {@code a.map(f)} where f always returns a number. */
    public static <T> List<Double> mapNum(List<T> a, NumFn1<? super T> f) {
        JsNumList r = new JsNumList(a.size());
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            r.push(f.apply(x));
        }
        return r;
    }

    /** {@code a.map(f)} where f returns a number or undefined. */
    public static <T> List<Double> mapNumBoxed(List<T> a, Fn0<Double> f) {
        JsNumList r = new JsNumList(a.size());
        for (int i = 0; i < a.size(); i++) {
            r.add(f.apply());
        }
        return r;
    }

    public static <T> List<Double> mapNumBoxed(List<T> a, Fn1<? super T, Double> f) {
        JsNumList r = new JsNumList(a.size());
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            r.add(f.apply(x));
        }
        return r;
    }

    public static <T> List<Double> mapNumBoxed(List<T> a, Fn2<? super T, Double, Double> f) {
        JsNumList r = new JsNumList(a.size());
        for (int i = 0; i < a.size(); i++) {
            r.add(f.apply(a.get(i), (double) i));
        }
        return r;
    }

    public static <T, R> List<R> map(List<T> a, Fn0<? extends R> f) {
        List<R> r = new ArrayList<>(a.size());
        for (int i = 0; i < a.size(); i++) {
            r.add(f.apply());
        }
        return r;
    }

    @SuppressWarnings("unchecked")
    public static <T, R> List<R> map(List<T> a, Fn1<? super T, ? extends R> f) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).map((Fn1<? super Double, ? extends R>) f);
        }
        List<R> r = new ArrayList<>(a.size());
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            r.add(f.apply(x));
        }
        return r;
    }

    @SuppressWarnings("unchecked")
    public static <T, R> List<R> map(List<T> a, Fn2<? super T, Double, ? extends R> f) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).map((Fn2<? super Double, Double, ? extends R>) f);
        }
        List<R> r = new ArrayList<>(a.size());
        for (int i = 0; i < a.size(); i++) {
            r.add(f.apply(a.get(i), (double) i));
        }
        return r;
    }

    @SuppressWarnings("unchecked")
    public static <T> List<T> filter(List<T> a, Fn1<? super T, Boolean> f) {
        if (a instanceof JsNumList) {
            return (List<T>) ((JsNumList) a).filter((Fn1<? super Double, Boolean>) f);
        }
        List<T> r = new ArrayList<>();
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            if (f.apply(x)) {
                r.add(x);
            }
        }
        return r;
    }

    /** Visits the indexes the list had when the call began, reading each element when it is reached, as JavaScript does. */
    @SuppressWarnings("unchecked")
    public static <T> void forEach(List<T> a, VFn1<? super T> f) {
        if (a instanceof JsNumList) {
            ((JsNumList) a).forEach((VFn1<? super Double>) f);
            return;
        }
        int n = a.size();
        for (int i = 0; i < n && i < a.size(); i++) {
            f.apply(a.get(i));
        }
    }

    @SuppressWarnings("unchecked")
    public static <T> void forEach(List<T> a, VFn2<? super T, Double> f) {
        if (a instanceof JsNumList) {
            ((JsNumList) a).forEach((VFn2<? super Double, Double>) f);
            return;
        }
        int n = a.size();
        for (int i = 0; i < n && i < a.size(); i++) {
            f.apply(a.get(i), (double) i);
        }
    }

    @SuppressWarnings("unchecked")
    public static <T> boolean some(List<T> a, Fn1<? super T, Boolean> f) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).findIndex((Fn1<? super Double, Boolean>) f, true) >= 0;
        }
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            if (f.apply(x)) {
                return true;
            }
        }
        return false;
    }

    @SuppressWarnings("unchecked")
    public static <T> boolean every(List<T> a, Fn1<? super T, Boolean> f) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).findIndex((Fn1<? super Double, Boolean>) f, false) < 0;
        }
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            if (!f.apply(x)) {
                return false;
            }
        }
        return true;
    }

    @SuppressWarnings("unchecked")
    public static <T> T find(List<T> a, Fn1<? super T, Boolean> f) {
        if (a instanceof JsNumList) {
            int i = ((JsNumList) a).findIndex((Fn1<? super Double, Boolean>) f, true);
            return i < 0 ? null : (T) a.get(i);
        }
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            if (f.apply(x)) {
                return x;
            }
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    public static <T> double findIndex(List<T> a, Fn1<? super T, Boolean> f) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).findIndex((Fn1<? super Double, Boolean>) f, true);
        }
        for (int i = 0; i < a.size(); i++) {
            if (f.apply(a.get(i))) {
                return i;
            }
        }
        return -1;
    }

    public static boolean includes(List<?> a, double v) {
        return a instanceof JsNumList ? ((JsNumList) a).includes(v) : includesBoxed(a, v);
    }

    private static boolean includesBoxed(List<?> a, double v) {
        if (Double.isNaN(v)) {
            for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
                Object x = a.get(i);
                if (x instanceof Double && ((Double) x).isNaN()) {
                    return true;
                }
            }
            return false;
        }
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            Object x = a.get(i);
            if (x instanceof Double && (Double) x == v) {
                return true;
            }
        }
        return false;
    }

    /** SameValueZero, as Array.prototype.includes compares. */
    public static boolean includes(List<?> a, Object v) {
        return a instanceof JsNumList ? ((JsNumList) a).includes(v) : includesBoxed(a, v);
    }

    private static boolean includesBoxed(List<?> a, Object v) {
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            Object x = a.get(i);
            if (Js.same(x, v) || (x instanceof Double && v instanceof Double && ((Double) x).isNaN() && ((Double) v).isNaN())) {
                return true;
            }
        }
        return false;
    }

    public static double indexOf(List<?> a, double v) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).indexOf(v);
        }
        return indexOf(a, (Object) v);
    }

    public static double indexOf(List<?> a, Object v) {
        if (a instanceof JsNumList) {
            JsNumList l = (JsNumList) a;
            return v == null ? l.indexOfHole() : v instanceof Double ? l.indexOf((Double) v) : -1;
        }
        for (int i = 0; i < a.size(); i++) {
            if (Js.same(a.get(i), v)) {
                return i;
            }
        }
        return -1;
    }

    public static <T> List<T> slice(List<T> a, double start) {
        return slice(a, start, a.size());
    }

    public static <T> List<T> slice(List<T> a, double start, double end) {
        int n = a.size();
        int s = clampIndex(start, n);
        int e = clampIndex(end, n);
        if (a instanceof JsNumList) {
            @SuppressWarnings("unchecked")
            List<T> r = (List<T>) ((JsNumList) a).slice(s, e);
            return r;
        }
        return s >= e ? new ArrayList<>() : new ArrayList<>(a.subList(s, e));
    }

    private static int clampIndex(double i, int n) {
        double t = Js.trunc(i);
        if (Double.isNaN(t)) {
            return 0;
        }
        if (t < 0) {
            return (int) Math.max(0, n + t);
        }
        return (int) Math.min(t, n);
    }

    public static <T> T reduce(List<T> a, Fn2<? super T, ? super T, ? extends T> f) {
        if (a.isEmpty()) {
            throw Js.error("Reduce of empty array with no initial value");
        }
        T acc = a.get(0);
        for (int i = 1; i < a.size(); i++) {
            acc = f.apply(acc, a.get(i));
        }
        return acc;
    }

    @SuppressWarnings("unchecked")
    public static <T, R> R reduce(List<T> a, Fn2<? super R, ? super T, ? extends R> f, R initial) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).reduce((Fn2<? super R, ? super Double, ? extends R>) f, initial);
        }
        R acc = initial;
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            acc = f.apply(acc, x);
        }
        return acc;
    }

    public static String join(List<?> a, String sep) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < a.size(); i++) {
            if (i > 0) {
                sb.append(sep);
            }
            Object x = a.get(i);
            if (x != null) {
                sb.append(Js.str(x));
            }
        }
        return sb.toString();
    }

    public static String join(List<?> a) {
        return join(a, ",");
    }
}
