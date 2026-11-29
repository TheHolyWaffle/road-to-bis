package com.roadtobis.dpscalc.runtime;

import java.util.AbstractMap;
import java.util.AbstractSet;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;

/**
 * A JavaScript Map: insertion-ordered, with SameValueZero keys. Entries live in arrays in insertion order, found by a
 * linear scan while the map is small and through a hash index beyond that, as most maps the calc builds hold a few keys.
 * Iteration is live, as in JavaScript: it sees entries added while it runs, and skips ones deleted before it reaches
 * them.
 */
public final class JsMap<K, V> extends AbstractMap<K, V> {
    private static final int SCAN = 8;
    private static final Object DELETED = new Object();

    private Object[] keys = new Object[4];
    private Object[] values = new Object[4];
    /** Slots used, deleted ones included. */
    private int used;
    private int size;
    /** Open addressing over the slots: each entry is a slot + 1, 0 is empty, -1 a deleted key. Null while small. */
    private int[] index;

    private static Object key(Object k) {
        return k instanceof Double && (Double) k == 0 ? (Object) 0.0 : k;
    }

    /** Fibonacci hashing: the top bits of the product, as numbers' hash codes differ mostly in their high bits. */
    private static int start(Object k, int[] t) {
        return (int) (((k.hashCode() * 0x9E3779B9L) & 0xFFFFFFFFL) * t.length >>> 32);
    }

    private int slot(Object k) {
        if (index != null) {
            int mask = index.length - 1;
            for (int j = start(k, index); ; j = (j + 1) & mask) {
                int e = index[j];
                if (e == 0) {
                    return -1;
                }
                if (e > 0 && keys[e - 1].equals(k)) {
                    return e - 1;
                }
            }
        }
        for (int i = 0; i < used; i++) {
            Object x = keys[i];
            if (x == k || x != DELETED && x.equals(k)) {
                return i;
            }
        }
        return -1;
    }

    @Override
    public int size() {
        return size;
    }

    @Override
    public boolean containsKey(Object k) {
        return k != null && slot(key(k)) >= 0;
    }

    @Override
    @SuppressWarnings("unchecked")
    public V get(Object k) {
        if (k == null) {
            return null;
        }
        int i = slot(key(k));
        return i < 0 ? null : (V) values[i];
    }

    @Override
    @SuppressWarnings("unchecked")
    public V put(K k, V v) {
        if (k == null) {
            throw new IllegalArgumentException("Map keys can't be undefined here");
        }
        Object nk = key(k);
        int i = slot(nk);
        if (i >= 0) {
            V old = (V) values[i];
            values[i] = v;
            return old;
        }
        if (used == keys.length) {
            keys = Arrays.copyOf(keys, used * 2);
            values = Arrays.copyOf(values, used * 2);
        }
        keys[used] = nk;
        values[used] = v;
        used++;
        size++;
        if (index != null && used * 2 <= index.length) {
            insert(index, nk, used);
        } else if (used > SCAN) {
            reindex();
        }
        return null;
    }

    /** A fresh index at most half full, which also drops deleted keys' markers. */
    private void reindex() {
        int[] t = new int[Integer.highestOneBit(Math.max(used, SCAN) * 4 - 1)];
        for (int i = 0; i < used; i++) {
            if (keys[i] != DELETED) {
                insert(t, keys[i], i + 1);
            }
        }
        index = t;
    }

    private static void insert(int[] t, Object k, int entry) {
        int mask = t.length - 1;
        int j = start(k, t);
        while (t[j] > 0) {
            j = (j + 1) & mask;
        }
        t[j] = entry;
    }

    @Override
    @SuppressWarnings("unchecked")
    public V remove(Object k) {
        if (k == null) {
            return null;
        }
        Object nk = key(k);
        int i = slot(nk);
        if (i < 0) {
            return null;
        }
        V old = (V) values[i];
        if (index != null) {
            int mask = index.length - 1;
            int j = start(nk, index);
            while (index[j] != i + 1) {
                j = (j + 1) & mask;
            }
            index[j] = -1;
        }
        keys[i] = DELETED;
        values[i] = null;
        size--;
        return old;
    }

    @Override
    public void clear() {
        // Live iterators see an empty map from here on, as the slots they would read are gone.
        Arrays.fill(keys, 0, used, DELETED);
        Arrays.fill(values, 0, used, null);
        size = 0;
        index = null;
    }

    @Override
    public Set<Map.Entry<K, V>> entrySet() {
        return new AbstractSet<Map.Entry<K, V>>() {
            @Override
            public int size() {
                return size;
            }

            @Override
            public Iterator<Map.Entry<K, V>> iterator() {
                return new Iterator<Map.Entry<K, V>>() {
                    private int next = skip(0);
                    private int last = -1;

                    private int skip(int i) {
                        while (i < used && keys[i] == DELETED) {
                            i++;
                        }
                        return i;
                    }

                    @Override
                    public boolean hasNext() {
                        next = skip(next);
                        return next < used;
                    }

                    @Override
                    public Map.Entry<K, V> next() {
                        if (!hasNext()) {
                            throw new NoSuchElementException();
                        }
                        last = next++;
                        return new Slot(last);
                    }

                    @Override
                    @SuppressWarnings("unchecked")
                    public void remove() {
                        if (last < 0 || keys[last] == DELETED) {
                            throw new IllegalStateException();
                        }
                        JsMap.this.remove(keys[last]);
                    }
                };
            }
        };
    }

    private final class Slot implements Map.Entry<K, V> {
        private final int i;
        private final Object k;

        Slot(int i) {
            this.i = i;
            this.k = keys[i];
        }

        @Override
        @SuppressWarnings("unchecked")
        public K getKey() {
            return (K) k;
        }

        @Override
        @SuppressWarnings("unchecked")
        public V getValue() {
            return keys[i] == k ? (V) values[i] : null;
        }

        @Override
        @SuppressWarnings("unchecked")
        public V setValue(V v) {
            if (keys[i] != k) {
                throw new IllegalStateException("The entry was deleted");
            }
            V old = (V) values[i];
            values[i] = v;
            return old;
        }

        @Override
        public boolean equals(Object o) {
            if (!(o instanceof Map.Entry)) {
                return false;
            }
            Map.Entry<?, ?> e = (Map.Entry<?, ?>) o;
            return k.equals(e.getKey()) && java.util.Objects.equals(getValue(), e.getValue());
        }

        @Override
        public int hashCode() {
            return k.hashCode() ^ java.util.Objects.hashCode(getValue());
        }
    }
}
