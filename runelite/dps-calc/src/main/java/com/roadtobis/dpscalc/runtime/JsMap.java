package com.roadtobis.dpscalc.runtime;

import java.util.LinkedHashMap;

/** A JavaScript Map: insertion-ordered, with SameValueZero keys. */
public final class JsMap<K, V> extends LinkedHashMap<K, V> {
    @SuppressWarnings("unchecked")
    private static <K> K key(Object k) {
        if (k instanceof Double && (Double) k == 0) {
            return (K) Double.valueOf(0.0);
        }
        return (K) k;
    }

    @Override
    public V get(Object k) {
        return super.get(key(k));
    }

    @Override
    public boolean containsKey(Object k) {
        return super.containsKey(key(k));
    }

    @Override
    public V put(K k, V v) {
        return super.put(key(k), v);
    }

    @Override
    public V remove(Object k) {
        return super.remove(key(k));
    }
}
