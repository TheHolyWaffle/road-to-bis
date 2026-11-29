package com.roadtobis.dpscalc.runtime;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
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

    /** A data class's field and the key it holds, as the same string the generated code uses. */
    private static final class Slot {
        final String key;
        final Field field;

        Slot(String key, Field field) {
            this.key = key;
            this.field = field;
        }
    }

    private static final Map<Class<?>, Map<String, Slot>> FIELDS = new ConcurrentHashMap<>();
    private static final Map<Class<?>, java.util.Optional<Type>> REST_TYPES = new ConcurrentHashMap<>();
    private static final Map<Class<?>, java.lang.reflect.Constructor<?>> CONSTRUCTORS = new ConcurrentHashMap<>();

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
        return (T) parse(text, as.type, "JSON text");
    }

    private static Object read(String resource, Type type) {
        try (InputStream in = JsJson.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                throw new IllegalStateException("Missing resource " + resource);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0;) {
                out.write(buf, 0, n);
            }
            return parse(new String(out.toByteArray(), StandardCharsets.UTF_8), type, resource);
        } catch (IOException e) {
            throw new IllegalStateException("Could not read " + resource, e);
        }
    }

    private static Object parse(String text, Type type, String where) {
        Parser p = new Parser(text, where);
        Object v = p.value(type, "$");
        p.ws();
        if (p.i != text.length()) {
            throw p.error("text after the value");
        }
        return v;
    }

    private static final class Parser {
        final String s;
        final String where;
        int i;

        Parser(String s, String where) {
            this.s = s;
            this.where = where;
        }

        IllegalStateException error(String message) {
            return new IllegalStateException(where + " at offset " + i + ": " + message);
        }

        void ws() {
            while (i < s.length()) {
                char c = s.charAt(i);
                if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
                    break;
                }
                i++;
            }
        }

        char peek() {
            ws();
            if (i >= s.length()) {
                throw error("unexpected end");
            }
            return s.charAt(i);
        }

        void expect(char c) {
            if (peek() != c) {
                throw error("expected '" + c + "'");
            }
            i++;
        }

        boolean literal(String word) {
            if (s.startsWith(word, i)) {
                i += word.length();
                return true;
            }
            return false;
        }

        Object value(Type type, String at) {
            char c = peek();
            if (literal("null")) {
                return null;
            }
            Class<?> raw = rawClass(type);
            if (raw == Object.class) {
                return untyped(at, false);
            }
            if (raw == Double.class || raw == double.class) {
                if (c != '-' && (c < '0' || c > '9')) {
                    throw mismatch(type, at);
                }
                return number();
            }
            if (raw == String.class) {
                if (c != '"') {
                    throw mismatch(type, at);
                }
                return string();
            }
            if (raw == Boolean.class || raw == boolean.class) {
                if (literal("true")) {
                    return true;
                }
                if (literal("false")) {
                    return false;
                }
                throw mismatch(type, at);
            }
            if (List.class.isAssignableFrom(raw)) {
                if (c != '[') {
                    throw mismatch(type, at);
                }
                Type elem = typeArg(type, 0);
                List<Object> out = new ArrayList<>();
                array(() -> out.add(value(elem, at + "[" + out.size() + "]")));
                return out;
            }
            if (Map.class.isAssignableFrom(raw)) {
                if (c != '{') {
                    throw mismatch(type, at);
                }
                boolean numberKeys = typeArg(type, 0) == Double.class;
                Type v = typeArg(type, 1);
                Map<Object, Object> out = new JsRecord<>();
                object(name -> out.put(numberKeys ? (Object) Js.key(Double.parseDouble(name)) : name, value(v, at + "." + name)));
                return out;
            }
            if (JsData.class.isAssignableFrom(raw)) {
                if (c != '{') {
                    throw mismatch(type, at);
                }
                return data(raw.asSubclass(JsData.class), at);
            }
            if (raw == Tuple2.class || raw == Tuple3.class || raw == Tuple4.class) {
                if (c != '[') {
                    throw mismatch(type, at);
                }
                return tuple(type, raw, at);
            }
            throw new IllegalStateException(at + ": can't read JSON as " + type.getTypeName());
        }

        IllegalStateException mismatch(Type type, String at) {
            return error(at + " isn't a " + type.getTypeName());
        }

        JsData data(Class<? extends JsData> cls, String at) {
            JsData o;
            try {
                o = (JsData) CONSTRUCTORS.computeIfAbsent(cls, c -> {
                    try {
                        return c.getDeclaredConstructor();
                    } catch (NoSuchMethodException e) {
                        throw new IllegalStateException(e);
                    }
                }).newInstance();
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
            }
            Map<String, Slot> fields = fieldsOf(cls);
            Type rest = restType(cls);
            Set<String> seen = new HashSet<>();
            object(name -> {
                seen.add(name);
                Slot slot = fields.get(name);
                Field f = slot == null ? null : slot.field;
                if (f == null && rest == null) {
                    untyped(at + "." + name, true);
                    return;
                }
                Object v = value(f != null ? f.getGenericType() : rest, at + "." + name);
                if (v == null && f != null && f.getType().isPrimitive()) {
                    return;
                }
                o.set(f != null ? slot.key : name, v);
            });
            for (String k : o.fields()) {
                if (!seen.contains(k) && !o.optional(k)) {
                    o.absent(k);
                }
            }
            return o;
        }

        Object tuple(Type type, Class<?> raw, String at) {
            int n = raw == Tuple2.class ? 2 : raw == Tuple3.class ? 3 : 4;
            List<Object> xs = new ArrayList<>();
            array(() -> {
                if (xs.size() == n) {
                    throw error(at + " has more than " + n + " elements");
                }
                xs.add(value(typeArg(type, xs.size()), at + "[" + xs.size() + "]"));
            });
            Class<?>[] params = new Class<?>[xs.size()];
            Arrays.fill(params, Object.class);
            try {
                return raw.getConstructor(params).newInstance(xs.toArray());
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(at + ": a tuple of " + xs.size() + " elements", e);
            }
        }

        /** A value whose Java type is Object: a number, string, boolean or array as JavaScript has them. */
        Object untyped(String at, boolean skip) {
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
                array(() -> out.add(untyped(at + "[" + out.size() + "]", skip)));
                return out;
            }
            if (c == '{') {
                if (!skip) {
                    throw error(at + " is an object where the type doesn't say which class it is");
                }
                object(name -> untyped(at + "." + name, true));
                return null;
            }
            return number();
        }

        void array(Runnable element) {
            expect('[');
            if (peek() == ']') {
                i++;
                return;
            }
            for (;;) {
                element.run();
                if (peek() == ',') {
                    i++;
                    continue;
                }
                expect(']');
                return;
            }
        }

        void object(java.util.function.Consumer<String> member) {
            expect('{');
            if (peek() == '}') {
                i++;
                return;
            }
            for (;;) {
                if (peek() != '"') {
                    throw error("expected a key");
                }
                String name = string();
                expect(':');
                member.accept(name);
                if (peek() == ',') {
                    i++;
                    continue;
                }
                expect('}');
                return;
            }
        }

        /** JSON's number grammar is a subset of Java's, and both round the decimal to the nearest double. */
        double number() {
            int start = i;
            if (i < s.length() && s.charAt(i) == '-') {
                i++;
            }
            while (i < s.length() && "0123456789.eE+-".indexOf(s.charAt(i)) >= 0) {
                i++;
            }
            if (start == i) {
                throw error("expected a value");
            }
            try {
                return Double.parseDouble(s.substring(start, i));
            } catch (NumberFormatException e) {
                throw error("bad number " + s.substring(start, i));
            }
        }

        String string() {
            expect('"');
            StringBuilder sb = null;
            int start = i;
            for (;;) {
                if (i >= s.length()) {
                    throw error("unterminated string");
                }
                char c = s.charAt(i);
                if (c == '"') {
                    String r = sb == null ? s.substring(start, i) : sb.append(s, start, i).toString();
                    i++;
                    return r;
                }
                if (c != '\\') {
                    i++;
                    continue;
                }
                if (sb == null) {
                    sb = new StringBuilder();
                }
                sb.append(s, start, i);
                char e = s.charAt(i + 1);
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
                        sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                        i += 4;
                        break;
                    default:
                        sb.append(e);
                }
                start = i;
            }
        }
    }

    /** The public fields of a data class by the key they hold: the field's name, less the `_` added to a Java keyword. */
    private static Map<String, Slot> fieldsOf(Class<?> cls) {
        return FIELDS.computeIfAbsent(cls, c -> {
            Map<String, Slot> m = new HashMap<>();
            for (Field f : c.getFields()) {
                if (Modifier.isStatic(f.getModifiers()) || f.getName().equals("$rest")) {
                    continue;
                }
                String n = f.getName();
                String k = n.endsWith("_") ? n.substring(0, n.length() - 1).intern() : n;
                m.put(k, new Slot(k, f));
            }
            return m;
        });
    }

    /** The value type of a data class's index signature, if it has one. */
    private static Type restType(Class<?> cls) {
        return REST_TYPES.computeIfAbsent(cls, c -> {
            for (Field f : c.getFields()) {
                if (f.getName().equals("$rest")) {
                    return java.util.Optional.of(typeArg(f.getGenericType(), 1));
                }
            }
            return java.util.Optional.empty();
        }).orElse(null);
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
