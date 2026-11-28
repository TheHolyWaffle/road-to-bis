package com.roadtobis.dpscalc.runtime;

/** A generated data class, whose fields can be read and written by their JavaScript names. */
public interface JsObject {
    String[] NONE = {};

    Object get(String k);

    JsObject set(String k, Object v);

    /** {@code {...target, ...src}} for the keys of target's type: {@code always} copied, {@code present} where not null. */
    static <T extends JsObject> T spread(T target, JsObject src, String[] always, String[] present) {
        if (src == null) {
            return target;
        }
        for (String k : always) {
            target.set(k, src.get(k));
        }
        for (String k : present) {
            Object v = src.get(k);
            if (v != null) {
                target.set(k, v);
            }
        }
        return target;
    }
}
