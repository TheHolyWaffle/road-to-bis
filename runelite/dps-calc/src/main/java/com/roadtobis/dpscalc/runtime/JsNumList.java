package com.roadtobis.dpscalc.runtime;

import java.util.AbstractList;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.RandomAccess;

/**
 * A JavaScript array of numbers, stored unboxed. Holes and undefined elements read as null; they are stored as a NaN
 * with a payload no arithmetic produces from the stored values, since every NaN written is stored as the canonical one.
 */
public final class JsNumList extends AbstractList<Double> implements RandomAccess {
    private static final long HOLE_BITS = 0x7ff8_0000_0000_deadL;
    private static final double HOLE = Double.longBitsToDouble(HOLE_BITS);
    private static final double[] EMPTY = {};

    private double[] a;
    private int n;
    private final boolean readOnly;

    private JsNumList(double[] a, int n, boolean readOnly) {
        this.a = a;
        this.n = n;
        this.readOnly = readOnly;
    }

    public JsNumList() {
        this(EMPTY, 0, false);
    }

    public JsNumList(int capacity) {
        this(capacity == 0 ? EMPTY : new double[capacity], 0, false);
    }

    /** {@code [x, y, ...]}. */
    public static JsNumList of(double... xs) {
        for (int i = 0; i < xs.length; i++) {
            xs[i] = canonical(xs[i]);
        }
        return new JsNumList(xs, xs.length, false);
    }

    /** {@code [x, y, ...]} with elements that may be undefined. */
    public static JsNumList ofBoxed(Double... xs) {
        double[] r = new double[xs.length];
        for (int i = 0; i < xs.length; i++) {
            r[i] = store(xs[i]);
        }
        return new JsNumList(r, r.length, false);
    }

    /** A literal that is only ever read. */
    public static JsNumList constant(double... xs) {
        for (int i = 0; i < xs.length; i++) {
            xs[i] = canonical(xs[i]);
        }
        return new JsNumList(xs, xs.length, true);
    }

    /** {@code new Array(n)}: n holes. */
    public static JsNumList ofLength(double len) {
        if (len < 0 || len != Math.floor(len) || len > 4294967295.0) {
            throw Js.error("Invalid array length");
        }
        int k = (int) len;
        double[] r = new double[k];
        Arrays.fill(r, HOLE);
        return new JsNumList(r, k, false);
    }

    public static JsNumList copyOf(Collection<? extends Double> c) {
        if (c instanceof JsNumList) {
            JsNumList l = (JsNumList) c;
            return new JsNumList(Arrays.copyOf(l.a, l.n), l.n, false);
        }
        JsNumList r = new JsNumList(c.size());
        for (Double x : c) {
            r.push(store(x));
        }
        return r;
    }

    private static double canonical(double v) {
        return v != v ? Double.NaN : v;
    }

    private static double store(Double v) {
        return v == null ? HOLE : canonical(v);
    }

    private static boolean isHole(double v) {
        return v != v && Double.doubleToRawLongBits(v) == HOLE_BITS;
    }

    private void writable() {
        if (readOnly) {
            throw new UnsupportedOperationException();
        }
    }

    private void grow(int min) {
        a = Arrays.copyOf(a, Math.max(min, Math.max(4, a.length + (a.length >> 1))));
    }

    @Override
    public int size() {
        return n;
    }

    @Override
    public Double get(int i) {
        if (i >= n) {
            throw new IndexOutOfBoundsException("Index " + i + " out of bounds for length " + n);
        }
        double v = a[i];
        return isHole(v) ? null : v;
    }

    @Override
    public Double set(int i, Double v) {
        writable();
        Double old = get(i);
        a[i] = store(v);
        return old;
    }

    public void push(double v) {
        writable();
        if (n == a.length) {
            grow(n + 1);
        }
        a[n++] = canonical(v);
    }

    @Override
    public boolean add(Double v) {
        writable();
        if (n == a.length) {
            grow(n + 1);
        }
        a[n++] = store(v);
        modCount++;
        return true;
    }

    @Override
    public void add(int i, Double v) {
        writable();
        if (i < 0 || i > n) {
            throw new IndexOutOfBoundsException("Index " + i + " out of bounds for length " + n);
        }
        if (n == a.length) {
            grow(n + 1);
        }
        System.arraycopy(a, i, a, i + 1, n - i);
        a[i] = store(v);
        n++;
        modCount++;
    }

    @Override
    public boolean addAll(Collection<? extends Double> c) {
        writable();
        if (c instanceof JsNumList) {
            JsNumList l = (JsNumList) c;
            int k = l.n;
            if (n + k > a.length) {
                grow(n + k);
            }
            System.arraycopy(l.a, 0, a, n, k);
            n += k;
            modCount++;
            return k != 0;
        }
        return super.addAll(c);
    }

    @Override
    public Double remove(int i) {
        writable();
        Double old = get(i);
        System.arraycopy(a, i + 1, a, i, n - i - 1);
        n--;
        modCount++;
        return old;
    }

    @Override
    protected void removeRange(int from, int to) {
        writable();
        System.arraycopy(a, to, a, from, n - to);
        n -= to - from;
        modCount++;
    }

    @Override
    public void clear() {
        writable();
        n = 0;
        modCount++;
    }

    /** SameValueZero, as Array.prototype.includes compares. */
    public boolean includes(double v) {
        double[] xs = a;
        int k = n;
        if (v != v) {
            for (int i = 0; i < k; i++) {
                if (Double.doubleToRawLongBits(xs[i]) == Double.doubleToRawLongBits(Double.NaN)) {
                    return true;
                }
            }
            return false;
        }
        for (int i = 0; i < k; i++) {
            if (xs[i] == v) {
                return true;
            }
        }
        return false;
    }

    public boolean includes(Object v) {
        return v == null ? includesHole() : v instanceof Double && includes((double) (Double) v);
    }

    private boolean includesHole() {
        for (int i = 0; i < n; i++) {
            if (isHole(a[i])) {
                return true;
            }
        }
        return false;
    }

    /** Strict equality, as Array.prototype.indexOf compares. */
    public int indexOf(double v) {
        double[] xs = a;
        for (int i = 0, k = n; i < k; i++) {
            if (xs[i] == v) {
                return i;
            }
        }
        return -1;
    }

    public int indexOfHole() {
        for (int i = 0; i < n; i++) {
            if (isHole(a[i])) {
                return i;
            }
        }
        return -1;
    }

    /** d3.sum: skips undefined and NaN. */
    public double sum() {
        double s = 0;
        for (int i = 0, k = n; i < k; i++) {
            double v = a[i];
            if (v == v) {
                s += v;
            }
        }
        return s;
    }

    /** d3.max: skips undefined and NaN, and is undefined when nothing is left. */
    public Double max() {
        boolean any = false;
        double r = 0;
        for (int i = 0, k = n; i < k; i++) {
            double v = a[i];
            if (v == v && (!any || v > r)) {
                r = v;
                any = true;
            }
        }
        return any ? r : null;
    }

    public Double min() {
        boolean any = false;
        double r = 0;
        for (int i = 0, k = n; i < k; i++) {
            double v = a[i];
            if (v == v && (!any || v < r)) {
                r = v;
                any = true;
            }
        }
        return any ? r : null;
    }

    public JsNumList slice(int from, int to) {
        return from >= to ? new JsNumList() : new JsNumList(Arrays.copyOfRange(a, from, to), to - from, false);
    }

    public void fill(double v, int from, int to) {
        writable();
        Arrays.fill(a, from, to, canonical(v));
    }

    /** {@code a[i]}, which is undefined out of range. */
    public Double at(double i) {
        int idx = (int) i;
        if (idx != i || idx < 0 || idx >= n) {
            return null;
        }
        double v = a[idx];
        return isHole(v) ? null : v;
    }

    public Double at(int i) {
        if (i < 0 || i >= n) {
            return null;
        }
        double v = a[i];
        return isHole(v) ? null : v;
    }

    // Array methods with callbacks, for arrays the converter knows hold numbers. They loop over a JsNumList by its own
    // calls, and leave other lists to JsArray, so JsArray's loops keep the receiver profiles they had.

    public static <R> List<R> map(List<Double> l, Fn0<? extends R> f) {
        return JsArray.map(l, f);
    }

    public static <R> List<R> map(List<Double> l, Fn1<? super Double, ? extends R> f) {
        if (!(l instanceof JsNumList)) {
            return JsArray.map(l, f);
        }
        JsNumList a = (JsNumList) l;
        List<R> r = new ArrayList<>(a.n);
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            r.add(f.apply(a.get(i)));
        }
        return r;
    }

    public static <R> List<R> map(List<Double> l, Fn2<? super Double, Double, ? extends R> f) {
        if (!(l instanceof JsNumList)) {
            return JsArray.map(l, f);
        }
        JsNumList a = (JsNumList) l;
        List<R> r = new ArrayList<>(a.n);
        for (int i = 0; i < a.n; i++) {
            r.add(f.apply(a.get(i), (double) i));
        }
        return r;
    }

    public static List<Double> mapNum(List<Double> l, NumFn1<? super Double> f) {
        if (!(l instanceof JsNumList)) {
            return JsArray.mapNum(l, f);
        }
        JsNumList a = (JsNumList) l;
        JsNumList r = new JsNumList(a.n);
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            r.push(f.apply(a.get(i)));
        }
        return r;
    }

    public static List<Double> filter(List<Double> l, Fn1<? super Double, Boolean> f) {
        if (!(l instanceof JsNumList)) {
            return JsArray.filter(l, f);
        }
        JsNumList a = (JsNumList) l;
        JsNumList r = new JsNumList();
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            double v = a.a[i];
            if (f.apply(isHole(v) ? null : v)) {
                r.push(v);
            }
        }
        return r;
    }

    public static void forEach(List<Double> l, VFn1<? super Double> f) {
        if (!(l instanceof JsNumList)) {
            JsArray.forEach(l, f);
            return;
        }
        JsNumList a = (JsNumList) l;
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            f.apply(a.get(i));
        }
    }

    public static void forEach(List<Double> l, VFn2<? super Double, Double> f) {
        if (!(l instanceof JsNumList)) {
            JsArray.forEach(l, f);
            return;
        }
        JsNumList a = (JsNumList) l;
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            f.apply(a.get(i), (double) i);
        }
    }

    /** The first index of a JsNumList whose element f is {@code want} for, or -1. */
    private static int indexWhere(JsNumList a, Fn1<? super Double, Boolean> f, boolean want) {
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            if (f.apply(a.get(i)) == want) {
                return i;
            }
        }
        return -1;
    }

    public static boolean some(List<Double> l, Fn1<? super Double, Boolean> f) {
        return l instanceof JsNumList ? indexWhere((JsNumList) l, f, true) >= 0 : JsArray.some(l, f);
    }

    public static boolean every(List<Double> l, Fn1<? super Double, Boolean> f) {
        return l instanceof JsNumList ? indexWhere((JsNumList) l, f, false) < 0 : JsArray.every(l, f);
    }

    public static Double find(List<Double> l, Fn1<? super Double, Boolean> f) {
        if (!(l instanceof JsNumList)) {
            return JsArray.find(l, f);
        }
        int i = indexWhere((JsNumList) l, f, true);
        return i < 0 ? null : l.get(i);
    }

    public static double findIndex(List<Double> l, Fn1<? super Double, Boolean> f) {
        return l instanceof JsNumList ? indexWhere((JsNumList) l, f, true) : JsArray.findIndex(l, f);
    }

    public static <R> R reduce(List<Double> l, Fn2<? super R, ? super Double, ? extends R> f, R initial) {
        if (!(l instanceof JsNumList)) {
            return JsArray.reduce(l, f, initial);
        }
        JsNumList a = (JsNumList) l;
        R acc = initial;
        for (int i = 0, k = a.n; i < k && i < a.n; i++) {
            acc = f.apply(acc, a.get(i));
        }
        return acc;
    }
}
