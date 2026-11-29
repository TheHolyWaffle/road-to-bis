package com.roadtobis.dpscalc.runtime;

/** A JavaScript tuple, read by index, for code that handles every tuple class alike. */
public interface JsTuple {
    int length();

    Object get(int i);
}
