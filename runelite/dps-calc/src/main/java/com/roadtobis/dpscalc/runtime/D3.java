package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.List;

/** The d3-array functions the calc uses, with d3's skipping of null and NaN values. */
public final class D3 {
    private D3() {
    }

    public static double sum(List<Double> a) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).sum();
        }
        return sum(a, x -> x);
    }

    public static <T> double sum(List<T> a, Fn1<? super T, Double> f) {
        double s = 0;
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            Double v = f.apply(x);
            if (v != null && !v.isNaN()) {
                s += v;
            }
        }
        return s;
    }

    public static Double max(List<Double> a) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).max();
        }
        return max(a, x -> x);
    }

    public static <T> Double max(List<T> a, Fn1<? super T, Double> f) {
        Double r = null;
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            Double v = f.apply(x);
            if (v != null && !v.isNaN() && (r == null || v > r)) {
                r = v;
            }
        }
        return r;
    }

    public static Double min(List<Double> a) {
        if (a instanceof JsNumList) {
            return ((JsNumList) a).min();
        }
        return min(a, x -> x);
    }

    public static <T> Double min(List<T> a, Fn1<? super T, Double> f) {
        Double r = null;
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            T x = a.get(i);
            Double v = f.apply(x);
            if (v != null && !v.isNaN() && (r == null || v < r)) {
                r = v;
            }
        }
        return r;
    }

    public static <T> boolean some(List<T> a, Fn1<? super T, Boolean> f) {
        return JsArray.some(a, f);
    }

    public static <A, B> List<Tuple2<A, B>> cross(List<A> a, List<B> b) {
        List<Tuple2<A, B>> r = new ArrayList<>(a.size() * b.size());
        for (int i = 0, n = a.size(); i < n && i < a.size(); i++) {
            A x = a.get(i);
            for (B y : b) {
                r.add(new Tuple2<>(x, y));
            }
        }
        return r;
    }

    public static List<Double> range(double stop) {
        return range(0, stop, 1);
    }

    public static List<Double> range(double start, double stop) {
        return range(start, stop, 1);
    }

    public static List<Double> range(double start, double stop, double step) {
        int n = (int) Math.max(0, Math.ceil((stop - start) / step));
        List<Double> r = new ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            r.add(start + i * step);
        }
        return r;
    }
}
