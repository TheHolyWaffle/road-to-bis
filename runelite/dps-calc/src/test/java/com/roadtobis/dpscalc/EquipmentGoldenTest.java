package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.EquipmentModule;
import com.roadtobis.dpscalc.runtime.JsJson;
import com.roadtobis.dpscalc.types.EquipmentPiece;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import com.roadtobis.dpscalc.types.PlayerEquipment;
import org.junit.jupiter.api.Test;

/** Equipment bonuses, ammo applicability and canonical items for random gear; see dps-golden.test.ts. */
class EquipmentGoldenTest {
    private static Double id(EquipmentPiece p) {
        return p == null ? null : p.id;
    }

    private static void check(JsonObject c, String at) {
        JsonObject input = c.getAsJsonObject("input");
        JsonObject x = c.getAsJsonObject("expected");
        Monster monster = Loadouts.monster(input.getAsJsonObject("monster"));
        assertEquals(x.get("monsterId").getAsDouble(), monster.id);
        Player player = JsJson.parse(c.getAsJsonObject("player").toString(), new JsJson.As<Player>() {});
        PlayerEquipment gear = Loadouts.gear(input);
        player.setEquipment(gear).setStyle(Loadouts.style(gear, input.getAsJsonObject("style"))).setSpell(Loadouts.spell(input.get("spell")));
        Loadouts.checkedBonuses(player, monster, x, at);
        assertNum(x.get("ammoApplicability"), EquipmentModule.ammoApplicability(id(gear.weapon), id(gear.ammo)), at + "ammoApplicability");
        PlayerEquipment canonical = EquipmentModule.getCanonicalEquipment(gear);
        JsonObject ids = x.getAsJsonObject("canonicalIds");
        for (String slot : Loadouts.SLOTS) {
            Golden.assertDeep(ids.get(slot), id((EquipmentPiece) canonical.get(slot)), at + "canonical " + slot);
        }
    }

    @Test
    void matchesTheTypeScriptCalc() {
        Loadouts.run("equipment.json", "equipment", EquipmentGoldenTest::check);
    }
}
