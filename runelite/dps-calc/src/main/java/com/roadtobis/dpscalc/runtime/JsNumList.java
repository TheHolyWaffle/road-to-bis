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

    // The loops of JsArray's methods, with calls this class's own, so that they don't add a receiver type to the
    // generic loops' profiles.

    <R> List<R> map(Fn1<? super Double, ? extends R> f) {
        List<R> r = new ArrayList<>(n);
        for (int i = 0, k = n; i < k && i < n; i++) {
            r.add(f.apply(get(i)));
        }
        return r;
    }

    <R> List<R> map(Fn2<? super Double, Double, ? extends R> f) {
        List<R> r = new ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            r.add(f.apply(get(i), (double) i));
        }
        return r;
    }

    JsNumList filter(Fn1<? super Double, Boolean> f) {
        JsNumList r = new JsNumList();
        for (int i = 0, k = n; i < k && i < n; i++) {
            double v = a[i];
            if (f.apply(isHole(v) ? null : v)) {
                r.push(v);
            }
        }
        return r;
    }

    void forEach(VFn1<? super Double> f) {
        for (int i = 0, k = n; i < k && i < n; i++) {
            f.apply(get(i));
        }
    }

    void forEach(VFn2<? super Double, Double> f) {
        for (int i = 0, k = n; i < k && i < n; i++) {
            f.apply(get(i), (double) i);
        }
    }

    /** The first index whose element f is {@code want} for, or -1. */
    int findIndex(Fn1<? super Double, Boolean> f, boolean want) {
        for (int i = 0, k = n; i < k && i < n; i++) {
            if (f.apply(get(i)) == want) {
                return i;
            }
        }
        return -1;
    }

    <R> R reduce(Fn2<? super R, ? super Double, ? extends R> f, R initial) {
        R acc = initial;
        for (int i = 0, k = n; i < k && i < n; i++) {
            acc = f.apply(acc, get(i));
        }
        return acc;
    }
}
