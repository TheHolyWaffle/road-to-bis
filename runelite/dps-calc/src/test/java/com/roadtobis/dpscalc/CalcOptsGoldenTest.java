package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertDeep;
import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.CalcOpts;
import com.roadtobis.dpscalc.lib.PlayerVsNPCCalc;
import com.roadtobis.dpscalc.runtime.JsJson;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import org.junit.jupiter.api.Test;

/** The calc with options (special attacks, overrides, detailed output) and its other outputs; see dps-golden.test.ts. */
class CalcOptsGoldenTest {
    private static void results(JsonObject x, PlayerVsNPCCalc calc, String at) {
        Loadouts.assertPvn(x, calc, at);
        assertDeep(x.get("minAndMax"), calc.getMinAndMax(), at + "minAndMax");
        assertNum(x.get("displayHitChance"), calc.getDisplayHitChance(), at + "displayHitChance");
        assertNum(x.get("doTExpected"), calc.getDoTExpected(), at + "doTExpected");
        assertNum(x.get("doTMax"), calc.getDoTMax(), at + "doTMax");
        assertNum(x.get("attackSpeed"), calc.getAttackSpeed(), at + "attackSpeed");
        assertNum(x.get("dpt"), calc.getDpt(), at + "dpt");
        assertNum(x.get("prayerTicks"), calc.getPrayerTicks(), at + "prayerTicks");
        assertNum(x.get("prayerDuration"), calc.getPrayerDuration(), at + "prayerDuration");
        assertDeep(x.get("specCost"), calc.getSpecCost(), at + "specCost");
        assertNum(x.get("specSupported"), calc.isSpecSupported(), at + "specSupported");
        Double cost = calc.getSpecCost();
        boolean spec = (cost != null && cost != 0) || calc.isSpecSupported() == FeatureStatus.IMPLEMENTED;
        assertDeep(x.get("specDps"), spec ? calc.getSpecDps() : null, at + "specDps");
        assertDeep(x.get("userIssues"), calc.userIssues, at + "userIssues");
        assertDeep(x.get("details"), calc.getDetails(), at + "details");
    }

    private static void check(JsonObject c, String at) {
        JsonObject input = c.getAsJsonObject("input");
        JsonObject x = c.getAsJsonObject("expected");
        at += "(" + input.getAsJsonObject("monster").get("name").getAsString() + ") ";
        Monster monster = Loadouts.monster(input.getAsJsonObject("monster"));
        Player player = Loadouts.player(input, c.getAsJsonObject("player"), monster, at);
        CalcOpts opts = JsJson.parse(c.get("opts").toString(), new JsJson.As<CalcOpts>() {});
        if (x.has("error")) {
            try {
                PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, monster, opts);
                calc.getDps();
                calc.getHtk();
                calc.getTtkDistribution();
                calc.getSpecCalc();
            } catch (RuntimeException e) {
                assertEquals(x.get("error").getAsString(), e.getMessage(), at + "error");
                return;
            }
            fail(at + "expected the error " + x.get("error"));
        }
        PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, monster, opts);
        results(x, calc, at);
        PlayerVsNPCCalc spec = calc.getSpecCalc();
        if (x.get("spec").isJsonNull()) {
            assertTrue(spec == null, at + "expected no spec calc");
        } else {
            results(x.getAsJsonObject("spec"), spec, at + "spec ");
        }
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("calc-opts.json", "calc-opts", CalcOptsGoldenTest::check);
    }
}
