package com.roadtobis.dpscalc.runtime;

/**
 * A JavaScript Float64Array. A subarray is a view that shares its parent's storage. Storage is allocated a page at a
 * time on first write, as an engine's zeroed memory is only committed when touched, so a large mostly-unwritten array
 * (the TTK distribution's ticks × HP grid) costs what is written rather than its full length.
 */
public final class Float64Array {
    private static final int PAGE_BITS = 12;
    private static final int PAGE_SIZE = 1 << PAGE_BITS;
    private static final int PAGE_MASK = PAGE_SIZE - 1;

    private final double[][] pages;
    private final int offset;
    private final int length;

    public Float64Array(double length) {
        double n = Double.isNaN(length) ? 0 : Js.trunc(length);
        if (n < 0 || n > Integer.MAX_VALUE - 8) {
            throw Js.error("Invalid typed array length: " + Js.str(length));
        }
        this.pages = new double[(int) ((n + PAGE_SIZE - 1) / PAGE_SIZE)][];
        this.offset = 0;
        this.length = (int) n;
    }

    private Float64Array(double[][] pages, int offset, int length) {
        this.pages = pages;
        this.offset = offset;
        this.length = length;
    }

    public double length() {
        return length;
    }

    /** {@code a[i]}; out of range, where JavaScript reads undefined, this reads NaN. */
    public double get(double i) {
        int idx = (int) i;
        if (idx != i || idx < 0 || idx >= length) {
            return Double.NaN;
        }
        int at = offset + idx;
        double[] page = pages[at >>> PAGE_BITS];
        return page == null ? 0 : page[at & PAGE_MASK];
    }

    /** {@code a[i] = v}, which does nothing out of range. */
    public double set(double i, double v) {
        int idx = (int) i;
        if (idx == i && idx >= 0 && idx < length) {
            int at = offset + idx;
            double[] page = pages[at >>> PAGE_BITS];
            if (page == null) {
                if (v == 0 && Double.doubleToRawLongBits(v) == 0) {
                    return v;
                }
                page = new double[PAGE_SIZE];
                pages[at >>> PAGE_BITS] = page;
            }
            page[at & PAGE_MASK] = v;
        }
        return v;
    }

    /** The first index from {@code from} whose element is not ±0, or the length if there is none. */
    public int nextNonZero(int from) {
        int at = offset + Math.max(from, 0);
        int end = offset + length;
        while (at < end) {
            double[] page = pages[at >>> PAGE_BITS];
            int pageEnd = Math.min(end, (at | PAGE_MASK) + 1);
            if (page != null) {
                for (int j = at & PAGE_MASK, last = j + pageEnd - at; j < last; j++) {
                    if (page[j] != 0) {
                        return at + (j - (at & PAGE_MASK)) - offset;
                    }
                }
            }
            at = pageEnd;
        }
        return length;
    }

    public Float64Array subarray(double begin) {
        return subarray(begin, length);
    }

    public Float64Array subarray(double begin, double end) {
        int b = relative(begin);
        int e = Math.max(relative(end), b);
        return new Float64Array(pages, offset + b, e - b);
    }

    private int relative(double x) {
        double r = Double.isNaN(x) ? 0 : Js.trunc(x);
        return (int) (r < 0 ? Math.max(length + r, 0) : Math.min(r, length));
    }
}
