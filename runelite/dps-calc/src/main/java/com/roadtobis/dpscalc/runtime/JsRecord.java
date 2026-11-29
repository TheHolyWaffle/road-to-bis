package com.roadtobis.dpscalc.runtime;

import java.util.AbstractMap;
import java.util.AbstractSet;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A plain object used as a dictionary ({@code Record<K, V>}, an index signature). It iterates in JavaScript's key order,
 * integer-like keys ascending and then the rest in insertion order, and keeps that order until its keys change.
 */
public final class JsRecord<K, V> extends AbstractMap<K, V> {
    private final LinkedHashMap<K, V> map = new LinkedHashMap<>();
    private List<Map.Entry<K, V>> ordered;
    private List<String> keys;
    private List<Tuple2<String, V>> entries;

    @Override
    public int size() {
        return map.size();
    }

    @Override
    public boolean containsKey(Object k) {
        return map.containsKey(k);
    }

    @Override
    public V get(Object k) {
        return map.get(k);
    }

    @Override
    public V put(K k, V v) {
        int size = map.size();
        V old = map.put(k, v);
        entries = null;
        if (map.size() != size) {
            changed();
        }
        return old;
    }

    @Override
    public V remove(Object k) {
        int size = map.size();
        V old = map.remove(k);
        if (map.size() != size) {
            changed();
        }
        return old;
    }

    @Override
    public void clear() {
        map.clear();
        changed();
    }

    private void changed() {
        ordered = null;
        keys = null;
        entries = null;
    }

    /** The entries in JavaScript order; don't modify the list. */
    List<Map.Entry<K, V>> ordered() {
        if (ordered == null) {
            List<Map.Entry<K, V>> entries = new ArrayList<>(map.entrySet());
            List<String> names = new ArrayList<>(entries.size());
            for (Map.Entry<K, V> e : entries) {
                names.add(Js.str(e.getKey()));
            }
            int[] order = Js.keyOrder(names);
            List<Map.Entry<K, V>> sortedEntries = new ArrayList<>(entries.size());
            List<String> sortedKeys = new ArrayList<>(entries.size());
            for (int i : order) {
                sortedEntries.add(entries.get(i));
                sortedKeys.add(names.get(i));
            }
            ordered = sortedEntries;
            keys = sortedKeys;
        }
        return ordered;
    }

    /** The keys as strings in JavaScript order; don't modify the list. */
    List<String> keys() {
        ordered();
        return keys;
    }

    /** {@code Object.entries} as of now, shared until the record next changes; don't modify the list or its tuples. */
    List<Tuple2<String, V>> entries() {
        if (entries == null) {
            List<Map.Entry<K, V>> es = ordered();
            List<Tuple2<String, V>> r = new ArrayList<>(es.size());
            for (int i = 0; i < es.size(); i++) {
                r.add(new Tuple2<>(keys.get(i), es.get(i).getValue()));
            }
            entries = Collections.unmodifiableList(r);
        }
        return entries;
    }

    @Override
    public Set<Map.Entry<K, V>> entrySet() {
        return new AbstractSet<Map.Entry<K, V>>() {
            @Override
            public int size() {
                return map.size();
            }

            @Override
            public Iterator<Map.Entry<K, V>> iterator() {
                return Collections.unmodifiableList(ordered()).iterator();
            }
        };
    }
}
