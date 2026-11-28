package com.roadtobis.dpscalc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.PlayerVsNPCCalc;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import org.junit.jupiter.api.Test;

/** Whole-calc cases from the TypeScript calc; see dps-golden.test.ts and {@link Loadouts}. */
class PlayerVsNpcGoldenTest {
    /** A player-vs-monster case: its input, the TypeScript player and what the calc gave. */
    static void check(JsonObject input, JsonObject ts, JsonObject x, String at) {
        at += "(" + input.getAsJsonObject("monster").get("name").getAsString() + ") ";
        Monster monster = Loadouts.monster(input.getAsJsonObject("monster"));
        Player player = Loadouts.player(input, ts, monster, at);
        if (x.has("error")) {
            try {
                PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, monster);
                calc.getDps();
                calc.getHtk();
                calc.getTtkDistribution();
            } catch (RuntimeException e) {
                assertEquals(x.get("error").getAsString(), e.getMessage(), at + "error");
                return;
            }
            fail(at + "expected the error " + x.get("error"));
        }
        Loadouts.assertPvn(x, new PlayerVsNPCCalc(player, monster), at);
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("player-vs-npc.json", "player-vs-npc",
            (c, at) -> check(c.getAsJsonObject("input"), c.getAsJsonObject("player"), c.getAsJsonObject("expected"), at));
    }
}
