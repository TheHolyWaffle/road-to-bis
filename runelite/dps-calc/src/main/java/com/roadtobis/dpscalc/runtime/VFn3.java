package com.roadtobis.dpscalc.runtime;

@FunctionalInterface
public interface VFn3<A, B, C> {
    void apply(A a, B b, C c);
}
