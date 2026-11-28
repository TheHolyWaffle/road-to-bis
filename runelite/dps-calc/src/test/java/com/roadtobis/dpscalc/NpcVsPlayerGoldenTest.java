package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertDeep;
import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.NPCVsPlayerCalc;
import com.roadtobis.dpscalc.lib.WeightedHit;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Monster-vs-player cases from the TypeScript calc; see dps-golden.test.ts and {@link Loadouts}. */
class NpcVsPlayerGoldenTest {
    private static void check(JsonObject c, String at) {
        JsonObject input = c.getAsJsonObject("input");
        JsonObject x = c.getAsJsonObject("expected");
        at += "(" + input.getAsJsonObject("monster").get("name").getAsString() + ") ";
        Monster monster = Loadouts.monster(input.getAsJsonObject("monster"));
        Player player = Loadouts.player(input, c.getAsJsonObject("player"), monster, at);
        if (x.has("error")) {
            try {
                new NPCVsPlayerCalc(player, monster).getAverageDamageTaken();
            } catch (RuntimeException e) {
                assertEquals(x.get("error").getAsString(), e.getMessage(), at + "error");
                return;
            }
            fail(at + "expected the error " + x.get("error"));
        }
        NPCVsPlayerCalc calc = new NPCVsPlayerCalc(player, monster);
        assertNum(x.get("npcMaxAttackRoll"), calc.getNPCMaxAttackRoll(), at + "npcMaxAttackRoll");
        assertNum(x.get("npcMaxHit"), calc.getNPCMaxHit(), at + "npcMaxHit");
        assertNum(x.get("playerDefenceRoll"), calc.getPlayerDefenceRoll(), at + "playerDefenceRoll");
        assertNum(x.get("hitChance"), calc.getHitChance(), at + "hitChance");
        assertNum(x.get("expectedDamage"), calc.getDistribution().getExpectedDamage(), at + "expectedDamage");
        List<List<Double>> hits = new ArrayList<>();
        for (WeightedHit h : calc.getDistribution().getSingleHitsplat().hits) {
            hits.add(List.of(h.probability, h.getSum()));
        }
        assertDeep(x.get("hits"), hits, at + "hits");
        assertNum(x.get("dpt"), calc.getDpt(), at + "dpt");
        assertNum(x.get("dps"), calc.getDps(), at + "dps");
        assertDeep(x.get("averageDamageTaken"), calc.getAverageDamageTaken(), at + "averageDamageTaken");
        assertDeep(x.get("userIssues"), calc.userIssues, at + "userIssues");
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("npc-vs-player.json", "npc-vs-player", NpcVsPlayerGoldenTest::check);
    }
}
