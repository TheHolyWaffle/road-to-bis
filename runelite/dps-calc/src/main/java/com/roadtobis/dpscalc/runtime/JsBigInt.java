package com.roadtobis.dpscalc.runtime;

import java.math.BigInteger;

/** A JavaScript bigint: a long while the value fits one, a BigInteger beyond. Immutable, with value equality. */
public final class JsBigInt {
    private static final JsBigInt[] SMALL = new JsBigInt[256];

    static {
        for (int i = 0; i < SMALL.length; i++) {
            SMALL[i] = new JsBigInt(i, null);
        }
    }

    private final long small;
    /** Set only for values outside the long range, so that each value has one form. */
    private final BigInteger big;

    private JsBigInt(long small, BigInteger big) {
        this.small = small;
        this.big = big;
    }

    public static JsBigInt valueOf(long v) {
        return v >= 0 && v < SMALL.length ? SMALL[(int) v] : new JsBigInt(v, null);
    }

    private static JsBigInt of(BigInteger v) {
        return v.bitLength() < 64 ? valueOf(v.longValue()) : new JsBigInt(0, v);
    }

    private BigInteger big() {
        return big != null ? big : BigInteger.valueOf(small);
    }

    public JsBigInt add(JsBigInt o) {
        if (big == null && o.big == null) {
            long r = small + o.small;
            if (((small ^ r) & (o.small ^ r)) >= 0) {
                return valueOf(r);
            }
        }
        return of(big().add(o.big()));
    }

    public JsBigInt subtract(JsBigInt o) {
        if (big == null && o.big == null) {
            long r = small - o.small;
            if (((small ^ o.small) & (small ^ r)) >= 0) {
                return valueOf(r);
            }
        }
        return of(big().subtract(o.big()));
    }

    public JsBigInt multiply(JsBigInt o) {
        if (big == null && o.big == null) {
            long hi = Math.multiplyHigh(small, o.small);
            long lo = small * o.small;
            if (hi == (lo >> 63)) {
                return valueOf(lo);
            }
        }
        return of(big().multiply(o.big()));
    }

    public JsBigInt negate() {
        return big == null && small != Long.MIN_VALUE ? valueOf(-small) : of(big().negate());
    }

    public JsBigInt or(JsBigInt o) {
        return big == null && o.big == null ? valueOf(small | o.small) : of(big().or(o.big()));
    }

    public JsBigInt and(JsBigInt o) {
        return big == null && o.big == null ? valueOf(small & o.small) : of(big().and(o.big()));
    }

    public JsBigInt xor(JsBigInt o) {
        return big == null && o.big == null ? valueOf(small ^ o.small) : of(big().xor(o.big()));
    }

    public JsBigInt shiftLeft(int n) {
        if (n < 0) {
            return shiftRight(-n);
        }
        // Fits when the shift keeps the sign bit and every bit above it equal to the old sign.
        if (big == null && n < 63 && (small << n) >> n == small) {
            return valueOf(small << n);
        }
        return of(big().shiftLeft(n));
    }

    public JsBigInt shiftRight(int n) {
        if (n < 0) {
            return shiftLeft(-n);
        }
        if (big == null) {
            return valueOf(small >> Math.min(n, 63));
        }
        return of(big.shiftRight(n));
    }

    public int intValueExact() {
        if (big == null && small == (int) small) {
            return (int) small;
        }
        return big().intValueExact();
    }

    public double doubleValue() {
        return big == null ? (double) small : big.doubleValue();
    }

    @Override
    public boolean equals(Object o) {
        if (!(o instanceof JsBigInt)) {
            return false;
        }
        JsBigInt b = (JsBigInt) o;
        return big == null ? b.big == null && small == b.small : big.equals(b.big);
    }

    @Override
    public int hashCode() {
        return big == null ? Long.hashCode(small) : big.hashCode();
    }

    @Override
    public String toString() {
        return big == null ? Long.toString(small) : big.toString();
    }
}
