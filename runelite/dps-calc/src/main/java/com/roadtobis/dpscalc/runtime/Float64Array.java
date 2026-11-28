package com.roadtobis.dpscalc.runtime;

/** A JavaScript Float64Array. A subarray is a view that shares its parent's storage. */
public final class Float64Array {
    private final double[] buf;
    private final int offset;
    private final int length;

    public Float64Array(double length) {
        double n = Double.isNaN(length) ? 0 : Js.trunc(length);
        if (n < 0 || n > Integer.MAX_VALUE - 8) {
            throw Js.error("Invalid typed array length: " + Js.str(length));
        }
        this.buf = new double[(int) n];
        this.offset = 0;
        this.length = (int) n;
    }

    private Float64Array(double[] buf, int offset, int length) {
        this.buf = buf;
        this.offset = offset;
        this.length = length;
    }

    public double length() {
        return length;
    }

    /** {@code a[i]}; out of range, where JavaScript reads undefined, this reads NaN. */
    public double get(double i) {
        int idx = (int) i;
        return idx == i && idx >= 0 && idx < length ? buf[offset + idx] : Double.NaN;
    }

    /** {@code a[i] = v}, which does nothing out of range. */
    public double set(double i, double v) {
        int idx = (int) i;
        if (idx == i && idx >= 0 && idx < length) {
            buf[offset + idx] = v;
        }
        return v;
    }

    public Float64Array subarray(double begin) {
        return subarray(begin, length);
    }

    public Float64Array subarray(double begin, double end) {
        int b = relative(begin);
        int e = Math.max(relative(end), b);
        return new Float64Array(buf, offset + b, e - b);
    }

    private int relative(double x) {
        double r = Double.isNaN(x) ? 0 : Js.trunc(x);
        return (int) (r < 0 ? Math.max(length + r, 0) : Math.min(r, length));
    }
}
