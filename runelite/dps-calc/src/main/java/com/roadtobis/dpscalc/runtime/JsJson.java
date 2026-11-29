package com.roadtobis.dpscalc.runtime;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The value of an imported JSON file, read from the classpath into the generated classes the first time it is asked
 * for and shared from then on, as a module's value is. Objects keep their keys in the file's order; a key the class
 * has no field for is left out.
 */
public final class JsJson {
    private JsJson() {
    }

    /** The Java type to read a file as, captured by an anonymous subclass: {@code new As<List<Spell>>() {}}. */
    public abstract static class As<T> {
        final Type type;

        protected As() {
            type = ((ParameterizedType) getClass().getGenericSuperclass()).getActualTypeArguments()[0];
        }
    }

    private static final Map<String, Object> CACHE = new ConcurrentHashMap<>();

    private static final Map<Type, Reader> READERS = new ConcurrentHashMap<>();

    @SuppressWarnings("unchecked")
    public static <T> T load(String resource, As<T> as) {
        String key = resource + "\n" + as.type.getTypeName();
        Object v = CACHE.get(key);
        if (v == null) {
            synchronized (CACHE) {
                v = CACHE.get(key);
                if (v == null) {
                    v = read(resource, as.type);
                    CACHE.put(key, v);
                }
            }
        }
        return (T) v;
    }

    /** JSON text read into {@code as}'s classes, as an imported file is. */
    @SuppressWarnings("unchecked")
    public static <T> T parse(String text, As<T> as) {
        return (T) parse(text.getBytes(StandardCharsets.UTF_8), as.type, "JSON text");
    }

    private static Object read(String resource, Type type) {
        try (InputStream in = JsJson.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                throw new IllegalStateException("Missing resource " + resource);
            }
            return parse(in.readAllBytes(), type, resource);
        } catch (IOException e) {
            throw new IllegalStateException("Could not read " + resource, e);
        }
    }

    private static Object parse(byte[] text, Type type, String where) {
        Parser p = new Parser(text, where);
        Object v = readerOf(type).read(p);
        p.ws();
        if (p.i != text.length) {
            throw p.error("text after the value");
        }
        return v;
    }

    /** How to read a value of one Java type, worked out once per type. */
    private abstract static class Reader {
        final Type type;

        Reader(Type type) {
            this.type = type;
        }

        /** Reads a value at the parser's position, which is past any whitespace. */
        abstract Object value(Parser p, char c);

        final Object read(Parser p) {
            char c = p.peek();
            if (c == 'n' && p.literal("null")) {
                return null;
            }
            return value(p, c);
        }

        final IllegalStateException mismatch(Parser p) {
            return p.error(p.at() + " isn't a " + type.getTypeName());
        }
    }

    /** A reader for a type that may refer to itself, resolved when first used. */
    private static final class Lazy {
        private final Type type;
        private Reader reader;

        Lazy(Type type) {
            this.type = type;
        }

        Reader get() {
            Reader r = reader;
            if (r == null) {
                r = readerOf(type);
                reader = r;
            }
            return r;
        }
    }

    private static Reader readerOf(Type type) {
        Reader r = READERS.get(type);
        if (r == null) {
            r = newReader(type);
            Reader had = READERS.putIfAbsent(type, r);
            if (had != null) {
                r = had;
            }
        }
        return r;
    }

    private static Reader newReader(Type type) {
        Class<?> raw = rawClass(type);
        if (raw == Object.class) {
            return new Reader(type) {
                @Override
                Object value(Parser p, char c) {
                    return p.untyped(false);
                }
            };
        }
        if (raw == Double.class || raw == double.class) {
            return new Reader(type) {
                @Override
                Object value(Parser p, char c) {
                    if (c != '-' && (c < '0' || c > '9')) {
                        throw mismatch(p);
                    }
                    return p.number();
                }
            };
        }
        if (raw == String.class) {
            return new Reader(type) {
                @Override
                Object value(Parser p, char c) {
                    if (c != '"') {
                        throw mismatch(p);
                    }
                    return p.string();
                }
            };
        }
        if (raw == Boolean.class || raw == boolean.class) {
            return new Reader(type) {
                @Override
                Object value(Parser p, char c) {
                    if (p.literal("true")) {
                        return true;
                    }
                    if (p.literal("false")) {
                        return false;
                    }
                    throw mismatch(p);
                }
            };
        }
        if (List.class.isAssignableFrom(raw)) {
            return new ListReader(type);
        }
        if (Map.class.isAssignableFrom(raw)) {
            return new MapReader(type);
        }
        if (JsData.class.isAssignableFrom(raw)) {
            return new DataReader(type, raw.asSubclass(JsData.class));
        }
        if (raw == Tuple2.class || raw == Tuple3.class || raw == Tuple4.class) {
            return new TupleReader(type, raw);
        }
        throw new IllegalStateException("Can't read JSON as " + type.getTypeName());
    }

    private static final class ListReader extends Reader {
        final Lazy elem;
        final boolean numbers;

        ListReader(Type type) {
            super(type);
            elem = new Lazy(typeArg(type, 0));
            numbers = typeArg(type, 0) == Double.class;
        }

        @Override
        Object value(Parser p, char c) {
            if (c != '[') {
                throw mismatch(p);
            }
            Reader r = elem.get();
            @SuppressWarnings("unchecked")
            List<Object> out = numbers ? (List<Object>) (List<?>) new JsNumList() : new ArrayList<>();
            p.i++;
            if (p.peek() == ']') {
                p.i++;
                return out;
            }
            for (;;) {
                p.push(out.size());
                out.add(r.read(p));
                p.pop();
                if (p.next(']')) {
                    return out;
                }
            }
        }
    }

    private static final class MapReader extends Reader {
        final boolean numberKeys;
        final Lazy value;

        MapReader(Type type) {
            super(type);
            numberKeys = typeArg(type, 0) == Double.class;
            value = new Lazy(typeArg(type, 1));
        }

        @Override
        Object value(Parser p, char c) {
            if (c != '{') {
                throw mismatch(p);
            }
            Reader r = value.get();
            Map<Object, Object> out = new JsRecord<>();
            p.i++;
            if (p.peek() == '}') {
                p.i++;
                return out;
            }
            for (;;) {
                String name = p.key();
                p.push(name);
                out.put(numberKeys ? (Object) Js.key(Double.parseDouble(name)) : name, r.read(p));
                p.pop();
                if (p.next('}')) {
                    return out;
                }
            }
        }
    }

    /** A data class's field and the key it holds, as the same string the generated code uses. */
    private static final class Slot {
        final String key;
        final int index;
        final boolean primitive;
        final Lazy reader;

        Slot(String key, int index, Field f) {
            this.key = key;
            this.index = index;
            primitive = f.getType().isPrimitive();
            reader = new Lazy(f.getGenericType());
        }
    }

    private static final class DataReader extends Reader {
        final Constructor<? extends JsData> constructor;
        final Map<String, Slot> slots = new HashMap<>();
        /** The required fields in declaration order, which a file that leaves them out marks absent. */
        final String[] required;
        final int[] requiredSlot;
        final Lazy rest;
        /** The slots by their keys' hash codes, with open addressing. */
        final Slot[] table;

        DataReader(Type type, Class<? extends JsData> cls) {
            super(type);
            try {
                constructor = cls.getDeclaredConstructor();
            } catch (NoSuchMethodException e) {
                throw new IllegalStateException(e);
            }
            Type restType = null;
            for (Field f : cls.getFields()) {
                if (Modifier.isStatic(f.getModifiers())) {
                    continue;
                }
                String n = f.getName();
                if (n.equals("$rest")) {
                    restType = typeArg(f.getGenericType(), 1);
                    continue;
                }
                String k = n.endsWith("_") ? n.substring(0, n.length() - 1).intern() : n;
                slots.put(k, new Slot(k, slots.size(), f));
            }
            rest = restType == null ? null : new Lazy(restType);
            table = new Slot[Integer.highestOneBit(Math.max(1, slots.size())) * 4];
            for (Slot slot : slots.values()) {
                int i = slot.key.hashCode() & (table.length - 1);
                while (table[i] != null) {
                    i = (i + 1) & (table.length - 1);
                }
                table[i] = slot;
            }
            JsData o = instance();
            List<String> req = new ArrayList<>();
            List<Integer> reqSlot = new ArrayList<>();
            for (String k : o.fields()) {
                if (!o.optional(k)) {
                    Slot s = slots.get(k);
                    req.add(k);
                    reqSlot.add(s == null ? -1 : s.index);
                }
            }
            required = req.toArray(JsObject.NONE);
            requiredSlot = new int[req.size()];
            for (int i = 0; i < requiredSlot.length; i++) {
                requiredSlot[i] = reqSlot.get(i);
            }
        }

        JsData instance() {
            try {
                return constructor.newInstance();
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
            }
        }

        @Override
        Object value(Parser p, char c) {
            if (c != '{') {
                throw mismatch(p);
            }
            JsData o = instance();
            long[] seen = new long[(slots.size() + 63) >> 6];
            p.i++;
            if (p.peek() == '}') {
                p.i++;
            } else {
                for (;;) {
                    member(p, o, seen);
                    if (p.next('}')) {
                        break;
                    }
                }
            }
            for (int i = 0; i < required.length; i++) {
                int s = requiredSlot[i];
                if (s < 0 || (seen[s >> 6] & 1L << s) == 0) {
                    o.absent(required[i]);
                }
            }
            return o;
        }

        private void member(Parser p, JsData o, long[] seen) {
            Slot slot = p.key(table);
            if (slot == null) {
                String name = p.lastKey;
                p.push(name);
                if (rest == null) {
                    p.untyped(true);
                } else {
                    o.set(name, rest.get().read(p));
                }
            } else {
                p.push(slot.key);
                seen[slot.index >> 6] |= 1L << slot.index;
                Object v = slot.reader.get().read(p);
                if (v != null || !slot.primitive) {
                    o.set(slot.key, v);
                }
            }
            p.pop();
        }
    }

    private static final class TupleReader extends Reader {
        final Class<?> raw;
        final Lazy[] elems;

        TupleReader(Type type, Class<?> raw) {
            super(type);
            this.raw = raw;
            int n = raw == Tuple2.class ? 2 : raw == Tuple3.class ? 3 : 4;
            elems = new Lazy[n];
            for (int i = 0; i < n; i++) {
                elems[i] = new Lazy(typeArg(type, i));
            }
        }

        @Override
        Object value(Parser p, char c) {
            if (c != '[') {
                throw mismatch(p);
            }
            int n = elems.length;
            List<Object> xs = new ArrayList<>();
            p.i++;
            if (p.peek() == ']') {
                p.i++;
            } else {
                for (;;) {
                    if (xs.size() == n) {
                        throw p.error(p.at() + " has more than " + n + " elements");
                    }
                    p.push(xs.size());
                    xs.add(elems[xs.size()].get().read(p));
                    p.pop();
                    if (p.next(']')) {
                        break;
                    }
                }
            }
            Class<?>[] params = new Class<?>[xs.size()];
            Arrays.fill(params, Object.class);
            try {
                return raw.getConstructor(params).newInstance(xs.toArray());
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(p.at() + ": a tuple of " + xs.size() + " elements", e);
            }
        }
    }

    private static final double[] POWERS_OF_TEN = {1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15};

    /** Reads UTF-8 JSON, whose syntax is ASCII, from its bytes, decoding only the strings. */
    private static final class Parser {
        final byte[] s;
        final int n;
        final String where;
        int i;
        /** Where the value being read is, as keys and array indices, for error messages. */
        private Object[] path = new Object[16];
        private int depth;

        Parser(byte[] s, String where) {
            this.s = s;
            n = s.length;
            this.where = where;
        }

        IllegalStateException error(String message) {
            return new IllegalStateException(where + " at byte " + i + ": " + message);
        }

        void push(Object k) {
            if (depth == path.length) {
                path = Arrays.copyOf(path, depth * 2);
            }
            path[depth++] = k;
        }

        void pop() {
            depth--;
        }

        String at() {
            StringBuilder sb = new StringBuilder("$");
            for (int d = 0; d < depth; d++) {
                Object k = path[d];
                if (k instanceof Integer) {
                    sb.append('[').append(k).append(']');
                } else {
                    sb.append('.').append(k);
                }
            }
            return sb.toString();
        }

        void ws() {
            while (i < n) {
                byte c = s[i];
                if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
                    break;
                }
                i++;
            }
        }

        char peek() {
            ws();
            if (i >= n) {
                throw error("unexpected end");
            }
            return (char) (s[i] & 0xff);
        }

        void expect(char c) {
            if (peek() != c) {
                throw error("expected '" + c + "'");
            }
            i++;
        }

        /** After an element or member: true at the closing bracket, which it consumes, and false after a comma. */
        boolean next(char close) {
            char c = peek();
            if (c == ',') {
                i++;
                return false;
            }
            expect(close);
            return true;
        }

        /** The last key that {@link #key(Slot[])} found no slot for. */
        String lastKey;

        /** An object's key and the colon after it, as its slot, or null with the key in {@link #lastKey}. */
        Slot key(Slot[] table) {
            if (peek() != '"') {
                throw error("expected a key");
            }
            int start = ++i;
            int h = 0;
            for (; i < n; i++) {
                byte c = s[i];
                if (c == '"') {
                    break;
                }
                if (c == '\\' || c < 0) {
                    i = start - 1;
                    return slotOf(table, key());
                }
                h = 31 * h + c;
            }
            if (i >= n) {
                i = start - 1;
                return slotOf(table, key());
            }
            int end = i++;
            int len = end - start;
            int mask = table.length - 1;
            for (int j = h & mask; table[j] != null; j = (j + 1) & mask) {
                String k = table[j].key;
                if (k.length() == len && matches(start, k)) {
                    expect(':');
                    return table[j];
                }
            }
            lastKey = ascii(start, end);
            expect(':');
            return null;
        }

        private Slot slotOf(Slot[] table, String name) {
            for (Slot slot : table) {
                if (slot != null && slot.key.equals(name)) {
                    return slot;
                }
            }
            lastKey = name;
            return null;
        }

        /** An object's key and the colon after it. */
        String key() {
            if (peek() != '"') {
                throw error("expected a key");
            }
            String name = string(false);
            expect(':');
            return name;
        }

        boolean literal(String word) {
            int len = word.length();
            if (i + len > n || !matches(i, word)) {
                return false;
            }
            i += len;
            return true;
        }

        /** Whether the bytes from start are the ASCII string k. */
        private boolean matches(int start, String k) {
            for (int j = 0; j < k.length(); j++) {
                if (s[start + j] != k.charAt(j)) {
                    return false;
                }
            }
            return true;
        }

        private String ascii(int start, int end) {
            return new String(s, start, end - start, StandardCharsets.ISO_8859_1);
        }

        private String text(int start, int end) {
            for (int j = start; j < end; j++) {
                if (s[j] < 0) {
                    return new String(s, start, end - start, StandardCharsets.UTF_8);
                }
            }
            return ascii(start, end);
        }

        /** A value whose Java type is Object: a number, string, boolean or array as JavaScript has them. */
        Object untyped(boolean skip) {
            char c = peek();
            if (literal("null")) {
                return null;
            }
            if (literal("true")) {
                return true;
            }
            if (literal("false")) {
                return false;
            }
            if (c == '"') {
                return string();
            }
            if (c == '[') {
                List<Object> out = new ArrayList<>();
                i++;
                if (peek() == ']') {
                    i++;
                    return out;
                }
                for (;;) {
                    push(out.size());
                    out.add(untyped(skip));
                    pop();
                    if (next(']')) {
                        return out;
                    }
                }
            }
            if (c == '{') {
                if (!skip) {
                    throw error(at() + " is an object where the type doesn't say which class it is");
                }
                i++;
                if (peek() == '}') {
                    i++;
                    return null;
                }
                for (;;) {
                    push(key());
                    untyped(true);
                    pop();
                    if (next('}')) {
                        return null;
                    }
                }
            }
            return number();
        }

        /**
         * JSON's number grammar is a subset of Java's, and both round the decimal to the nearest double. A number of at
         * most 15 digits and no exponent is its digits, exact as a double, divided by an exact power of ten, which
         * IEEE division rounds the same way.
         */
        double number() {
            int start = i;
            boolean negative = i < n && s[i] == '-';
            if (negative) {
                i++;
            }
            long digits = 0;
            int count = 0;
            int decimals = -1;
            boolean simple = true;
            for (; i < n; i++) {
                byte c = s[i];
                if (c >= '0' && c <= '9') {
                    digits = digits * 10 + (c - '0');
                    count++;
                    if (decimals >= 0) {
                        decimals++;
                    }
                } else if (c == '.' && decimals < 0) {
                    decimals = 0;
                } else if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') {
                    simple = false;
                } else {
                    break;
                }
            }
            if (start == i) {
                throw error("expected a value");
            }
            if (simple && count > 0 && count <= 15 && decimals != 0) {
                double v = decimals < 0 ? digits : digits / POWERS_OF_TEN[decimals];
                return negative ? -v : v;
            }
            try {
                return Double.parseDouble(ascii(start, i));
            } catch (NumberFormatException e) {
                throw error("bad number " + ascii(start, i));
            }
        }

        /** The file's strings so far, so that one that repeats is kept once. */
        private String[] strings = new String[4096];
        private int stringCount;

        /** The ASCII text from start to end, as the string read before if one had the same text. */
        String shared(int start, int end, int h) {
            int mask = strings.length - 1;
            int len = end - start;
            for (int slot = h & mask;; slot = (slot + 1) & mask) {
                String t = strings[slot];
                if (t == null) {
                    t = ascii(start, end);
                    strings[slot] = t;
                    if (++stringCount * 2 > strings.length) {
                        rehash();
                    }
                    return t;
                }
                if (t.length() == len && t.hashCode() == h && matches(start, t)) {
                    return t;
                }
            }
        }

        private void rehash() {
            String[] old = strings;
            strings = new String[old.length * 2];
            int mask = strings.length - 1;
            for (String t : old) {
                if (t != null) {
                    int slot = t.hashCode() & mask;
                    while (strings[slot] != null) {
                        slot = (slot + 1) & mask;
                    }
                    strings[slot] = t;
                }
            }
        }

        String string() {
            return string(true);
        }

        /** A string, shared with an equal one read before if {@code share} and it's short, as most repeated ones are. */
        String string(boolean share) {
            expect('"');
            StringBuilder sb = null;
            int start = i;
            int h = 0;
            boolean ascii = true;
            for (;;) {
                if (i >= n) {
                    throw error("unterminated string");
                }
                byte c = s[i];
                if (c == '"') {
                    String r;
                    if (sb != null) {
                        r = sb.append(text(start, i)).toString();
                    } else if (!ascii) {
                        r = new String(s, start, i - start, StandardCharsets.UTF_8);
                    } else {
                        r = share && i - start <= 12 ? shared(start, i, h) : ascii(start, i);
                    }
                    i++;
                    return r;
                }
                if (c != '\\') {
                    h = 31 * h + c;
                    ascii &= c >= 0;
                    i++;
                    continue;
                }
                if (sb == null) {
                    sb = new StringBuilder();
                }
                sb.append(text(start, i));
                char e = (char) (s[i + 1] & 0xff);
                i += 2;
                switch (e) {
                    case 'b':
                        sb.append('\b');
                        break;
                    case 'f':
                        sb.append('\f');
                        break;
                    case 'n':
                        sb.append('\n');
                        break;
                    case 'r':
                        sb.append('\r');
                        break;
                    case 't':
                        sb.append('\t');
                        break;
                    case 'u':
                        sb.append((char) Integer.parseInt(ascii(i, i + 4), 16));
                        i += 4;
                        break;
                    default:
                        sb.append(e);
                }
                start = i;
            }
        }
    }

    private static Class<?> rawClass(Type t) {
        if (t instanceof Class) {
            return (Class<?>) t;
        }
        if (t instanceof ParameterizedType) {
            return (Class<?>) ((ParameterizedType) t).getRawType();
        }
        throw new IllegalStateException("Can't read JSON as " + t.getTypeName());
    }

    private static Type typeArg(Type t, int i) {
        if (!(t instanceof ParameterizedType)) {
            throw new IllegalStateException("Can't read JSON as the raw type " + t.getTypeName());
        }
        return ((ParameterizedType) t).getActualTypeArguments()[i];
    }
}
