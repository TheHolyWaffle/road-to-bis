package com.roadtobis.dpscalc.runtime;

import java.util.AbstractMap;
import java.util.AbstractSet;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;

/**
 * A JavaScript {@code Map<number, number>}: insertion-ordered, with SameValueZero keys, storing keys and values
 * unboxed. Like a JavaScript Map's, its iterators see entries added while they run.
 */
public final class JsNumberMap extends AbstractMap<Double, Double> {
    private double[] keys = new double[8];
    private double[] vals = new double[8];
    private boolean[] removed;
    /** Entry index + 1 by hash slot, 0 for an empty slot. */
    private int[] table = new int[16];
    /** Entries appended, including removed ones. */
    private int count;
    private int size;

    private static long bits(double k) {
        return Double.doubleToLongBits(k == 0 ? 0.0 : k);
    }

    private static int hash(long b) {
        long h = (b ^ (b >>> 33)) * 0xFF51AFD7ED558CCDL;
        h = (h ^ (h >>> 33)) * 0xC4CEB9FE1A85EC53L;
        return (int) (h ^ (h >>> 33));
    }

    /** The entry index for key bits b, or -1. */
    private int find(long b) {
        int mask = table.length - 1;
        for (int s = hash(b) & mask; ; s = (s + 1) & mask) {
            int e = table[s];
            if (e == 0) {
                return -1;
            }
            if (bits(keys[e - 1]) == b) {
                return e - 1;
            }
        }
    }

    private void index(int e) {
        int mask = table.length - 1;
        int s = hash(bits(keys[e])) & mask;
        while (table[s] != 0) {
            s = (s + 1) & mask;
        }
        table[s] = e + 1;
    }

    private void rehash() {
        table = new int[Math.max(16, Integer.highestOneBit(Math.max(size, 1) * 4))];
        for (int e = 0; e < count; e++) {
            if (removed == null || !removed[e]) {
                index(e);
            }
        }
    }

    public boolean has(double k) {
        return find(bits(k)) >= 0;
    }

    /** {@code m.get(k)}, null where JavaScript reads undefined. */
    public Double get(double k) {
        int e = find(bits(k));
        return e < 0 ? null : vals[e];
    }

    /** {@code m.get(k) ?? d}. */
    public double getOr(double k, double d) {
        int e = find(bits(k));
        return e < 0 ? d : vals[e];
    }

    /** {@code m.get(k) || d}. */
    public double getOrFalsy(double k, double d) {
        int e = find(bits(k));
        return e < 0 || !Js.truthy(vals[e]) ? d : vals[e];
    }

    public JsNumberMap set(double k, double v) {
        long b = bits(k);
        int e = find(b);
        if (e >= 0) {
            vals[e] = v;
            return this;
        }
        if (count == keys.length) {
            keys = Arrays.copyOf(keys, count * 2);
            vals = Arrays.copyOf(vals, count * 2);
            if (removed != null) {
                removed = Arrays.copyOf(removed, count * 2);
            }
        }
        keys[count] = k == 0 ? 0.0 : k;
        vals[count] = v;
        count++;
        size++;
        if (size * 2 > table.length) {
            rehash();
        } else {
            index(count - 1);
        }
        return this;
    }

    public boolean delete(double k) {
        int e = find(bits(k));
        if (e < 0) {
            return false;
        }
        if (removed == null) {
            removed = new boolean[keys.length];
        }
        removed[e] = true;
        size--;
        rehash();
        return true;
    }

    @Override
    public int size() {
        return size;
    }

    @Override
    public Double get(Object k) {
        return k instanceof Double ? get((double) (Double) k) : null;
    }

    @Override
    public boolean containsKey(Object k) {
        return k instanceof Double && has((Double) k);
    }

    @Override
    public Double put(Double k, Double v) {
        Double prev = get((double) k);
        set(k, v);
        return prev;
    }

    @Override
    public Double remove(Object k) {
        Double prev = get(k);
        if (prev != null) {
            delete((Double) k);
        }
        return prev;
    }

    @Override
    public void clear() {
        keys = new double[8];
        vals = new double[8];
        removed = null;
        table = new int[16];
        count = 0;
        size = 0;
    }

    @Override
    public Set<Map.Entry<Double, Double>> entrySet() {
        return new AbstractSet<Map.Entry<Double, Double>>() {
            @Override
            public int size() {
                return size;
            }

            @Override
            public Iterator<Map.Entry<Double, Double>> iterator() {
                return new Iterator<Map.Entry<Double, Double>>() {
                    private int next = skip(0);
                    private int last = -1;

                    private int skip(int e) {
                        while (e < count && removed != null && removed[e]) {
                            e++;
                        }
                        return e;
                    }

                    @Override
                    public boolean hasNext() {
                        next = skip(next);
                        return next < count;
                    }

                    @Override
                    public Map.Entry<Double, Double> next() {
                        if (!hasNext()) {
                            throw new NoSuchElementException();
                        }
                        last = next++;
                        return new SimpleImmutableEntry<>(keys[last], vals[last]);
                    }

                    @Override
                    public void remove() {
                        if (last < 0) {
                            throw new IllegalStateException();
                        }
                        delete(keys[last]);
                        last = -1;
                    }
                };
            }
        };
    }
}
