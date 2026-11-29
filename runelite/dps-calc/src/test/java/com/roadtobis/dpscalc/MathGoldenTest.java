package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertNum;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.MathModule;
import org.junit.jupiter.api.Test;

class MathGoldenTest {
    @Test
    void matchesTheTypeScriptCalc() {
        int i = 0;
        for (JsonElement el : Golden.load("math.json")) {
            JsonObject c = el.getAsJsonObject();
            JsonObject a = c.getAsJsonObject("args");
            JsonObject x = c.getAsJsonObject("expected");
            double va = a.get("a").getAsDouble();
            double vb = a.get("b").getAsDouble();
            double vc = a.get("c").getAsDouble();
            double vd = a.get("d").getAsDouble();
            double ve = a.get("e").getAsDouble();
            double p = a.get("p").getAsDouble();
            double k = a.get("k").getAsDouble();
            double n = a.get("n").getAsDouble();
            String at = "case " + i++ + " ";
            if (!x.get("lerp").isJsonNull()) {
                assertNum(x.get("lerp"), MathModule.lerp(va, vb, vc, vd, ve), at + "lerp");
            }
            if (!x.get("iLerp").isJsonNull()) {
                assertNum(x.get("iLerp"), MathModule.iLerp(va, vb, vc, vd, ve), at + "iLerp");
            }
            assertNum(x.get("iSqrt"), MathModule.iSqrt(Math.abs(va)), at + "iSqrt");
            assertNum(x.get("addPercent"), MathModule.addPercent(va, vb), at + "addPercent");
            assertNum(x.get("choose"), MathModule.choose(k, n), at + "choose");
            assertNum(x.get("binomal"), MathModule.binomal(p, k, n), at + "binomal");
        }
    }
}
