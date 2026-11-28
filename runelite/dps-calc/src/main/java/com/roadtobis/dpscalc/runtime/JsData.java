package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * A generated data class that remembers the order its keys were first set in, as JavaScript orders an object's own
 * properties. Fields filled some other way, such as by Gson or a plain field write, follow in declaration order.
 */
public abstract class JsData implements JsObject {
    private transient LinkedHashSet<String> own;

    protected final void own(String k) {
        if (own == null) {
            own = new LinkedHashSet<>();
        }
        own.add(k);
    }

    protected final void copyOwn(JsData from) {
        own = from.own == null ? null : new LinkedHashSet<>(from.own);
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
            if (!r.contains(k) && (!optional(k) || get(k) != null)) {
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
