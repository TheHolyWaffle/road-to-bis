package com.roadtobis.dpscalc.runtime;

/** A local variable that a lambda captures and that is reassigned. */
public final class Ref<T> {
    public T v;

    public Ref(T v) {
        this.v = v;
    }
}
