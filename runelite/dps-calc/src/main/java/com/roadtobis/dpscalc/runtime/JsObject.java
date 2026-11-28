package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** A generated data class, whose fields can be read and written by their JavaScript names. */
public interface JsObject {
    String[] NONE = {};

    Object get(String k);

    JsObject set(String k, Object v);

    /** {@code Object.keys(this)}. */
    List<String> keys();

    /**
     * {@code {...target, ...src}} for the keys of target's type, in src's key order: {@code always} copied,
     * {@code present} where not null.
     */
    static <T extends JsObject> T spread(T target, JsObject src, String[] always, String[] present) {
        if (src == null) {
            return target;
        }
        Set<String> a = new HashSet<>(Arrays.asList(always));
        Set<String> p = new HashSet<>(Arrays.asList(present));
        List<String> order = new ArrayList<>(src.keys());
        for (String k : always) {
            if (order.contains(k)) {
                continue;
            }
            if (src instanceof JsData && target instanceof JsData && ((JsData) src).isAbsent(k)) {
                ((JsData) target).absent(k);
            } else {
                order.add(k);
            }
        }
        for (String k : order) {
            if (a.contains(k)) {
                target.set(k, src.get(k));
            } else if (p.contains(k)) {
                Object v = src.get(k);
                if (v != null) {
                    target.set(k, v);
                }
            }
        }
        return target;
    }
}
