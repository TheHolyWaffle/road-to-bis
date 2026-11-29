package com.roadtobis.dpscalc.runtime;

import java.util.Map;
import java.util.TreeMap;

/**
 * A JavaScript Float64Array. A subarray is a view that shares its parent's storage. Storage is allocated on first
 * write, as an engine's zeroed memory is only committed when touched, so a large mostly-unwritten array (the TTK
 * distribution's ticks × HP grid) costs what is written rather than its full length. A write allocates a segment
 * spanning the writing view (or an aligned block of a large one), so each row of a grid gets dense storage that the
 * view caches.
 */
public final class Float64Array {
    private static final int MAX_SEGMENT = 1 << 14;
    private static final int BLOCK = 1 << 12;

    private static final class Storage {
        final int length;
        /** Disjoint segments by absolute start. */
        final TreeMap<Integer, double[]> segments = new TreeMap<>();
        int version;

        Storage(int length) {
            this.length = length;
        }
    }

    private final Storage storage;
    private final int offset;
    private final int length;

    /** The cached segment covers view indices [segLo, segHi), at {@code seg[i + segShift]}. */
    private double[] seg;
    private int segLo;
    private int segHi;
    private int segShift;

    /** What only the slow paths read, allocated on the first, as most views of a grid are never touched. */
    private Slow slow;

    private static final class Slow {
        /** The segment cached before the current one, for a band of indices that straddles two blocks. */
        double[] prevSeg;
        int prevLo;
        int prevHi;
        int prevShift;

        /** View indices [gapLo, gapHi) held no storage when the storage's version was gapVersion. */
        int gapLo;
        int gapHi;
        int gapVersion = -1;

        boolean inGap(int idx, Storage storage) {
            return gapVersion == storage.version && idx >= gapLo && idx < gapHi;
        }
    }

    private Slow slow() {
        if (slow == null) {
            slow = new Slow();
        }
        return slow;
    }

    public Float64Array(double length) {
        double n = Double.isNaN(length) ? 0 : Js.trunc(length);
        if (n < 0 || n > Integer.MAX_VALUE - 8) {
            throw Js.error("Invalid typed array length: " + Js.str(length));
        }
        this.storage = new Storage((int) n);
        this.offset = 0;
        this.length = (int) n;
    }

    private Float64Array(Storage storage, int offset, int length) {
        this.storage = storage;
        this.offset = offset;
        this.length = length;
    }

    public double length() {
        return length;
    }

    public int intLength() {
        return length;
    }

    /** {@code a[i]} for an int index. */
    public double get(int idx) {
        if (idx < 0 || idx >= length) {
            return Double.NaN;
        }
        if (idx >= segLo && idx < segHi) {
            return seg[idx + segShift];
        }
        return slowGet(idx);
    }

    /** {@code a[i] = v} for an int index. */
    public double set(int idx, double v) {
        if (idx >= 0 && idx < length) {
            if (idx >= segLo && idx < segHi) {
                seg[idx + segShift] = v;
            } else {
                slowSet(idx, v);
            }
        }
        return v;
    }

    /** {@code a[i] += x} for an int index. */
    public double add(int idx, double x) {
        if (idx < 0 || idx >= length) {
            return Double.NaN;
        }
        if (idx >= segLo && idx < segHi) {
            return seg[idx + segShift] += x;
        }
        double v = slowGet(idx) + x;
        slowSet(idx, v);
        return v;
    }

    /** {@code a[i]}; out of range, where JavaScript reads undefined, this reads NaN. */
    public double get(double i) {
        int idx = (int) i;
        if (idx != i || idx < 0 || idx >= length) {
            return Double.NaN;
        }
        if (idx >= segLo && idx < segHi) {
            return seg[idx + segShift];
        }
        return slowGet(idx);
    }

    /** {@code a[i] = v}, which does nothing out of range. */
    public double set(double i, double v) {
        int idx = (int) i;
        if (idx == i && idx >= 0 && idx < length) {
            if (idx >= segLo && idx < segHi) {
                seg[idx + segShift] = v;
            } else {
                slowSet(idx, v);
            }
        }
        return v;
    }

    /** {@code a[i] += x}: the new value, or NaN out of range, where JavaScript reads undefined and writes nothing. */
    public double add(double i, double x) {
        int idx = (int) i;
        if (idx != i || idx < 0 || idx >= length) {
            return Double.NaN;
        }
        if (idx >= segLo && idx < segHi) {
            return seg[idx + segShift] += x;
        }
        double v = slowGet(idx) + x;
        slowSet(idx, v);
        return v;
    }

    private double slowGet(int idx) {
        if (slow().inGap(idx, storage)) {
            return 0;
        }
        return resolve(idx) ? seg[idx + segShift] : 0;
    }

    private void slowSet(int idx, double v) {
        Slow sl = slow();
        if (!sl.inGap(idx, storage) && resolve(idx)) {
            seg[idx + segShift] = v;
            return;
        }
        if (v == 0 && Double.doubleToRawLongBits(v) == 0) {
            return;
        }
        int at = offset + idx;
        int lo = offset + sl.gapLo;
        int hi = offset + sl.gapHi;
        if (hi - lo > MAX_SEGMENT) {
            int block = at & -BLOCK;
            lo = Math.max(lo, block);
            hi = Math.min(hi, block + BLOCK);
        }
        double[] s = new double[hi - lo];
        storage.segments.put(lo, s);
        storage.version++;
        use(lo, s);
        s[at - lo] = v;
    }

    /** Uses the segment holding view index idx, or caches the gap holding it, and whether it is a segment. */
    private boolean resolve(int idx) {
        Slow sl = slow();
        if (idx >= sl.prevLo && idx < sl.prevHi) {
            use(offset - sl.prevShift, sl.prevSeg);
            return true;
        }
        int at = offset + idx;
        Map.Entry<Integer, double[]> floor = storage.segments.floorEntry(at);
        int gapStart = 0;
        if (floor != null) {
            int end = floor.getKey() + floor.getValue().length;
            if (at < end) {
                use(floor.getKey(), floor.getValue());
                return true;
            }
            gapStart = end;
        }
        Integer next = storage.segments.higherKey(at);
        int gapEnd = next == null ? storage.length : next;
        sl.gapLo = Math.max(gapStart - offset, 0);
        sl.gapHi = Math.min(gapEnd - offset, length);
        sl.gapVersion = storage.version;
        return false;
    }

    private void use(int start, double[] s) {
        Slow sl = slow();
        sl.prevSeg = seg;
        sl.prevLo = segLo;
        sl.prevHi = segHi;
        sl.prevShift = segShift;
        seg = s;
        segLo = Math.max(start - offset, 0);
        segHi = Math.min(start + s.length - offset, length);
        segShift = offset - start;
    }

    /** The first index from {@code from} whose element is not ±0, or the length if there is none. */
    public int nextNonZero(int from) {
        int idx = Math.max(from, 0);
        while (idx < length) {
            if (!(idx >= segLo && idx < segHi) && !resolve(idx)) {
                idx = slow.gapHi;
                continue;
            }
            double[] s = seg;
            int shift = segShift;
            for (int end = segHi; idx < end; idx++) {
                if (s[idx + shift] != 0) {
                    return idx;
                }
            }
        }
        return length;
    }

    public Float64Array subarray(double begin) {
        return subarray(begin, length);
    }

    public Float64Array subarray(double begin, double end) {
        int b = relative(begin);
        int e = Math.max(relative(end), b);
        return new Float64Array(storage, offset + b, e - b);
    }

    private int relative(double x) {
        double r = Double.isNaN(x) ? 0 : Js.trunc(x);
        return (int) (r < 0 ? Math.max(length + r, 0) : Math.min(r, length));
    }
}
