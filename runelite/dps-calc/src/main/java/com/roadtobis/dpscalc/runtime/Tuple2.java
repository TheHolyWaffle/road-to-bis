package com.roadtobis.dpscalc.runtime;

/** A JavaScript tuple; one shorter than its type allows, from a union like {@code [A] | [A, B]}, has a smaller length. */
public final class Tuple2<A, B> implements JsTuple {
    public A e0;
    public B e1;
    public final int length;

    public Tuple2(A e0, B e1) {
        this(e0, e1, 2);
    }

    public Tuple2(A e0) {
        this(e0, null, 1);
    }

    private Tuple2(A e0, B e1, int length) {
        this.e0 = e0;
        this.e1 = e1;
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
            default:
                throw new IndexOutOfBoundsException();
        }
    }
}
