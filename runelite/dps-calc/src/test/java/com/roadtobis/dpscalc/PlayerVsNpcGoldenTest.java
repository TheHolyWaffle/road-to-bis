package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.enums.EquipmentCategory;
import com.roadtobis.dpscalc.lib.EquipmentModule;
import com.roadtobis.dpscalc.lib.MonstersModule;
import com.roadtobis.dpscalc.lib.PlayerVsNPCCalc;
import com.roadtobis.dpscalc.runtime.JsData;
import com.roadtobis.dpscalc.runtime.JsJson;
import com.roadtobis.dpscalc.types.EquipmentPiece;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.MonsterInputs;
import com.roadtobis.dpscalc.types.Player;
import com.roadtobis.dpscalc.types.PlayerCombatStyle;
import com.roadtobis.dpscalc.types.PlayerEquipment;
import com.roadtobis.dpscalc.types.Spell;
import com.roadtobis.dpscalc.types.SpellModule;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.junit.jupiter.api.Test;

/**
 * Whole-calc cases from the TypeScript calc; see dps-golden.test.ts. The gear, monster, style and spell come from the
 * converted calc's own data, by id or name; the skills, boosts, prayers and buffs are read from the TypeScript player.
 */
class PlayerVsNpcGoldenTest {
    private static final Map<Double, EquipmentPiece> ITEMS = new HashMap<>();

    static {
        for (EquipmentPiece p : EquipmentModule.availableEquipment) {
            ITEMS.put(p.id, p);
        }
    }

    private static final String[] SLOTS = {"head", "cape", "neck", "ammo", "weapon", "body", "shield", "legs", "hands", "feet", "ring"};

    private static Monster monster(JsonObject m) {
        Monster x = MonstersModule.getMonsters().get(m.get("index").getAsInt());
        assertEquals(m.get("id").getAsDouble(), x.id);
        assertEquals(m.get("name").getAsString(), x.name);
        assertEquals(m.get("version").getAsString(), x.version == null ? "" : x.version);
        return x.copy().setInputs(JsJson.parse(m.get("inputs").toString(), new JsJson.As<MonsterInputs>() {}));
    }

    private static PlayerCombatStyle style(PlayerEquipment gear, JsonObject s) {
        List<PlayerCombatStyle> styles = UtilsModule.getCombatStylesForCategory(
            gear.weapon != null ? gear.weapon.category : EquipmentCategory.UNARMED);
        if (styles.isEmpty()) {
            styles = UtilsModule.getCombatStylesForCategory(EquipmentCategory.UNARMED);
        }
        for (PlayerCombatStyle st : styles) {
            if (st.name.equals(s.get("name").getAsString()) && Objects.equals(st.type, str(s.get("type")))
                && Objects.equals(st.stance, str(s.get("stance")))) {
                return st;
            }
        }
        throw new IllegalArgumentException("No style " + s);
    }

    private static String str(JsonElement e) {
        return e == null || e.isJsonNull() ? null : e.getAsString();
    }

    private static Spell spell(JsonElement name) {
        if (name.isJsonNull()) {
            return null;
        }
        for (Spell s : SpellModule.spells) {
            if (s.name.equals(name.getAsString())) {
                return s;
            }
        }
        throw new IllegalArgumentException("No spell " + name);
    }

    /** Every numeric field of a data class, by key, against the TypeScript's. */
    private static void assertStats(JsonObject expected, JsData actual, String what) {
        for (Map.Entry<String, JsonElement> e : expected.entrySet()) {
            assertNum(e.getValue(), ((Number) actual.get(e.getKey())).doubleValue(), what + "." + e.getKey());
        }
        assertEquals(expected.keySet().size(), actual.keys().size(), what + " keys");
    }

    private static Player player(JsonObject input, JsonObject ts, Monster monster, String at) {
        Player player = JsJson.parse(ts.toString(), new JsJson.As<Player>() {});
        PlayerEquipment gear = new PlayerEquipment();
        JsonObject items = input.getAsJsonObject("items");
        for (String slot : SLOTS) {
            JsonElement id = items.get(slot);
            EquipmentPiece p = id.isJsonNull() ? null : ITEMS.get(id.getAsDouble());
            if (!id.isJsonNull() && p == null) {
                throw new IllegalArgumentException("No item " + id);
            }
            gear.set(slot, p);
        }
        player.setEquipment(gear).setStyle(style(gear, input.getAsJsonObject("style"))).setSpell(spell(input.get("spell")));
        Player totals = EquipmentModule.calculateEquipmentBonusesFromGear(player, monster);
        assertStats(ts.getAsJsonObject("bonuses"), totals.bonuses, at + "bonuses");
        assertStats(ts.getAsJsonObject("offensive"), totals.offensive, at + "offensive");
        assertStats(ts.getAsJsonObject("defensive"), totals.defensive, at + "defensive");
        assertNum(ts.get("attackSpeed"), totals.attackSpeed, at + "attackSpeed");
        return player.setBonuses(totals.bonuses).setOffensive(totals.offensive).setDefensive(totals.defensive)
            .setAttackSpeed(totals.attackSpeed);
    }

    private static void check(JsonObject c, String at) {
        JsonObject input = c.getAsJsonObject("input");
        JsonObject x = c.getAsJsonObject("expected");
        Monster monster = monster(input.getAsJsonObject("monster"));
        Player player = player(input, c.getAsJsonObject("player"), monster, at);
        if (x.has("error")) {
            try {
                new PlayerVsNPCCalc(player, monster).getDps();
            } catch (RuntimeException e) {
                assertEquals(x.get("error").getAsString(), e.getMessage(), at + "error");
                return;
            }
            fail(at + "expected the error " + x.get("error"));
        }
        PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, monster);
        assertNum(x.get("maxAttackRoll"), calc.getMaxAttackRoll(), at + "maxAttackRoll");
        assertNum(x.get("npcDefenceRoll"), calc.getNPCDefenceRoll(), at + "npcDefenceRoll");
        assertNum(x.get("hitChance"), calc.getHitChance(), at + "hitChance");
        assertNum(x.get("max"), calc.getMax(), at + "max");
        assertNum(x.get("expectedDamage"), calc.getDistribution().getExpectedDamage(), at + "expectedDamage");
        assertNum(x.get("expectedAttackSpeed"), calc.getExpectedAttackSpeed(), at + "expectedAttackSpeed");
        assertNum(x.get("dps"), calc.getDps(), at + "dps");
        assertNum(x.get("htk"), calc.getHtk(), at + "htk");
        assertNum(x.get("ttk"), calc.getTtk(), at + "ttk");
        JsonArray dist = x.getAsJsonArray("ttkDistribution");
        List<Map.Entry<Double, Double>> actual = new ArrayList<>(calc.getTtkDistribution().entrySet());
        assertEquals(dist.size(), actual.size(), at + "ttkDistribution size");
        for (int i = 0; i < dist.size(); i++) {
            JsonArray e = dist.get(i).getAsJsonArray();
            assertNum(e.get(0), actual.get(i).getKey(), at + "ttkDistribution[" + i + "] tick");
            assertNum(e.get(1), actual.get(i).getValue(), at + "ttkDistribution[" + i + "] probability");
        }
    }

    @Test
    void matchesTheTypeScriptCalc() {
        JsonArray cases = Golden.load("player-vs-npc.json");
        List<String> failures = new ArrayList<>();
        for (int i = 0; i < cases.size(); i++) {
            JsonObject c = cases.get(i).getAsJsonObject();
            String at = "case " + i + " (" + c.getAsJsonObject("input").getAsJsonObject("monster").get("name").getAsString() + ") ";
            try {
                check(c, at);
            } catch (AssertionError | RuntimeException e) {
                failures.add(e instanceof AssertionError ? e.getMessage() : at + e + " at " + e.getStackTrace()[0]);
            }
        }
        failures.forEach(System.out::println);
        System.out.printf("player-vs-npc: %d/%d cases pass%n", cases.size() - failures.size(), cases.size());
        assertTrue(failures.isEmpty(), failures.size() + " cases fail:\n" + String.join("\n", failures));
    }
}
