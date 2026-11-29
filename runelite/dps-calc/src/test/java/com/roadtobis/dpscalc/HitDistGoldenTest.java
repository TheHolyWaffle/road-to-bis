package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.AttackDistribution;
import com.roadtobis.dpscalc.lib.HitDistModule;
import com.roadtobis.dpscalc.lib.HitDistribution;
import com.roadtobis.dpscalc.lib.Hitsplat;
import com.roadtobis.dpscalc.lib.TransformOpts;
import com.roadtobis.dpscalc.lib.WeightedHit;
import com.roadtobis.dpscalc.runtime.Fn1;
import com.roadtobis.dpscalc.runtime.JsArray;
import com.roadtobis.dpscalc.tuple.TupleDD;
import com.roadtobis.dpscalc.tuple.TupleOD;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Replays the generator's operations on hit distributions; see dps-golden.test.ts. */
class HitDistGoldenTest {
    private static double n(JsonArray a, int i) {
        return a.get(i).getAsDouble();
    }

    private static Fn1<Hitsplat, HitDistribution> transformer(JsonArray t) {
        switch (t.get(0).getAsString()) {
            case "flatLimit":
                return HitDistModule.flatLimitTransformer(n(t, 1), n(t, 2));
            case "linearMin":
                return HitDistModule.linearMinTransformer(n(t, 1), n(t, 2));
            case "linearMax":
                return HitDistModule.linearMaxTransformer(n(t, 1), n(t, 2));
            case "cappedReroll":
                return HitDistModule.cappedRerollTransformer(n(t, 1), n(t, 2), n(t, 3));
            case "multiply":
                return HitDistModule.multiplyTransformer(n(t, 1), n(t, 2), n(t, 3));
            case "division":
                return HitDistModule.divisionTransformer(n(t, 1), n(t, 2));
            case "flatAdd":
                return HitDistModule.flatAddTransformer(n(t, 1), n(t, 2));
            default:
                throw new IllegalArgumentException(t.toString());
        }
    }

    private static TransformOpts opts(boolean transformInaccurate) {
        return new TransformOpts().setTransformInaccurate(transformInaccurate);
    }

    private static HitDistribution dist(JsonObject spec) {
        JsonArray base = spec.getAsJsonArray("base");
        HitDistribution d;
        if (base.get(0).getAsString().equals("linear")) {
            d = HitDistribution.linear(n(base, 1), n(base, 2), n(base, 3));
        } else {
            List<Hitsplat> splats = new ArrayList<>();
            for (JsonElement h : base.get(2).getAsJsonArray()) {
                splats.add(new Hitsplat(h.getAsJsonArray().get(0).getAsDouble(), h.getAsJsonArray().get(1).getAsBoolean()));
            }
            d = HitDistribution.single(n(base, 1), splats);
        }
        for (JsonElement t : spec.getAsJsonArray("transforms")) {
            JsonObject o = t.getAsJsonObject();
            d = d.transform(transformer(o.getAsJsonArray("t")), opts(o.get("transformInaccurate").getAsBoolean()));
        }
        return d;
    }

    private static AttackDistribution apply(AttackDistribution a, JsonArray op) {
        switch (op.get(0).getAsString()) {
            case "firstHitMax":
                return a.firstHitMax();
            case "firstHitAccurate":
                return a.firstHitAccurate();
            case "firstHitMinimum":
                return a.firstHitMinimum(n(op, 1));
            case "scaleDamage":
                return a.scaleDamage(n(op, 1), n(op, 2));
            case "scaleProbability":
                return a.scaleProbability(n(op, 1));
            case "flatten":
                return a.flatten();
            case "transform":
                return a.transform(transformer(op.get(1).getAsJsonArray()), opts(op.get(2).getAsBoolean()));
            default:
                throw new IllegalArgumentException(op.toString());
        }
    }

    private static List<TupleDD> delays(WeightedHit wh) {
        return wh.getSum() % 2 == 0
            ? JsArray.of(new TupleDD(1.0, 4.0))
            : JsArray.of(new TupleDD(0.25, 3.0), new TupleDD(0.75, 5.0));
    }

    @Test
    void matchesTheTypeScriptCalc() {
        int i = 0;
        for (JsonElement el : Golden.load("hit-dist.json")) {
            JsonObject c = el.getAsJsonObject();
            String at = "case " + i++ + " ";
            List<HitDistribution> dists = new ArrayList<>();
            for (JsonElement d : c.getAsJsonArray("dists")) {
                dists.add(dist(d.getAsJsonObject()));
            }
            AttackDistribution a = new AttackDistribution(dists);
            for (JsonElement op : c.getAsJsonArray("ops")) {
                a = apply(a, op.getAsJsonArray());
            }
            JsonObject x = c.getAsJsonObject("expected");
            assertNum(x.get("expectedDamage"), a.getExpectedDamage(), at + "expectedDamage");
            assertNum(x.get("min"), a.getMin(), at + "min");
            assertNum(x.get("max"), a.getMax(), at + "max");
            assertNum(x.get("zippedSize"), a.getZipped().size(), at + "zippedSize");

            HitDistribution single = a.getSingleHitsplat();
            JsonArray hits = x.getAsJsonArray("singleHitsplat");
            assertEquals(hits.size(), single.hits.size(), at + "singleHitsplat size");
            for (int h = 0; h < hits.size(); h++) {
                JsonArray e = hits.get(h).getAsJsonArray();
                WeightedHit w = single.hits.get(h);
                assertNum(e.get(0), w.probability, at + "singleHitsplat[" + h + "] probability");
                assertNum(e.get(1), w.getSum(), at + "singleHitsplat[" + h + "] damage");
                assertEquals(e.get(2).getAsBoolean(), w.anyAccurate(), at + "singleHitsplat[" + h + "] accurate");
            }

            List<TupleOD<WeightedHit>> delayed = single.withProbabilisticDelays(HitDistGoldenTest::delays);
            JsonArray ed = x.getAsJsonArray("delays");
            assertEquals(ed.size(), delayed.size(), at + "delays size");
            for (int h = 0; h < ed.size(); h++) {
                JsonArray e = ed.get(h).getAsJsonArray();
                TupleOD<WeightedHit> d = delayed.get(h);
                assertNum(e.get(0), d.e0.probability, at + "delays[" + h + "] probability");
                assertNum(e.get(1), d.e0.getSum(), at + "delays[" + h + "] damage");
                assertNum(e.get(2), d.e1, at + "delays[" + h + "] delay");
            }
        }
    }
}
