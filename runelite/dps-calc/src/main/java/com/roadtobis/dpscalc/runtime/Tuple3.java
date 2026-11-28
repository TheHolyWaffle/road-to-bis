package com.roadtobis.dpscalc.runtime;

/** A JavaScript tuple; one shorter than its type allows, from a union like {@code [A] | [A, B]}, has a smaller length. */
public final class Tuple3<A, B, C> {
    public A e0;
    public B e1;
    public C e2;
    public final int length;

    public Tuple3(A e0, B e1, C e2) {
        this(e0, e1, e2, 3);
    }

    public Tuple3(A e0, B e1) {
        this(e0, e1, null, 2);
    }

    public Tuple3(A e0) {
        this(e0, null, null, 1);
    }

    private Tuple3(A e0, B e1, C e2, int length) {
        this.e0 = e0;
        this.e1 = e1;
        this.e2 = e2;
        this.length = length;
    }
}
