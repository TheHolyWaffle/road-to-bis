package com.roadtobis.dpscalc.runtime;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * A generated data class that remembers the order its keys were first set in, as JavaScript orders an object's own
 * properties. Fields filled some other way, such as by a plain field write, follow in declaration order.
 *
 * <p>Objects share that state as immutable layouts, as JavaScript engines share hidden classes: objects whose keys
 * were set in the same order point to the same layout, which also caches their {@code Object.keys}.
 */
public abstract class JsData implements JsObject {
    private static final ClassValue<Layout> ROOTS = new ClassValue<Layout>() {
        @Override
        protected Layout computeValue(Class<?> type) {
            return new Layout(JsObject.NONE, JsObject.NONE);
        }
    };

    /** Null until a key is set or found absent, which is the same as the class's empty layout. */
    private transient Layout layout;

    private Layout layout() {
        Layout l = layout;
        return l != null ? l : ROOTS.get(getClass());
    }

    protected final void own(String k) {
        layout = layout().own(k);
    }

    final boolean isAbsent(String k) {
        return layout != null && indexOf(layout.absent, k) >= 0;
    }

    /** Required fields that a JSON file left out, which are not keys until something sets them. */
    final void absent(String k) {
        layout = layout().absent(k);
    }

    protected final void copyOwn(JsData from) {
        layout = from.layout;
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
        return new ArrayList<>(Arrays.asList(keyArray()));
    }

    /** {@code Object.keys(this)} for a caller that only reads it. */
    public final List<String> keysView() {
        return Collections.unmodifiableList(Arrays.asList(keyArray()));
    }

    private String[] keyArray() {
        Map<String, ?> rest = rest();
        if (rest != null && !rest.isEmpty()) {
            return computeKeys(layout(), rest);
        }
        Layout l = layout();
        Keys c = l.keys;
        if (c == null) {
            c = new Keys(this, l);
        }
        String[] optional = c.optional;
        if (optional.length > 63) {
            return computeKeys(l, null);
        }
        long present = 0;
        for (int i = 0; i < optional.length; i++) {
            if (get(optional[i]) != null) {
                present |= 1L << i;
            }
        }
        if (c.present != present || c.result == null) {
            c = new Keys(c, present, computeKeys(l, null));
            l.keys = c;
        }
        return c.result;
    }

    private String[] computeKeys(Layout l, Map<String, ?> rest) {
        LinkedHashSet<String> r = new LinkedHashSet<>(Arrays.asList(l.own));
        for (String k : fields()) {
            if (!r.contains(k) && (!optional(k) || get(k) != null) && indexOf(l.absent, k) < 0) {
                r.add(k);
            }
        }
        if (rest != null) {
            r.addAll(rest.keySet());
        }
        return Js.orderKeys(new ArrayList<>(r)).toArray(JsObject.NONE);
    }

    static int indexOf(String[] keys, String k) {
        for (int i = 0; i < keys.length; i++) {
            if (keys[i] == k) {
                return i;
            }
        }
        for (int i = 0; i < keys.length; i++) {
            if (keys[i].equals(k)) {
                return i;
            }
        }
        return -1;
    }

    private static String[] with(String[] keys, String k) {
        String[] r = Arrays.copyOf(keys, keys.length + 1);
        r[keys.length] = k;
        return r;
    }

    private static String[] without(String[] keys, int i) {
        String[] r = new String[keys.length - 1];
        System.arraycopy(keys, 0, r, 0, i);
        System.arraycopy(keys, i + 1, r, i, r.length - i);
        return r;
    }

    /** The keys set in order and the fields found absent, immutable and shared between objects. */
    private static final class Layout {
        final String[] own;
        final String[] absent;
        private volatile Transitions owned = Transitions.EMPTY;
        private volatile Transitions absented = Transitions.EMPTY;
        volatile Keys keys;

        Layout(String[] own, String[] absent) {
            this.own = own;
            this.absent = absent;
        }

        Layout own(String k) {
            Layout next = owned.get(k);
            if (next != null) {
                return next;
            }
            synchronized (this) {
                next = owned.get(k);
                if (next == null) {
                    int a = indexOf(absent, k);
                    boolean has = indexOf(own, k) >= 0;
                    next = has && a < 0 ? this : new Layout(has ? own : with(own, k), a < 0 ? absent : without(absent, a));
                    owned = owned.with(k, next);
                }
                return next;
            }
        }

        Layout absent(String k) {
            Layout next = absented.get(k);
            if (next != null) {
                return next;
            }
            synchronized (this) {
                next = absented.get(k);
                if (next == null) {
                    next = indexOf(absent, k) >= 0 ? this : new Layout(own, with(absent, k));
                    absented = absented.with(k, next);
                }
                return next;
            }
        }
    }

    private static final class Transitions {
        static final Transitions EMPTY = new Transitions(JsObject.NONE, new Layout[0]);

        final String[] keys;
        final Layout[] next;

        Transitions(String[] keys, Layout[] next) {
            this.keys = keys;
            this.next = next;
        }

        Layout get(String k) {
            int i = indexOf(keys, k);
            return i < 0 ? null : next[i];
        }

        Transitions with(String k, Layout l) {
            Layout[] n = Arrays.copyOf(next, next.length + 1);
            n[next.length] = l;
            return new Transitions(JsData.with(keys, k), n);
        }
    }

    /** A layout's keys for one set of present optional fields that it doesn't own. */
    private static final class Keys {
        final String[] optional;
        final long present;
        final String[] result;

        Keys(JsData o, Layout l) {
            List<String> r = new ArrayList<>();
            for (String k : o.fields()) {
                if (o.optional(k) && indexOf(l.own, k) < 0 && indexOf(l.absent, k) < 0) {
                    r.add(k);
                }
            }
            optional = r.toArray(JsObject.NONE);
            present = 0;
            result = null;
        }

        Keys(Keys from, long present, String[] result) {
            optional = from.optional;
            this.present = present;
            this.result = result;
        }
    }
}
