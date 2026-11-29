package com.roadtobis.dpscalc.runtime;

/** A JavaScript tuple; one shorter than its type allows, from a union like {@code [A] | [A, B]}, has a smaller length. */
public final class Tuple4<A, B, C, D> implements JsTuple {
    public A e0;
    public B e1;
    public C e2;
    public D e3;
    public final int length;

    public Tuple4(A e0, B e1, C e2, D e3) {
        this(e0, e1, e2, e3, 4);
    }

    public Tuple4(A e0, B e1, C e2) {
        this(e0, e1, e2, null, 3);
    }

    public Tuple4(A e0, B e1) {
        this(e0, e1, null, null, 2);
    }

    public Tuple4(A e0) {
        this(e0, null, null, null, 1);
    }

    private Tuple4(A e0, B e1, C e2, D e3, int length) {
        this.e0 = e0;
        this.e1 = e1;
        this.e2 = e2;
        this.e3 = e3;
        this.length = length;
    }

    @Override
    public int length() {
        return length;
    }

    @Override
    public Object get(int i) {
        switch (i) {
            case 0:
                return e0;
            case 1:
                return e1;
            case 2:
                return e2;
            case 3:
                return e3;
            default:
                throw new IndexOutOfBoundsException();
        }
    }
}
