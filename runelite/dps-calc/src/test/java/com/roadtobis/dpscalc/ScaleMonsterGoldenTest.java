package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertDeep;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.MonsterScalingModule;
import org.junit.jupiter.api.Test;

/**
 * Raid, phase and defence-reduction scaling from the TypeScript calc, compared field by field, and the whole calc against
 * a sample of the scaled monsters; see dps-golden.test.ts.
 */
class ScaleMonsterGoldenTest {
    private static void check(JsonObject c, String at) {
        JsonObject m = c.getAsJsonObject("monster");
        at += "(" + c.get("kind").getAsString() + ", " + m.get("name").getAsString() + ") ";
        assertDeep(c.get("scaled"), MonsterScalingModule.scaleMonster(Loadouts.monster(m)), at + "scaled");
        JsonElement calc = c.get("calc");
        if (calc != null) {
            JsonObject k = calc.getAsJsonObject();
            PlayerVsNpcGoldenTest.check(k.getAsJsonObject("input"), k.getAsJsonObject("player"), k.getAsJsonObject("expected"), at);
        }
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("scale-monster.json", "scale-monster", ScaleMonsterGoldenTest::check);
    }
}
