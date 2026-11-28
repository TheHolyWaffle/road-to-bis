package com.roadtobis.dpscalc;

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
        if (Loadouts.expectsError(x, at, () -> {
            PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, monster);
            calc.getDps();
            calc.getHtk();
            calc.getTtkDistribution();
        })) {
            return;
        }
        Loadouts.assertPvn(x, new PlayerVsNPCCalc(player, monster), at);
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("player-vs-npc.json", "player-vs-npc",
            (c, at) -> check(c.getAsJsonObject("input"), c.getAsJsonObject("player"), c.getAsJsonObject("expected"), at));
    }
}
