package com.roadtobis.dpscalc;

import static com.roadtobis.dpscalc.Golden.assertDeep;
import static com.roadtobis.dpscalc.Golden.assertNum;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.EquipmentModule;
import com.roadtobis.dpscalc.lib.MonstersModule;
import com.roadtobis.dpscalc.runtime.JsJson;
import com.roadtobis.dpscalc.types.PlayerSkills;
import com.roadtobis.dpscalc.types.SpellModule;
import org.junit.jupiter.api.Test;

/** The rest of the calc's exports, and its data as the converted calc loads it; see dps-golden.test.ts. */
class ApiGoldenTest {
    private static final JsonObject API = Golden.load("api.json").get(0).getAsJsonObject();

    private static JsonArray all(String key) {
        return API.getAsJsonArray(key);
    }

    private static PlayerSkills skills(JsonElement e) {
        return JsJson.parse(e.toString(), new JsJson.As<PlayerSkills>() {});
    }

    private static Double orNull(JsonElement e) {
        return e.isJsonNull() ? null : e.getAsDouble();
    }

    @Test
    void combatStyles() {
        for (JsonElement e : all("combatStyles")) {
            JsonArray c = e.getAsJsonArray();
            String category = c.get(0).getAsString();
            assertDeep(c.get(1), UtilsModule.getCombatStylesForCategory(category), "styles of " + category);
            assertDeep(c.get(2), UtilsModule.getDefaultCombatStyle(category), "default style of " + category);
        }
    }

    @Test
    void combatLevels() {
        for (JsonElement e : all("combatLevels")) {
            JsonArray c = e.getAsJsonArray();
            assertNum(c.get(1), UtilsModule.calculateCombatLevel(skills(c.get(0))), "combat level of " + c.get(0));
        }
    }

    @Test
    void potions() {
        for (JsonElement e : all("potions")) {
            JsonArray c = e.getAsJsonArray();
            PotionMapValue potion = UtilsModule.PotionMap.get(c.get(0).getAsDouble());
            assertEquals(c.get(1).getAsString(), potion.name);
            assertNum(c.get(2), potion.order, potion.name + " order");
            for (JsonElement b : c.get(3).getAsJsonArray()) {
                JsonArray boost = b.getAsJsonArray();
                assertDeep(boost.get(1), potion.calculateFn.apply(skills(boost.get(0))), potion.name + " at " + boost.get(0));
            }
        }
    }

    @Test
    void spells() {
        for (JsonElement e : all("spells")) {
            JsonArray c = e.getAsJsonArray();
            assertDeep(c.get(1), SpellModule.spellByName(c.get(0).getAsString()), "spellByName " + c.get(0));
        }
        assertDeep(API.get("spellList"), SpellModule.spells, "spells");
    }

    @Test
    void ammoApplicability() {
        for (JsonElement e : all("ammoApplicability")) {
            JsonArray c = e.getAsJsonArray();
            assertNum(c.get(2), EquipmentModule.ammoApplicability(orNull(c.get(0)), orNull(c.get(1))), "ammoApplicability " + c);
        }
    }

    @Test
    void data() {
        assertDeep(API.get("equipmentAliases"), EquipmentModule.equipmentAliases, "equipmentAliases");
        assertDeep(API.get("monsters"), MonstersModule.getMonsters(), "getMonsters()");
        assertDeep(API.get("equipment"), EquipmentModule.availableEquipment, "availableEquipment");
    }
}
