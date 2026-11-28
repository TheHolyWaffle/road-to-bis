package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
import com.roadtobis.dpscalc.types.EquipmentPieceItemVars;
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
import java.util.function.BiConsumer;

/**
 * Builds the golden cases' players and monsters from the converted calc's own data: gear by item id, the monster from
 * {@code getMonsters()}, the style and spell by name. Skills, boosts, prayers, buffs and the monster's inputs are read
 * from the TypeScript side's JSON.
 */
final class Loadouts {
    private Loadouts() {
    }

    static final Map<Double, EquipmentPiece> ITEMS = new HashMap<>();

    static {
        for (EquipmentPiece p : EquipmentModule.availableEquipment) {
            ITEMS.put(p.id, p);
        }
    }

    private static final List<Monster> MONSTERS = MonstersModule.getMonsters();

    static final String[] SLOTS = {"head", "cape", "neck", "ammo", "weapon", "body", "shield", "legs", "hands", "feet", "ring"};

    /** Whether the case expects an error, which {@code run} must then throw with the same message. */
    static boolean expectsError(JsonObject x, String at, Runnable run) {
        if (!x.has("error")) {
            return false;
        }
        try {
            run.run();
        } catch (RuntimeException e) {
            assertEquals(x.get("error").getAsString(), e.getMessage(), at + "error");
            return true;
        }
        fail(at + "expected the error " + x.get("error"));
        return true;
    }

    /** A monster by its index in {@code getMonsters()}, with the case's inputs. */
    static Monster monster(JsonObject m) {
        Monster x = MONSTERS.get(m.get("index").getAsInt());
        assertEquals(m.get("id").getAsDouble(), x.id);
        assertEquals(m.get("name").getAsString(), x.name);
        assertEquals(m.get("version").getAsString(), x.version == null ? "" : x.version);
        return x.copy().setInputs(JsJson.parse(m.get("inputs").toString(), new JsJson.As<MonsterInputs>() {}));
    }

    static PlayerCombatStyle style(PlayerEquipment gear, JsonObject s) {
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

    static String str(JsonElement e) {
        return e == null || e.isJsonNull() ? null : e.getAsString();
    }

    static Spell spell(JsonElement name) {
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

    static PlayerEquipment gear(JsonObject input) {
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
        JsonElement vars = input.get("itemVars");
        if (vars != null && !vars.isJsonNull()) {
            gear.weapon = gear.weapon.copy().setItemVars(JsJson.parse(vars.toString(), new JsJson.As<EquipmentPieceItemVars>() {}));
        }
        return gear;
    }

    /** Every numeric field of a data class, by key, against the TypeScript's. */
    static void assertStats(JsonObject expected, JsData actual, String what) {
        for (Map.Entry<String, JsonElement> e : expected.entrySet()) {
            assertNum(e.getValue(), ((Number) actual.get(e.getKey())).doubleValue(), what + "." + e.getKey());
        }
        assertEquals(expected.keySet().size(), actual.keys().size(), what + " keys");
    }

    /** The bonuses the converted calc gives the gear, checked against the TypeScript's. */
    static Player checkedBonuses(Player player, Monster monster, JsonObject expected, String at) {
        Player totals = EquipmentModule.calculateEquipmentBonusesFromGear(player, monster);
        assertStats(expected.getAsJsonObject("bonuses"), totals.bonuses, at + "bonuses");
        assertStats(expected.getAsJsonObject("offensive"), totals.offensive, at + "offensive");
        assertStats(expected.getAsJsonObject("defensive"), totals.defensive, at + "defensive");
        assertNum(expected.get("attackSpeed"), totals.attackSpeed, at + "attackSpeed");
        return totals;
    }

    /** The case's player in the gear its input names, with bonuses from the converted calc. */
    static Player player(JsonObject input, JsonObject ts, Monster monster, String at) {
        Player player = JsJson.parse(ts.toString(), new JsJson.As<Player>() {});
        PlayerEquipment gear = gear(input);
        player.setEquipment(gear).setStyle(style(gear, input.getAsJsonObject("style"))).setSpell(spell(input.get("spell")));
        Player totals = checkedBonuses(player, monster, ts, at);
        return player.setBonuses(totals.bonuses).setOffensive(totals.offensive).setDefensive(totals.defensive)
            .setAttackSpeed(totals.attackSpeed);
    }

    /** What every player-vs-monster case compares. */
    static void assertPvn(JsonObject x, PlayerVsNPCCalc calc, String at) {
        // In the order the generator calls them, as the detailed output lists steps in the order they first ran.
        calc.getDistribution();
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

    /** Checks every case of a golden file, reporting all the failures at once. */
    static void run(String file, String label, BiConsumer<JsonObject, String> check) {
        JsonArray cases = Golden.load(file);
        List<String> failures = new ArrayList<>();
        for (int i = 0; i < cases.size(); i++) {
            JsonObject c = cases.get(i).getAsJsonObject();
            String at = "case " + i + " ";
            try {
                check.accept(c, at);
            } catch (AssertionError | RuntimeException e) {
                StackTraceElement[] trace = e.getStackTrace();
                failures.add(e instanceof AssertionError ? e.getMessage() : at + e + (trace.length > 0 ? " at " + trace[0] : ""));
            }
        }
        failures.stream().limit(50).forEach(System.out::println);
        System.out.printf("%s: %d/%d cases pass%n", label, cases.size() - failures.size(), cases.size());
        assertTrue(failures.isEmpty(), failures.size() + " cases fail:\n" + String.join("\n", failures.subList(0, Math.min(50, failures.size()))));
    }
}
