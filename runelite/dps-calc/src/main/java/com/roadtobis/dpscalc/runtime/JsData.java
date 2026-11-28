package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * A generated data class that remembers the order its keys were first set in, as JavaScript orders an object's own
 * properties. Fields filled some other way, such as by a plain field write, follow in declaration order.
 */
public abstract class JsData implements JsObject {
    private transient LinkedHashSet<String> own;

    /** Required fields that a JSON file left out, which are not keys until something sets them. */
    private transient LinkedHashSet<String> absent;

    protected final void own(String k) {
        if (own == null) {
            own = new LinkedHashSet<>();
        }
        own.add(k);
        if (absent != null) {
            absent.remove(k);
        }
    }

    final boolean isAbsent(String k) {
        return absent != null && absent.contains(k);
    }

    final void absent(String k) {
        if (absent == null) {
            absent = new LinkedHashSet<>();
        }
        absent.add(k);
    }

    protected final void copyOwn(JsData from) {
        own = from.own == null ? null : new LinkedHashSet<>(from.own);
        absent = from.absent == null ? null : new LinkedHashSet<>(from.absent);
    }

    /** The fields in declaration order. */
    protected abstract String[] fields();

    /** Whether a field may be missing, so that it is only a key while it has a value. */
    protected abstract boolean optional(String k);

    /** The keys of an index signature's map, if the type has one. */
    protected Map<String, ?> rest() {
        return null;
    }

    @Override
    public List<String> keys() {
        LinkedHashSet<String> r = new LinkedHashSet<>();
        if (own != null) {
            r.addAll(own);
        }
        for (String k : fields()) {
            if (!r.contains(k) && (!optional(k) || get(k) != null) && (absent == null || !absent.contains(k))) {
                r.add(k);
            }
        }
        Map<String, ?> rest = rest();
        if (rest != null) {
            r.addAll(rest.keySet());
        }
        return Js.orderKeys(new ArrayList<>(r));
    }
}
