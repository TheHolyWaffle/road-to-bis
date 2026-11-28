package com.roadtobis.dpscalc.runtime;

@FunctionalInterface
public interface VFn2<A, B> {
    void apply(A a, B b);
}
