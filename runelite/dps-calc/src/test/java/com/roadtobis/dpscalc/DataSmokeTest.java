package com.roadtobis.dpscalc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.roadtobis.dpscalc.cdn.json.MonstersJson;
import com.roadtobis.dpscalc.cdn.json.MonstersJsonModule;
import com.roadtobis.dpscalc.enums.Prayer;
import com.roadtobis.dpscalc.lib.EquipmentModule;
import com.roadtobis.dpscalc.lib.MonstersModule;
import com.roadtobis.dpscalc.lib.PlayerVsNPCCalc;
import com.roadtobis.dpscalc.runtime.JsArray;
import com.roadtobis.dpscalc.types.EquipmentPiece;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import com.roadtobis.dpscalc.types.PlayerBuffs;
import com.roadtobis.dpscalc.types.PlayerEquipment;
import com.roadtobis.dpscalc.types.PlayerSkills;
import com.roadtobis.dpscalc.types.Spell;
import com.roadtobis.dpscalc.types.SpellModule;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The data files load from the library's resources, and the converted calc runs on what they hold. */
class DataSmokeTest {
    private static EquipmentPiece item(double id) {
        for (EquipmentPiece p : EquipmentModule.availableEquipment) {
            if (p.id == id) {
                return p;
            }
        }
        throw new IllegalArgumentException("No item " + id);
    }

    private static Monster monster(String name, String version) {
        for (Monster m : MonstersModule.getMonsters()) {
            if (m.name.equals(name) && m.version.equals(version)) {
                return m;
            }
        }
        throw new IllegalArgumentException("No monster " + name);
    }

    private static PlayerSkills skills(double level) {
        return new PlayerSkills().setAtk(level).setDef(level).setHp(level).setMagic(level).setPrayer(level).setRanged(level)
            .setStr(level).setMining(level).setHerblore(level).setFarming(level);
    }

    @Test
    void readsDataWithItsKeysAndMissingFields() {
        assertTrue(EquipmentModule.availableEquipment.size() > 1000);
        EquipmentPiece whip = item(4151);
        assertEquals("Abyssal whip", whip.name);
        assertEquals("weapon", whip.slot);
        assertEquals(82.0, whip.offensive.slash);
        assertNull(whip.itemVars);
        assertEquals(Arrays.asList("name", "id", "weight", "version", "slot", "image", "speed", "category", "bonuses",
            "offensive", "defensive", "isTwoHanded"), whip.keys());

        Spell fireSurge = SpellModule.spellByName("Fire Surge");
        assertNotNull(fireSurge);
        assertEquals("fire", fireSurge.element);

        List<MonstersJson> raw = MonstersJsonModule.value();
        assertSame(raw, MonstersJsonModule.value());
        assertTrue(raw.size() > 1000);
        assertTrue(raw.stream().anyMatch(m -> m.max_hit instanceof String));
    }

    @Test
    void runsTheCalcOnLoadedData() {
        PlayerEquipment gear = new PlayerEquipment().setHead(item(10828)).setCape(item(6570)).setNeck(item(6585))
            .setWeapon(item(4151)).setBody(item(10551)).setShield(item(12954)).setLegs(item(4087)).setHands(item(7462))
            .setFeet(item(11840)).setRing(item(6737));
        Player player = new Player().setUuid("smoke").setName("Smoke").setSkills(skills(99)).setBoosts(skills(0))
            .setEquipment(gear).setPrayers(JsArray.of((double) Prayer.PIETY)).setSpell(null)
            .setBuffs(new PlayerBuffs().setPotions(JsArray.of()).setOnSlayerTask(false).setInWilderness(false)
                .setKandarinDiary(true).setChargeSpell(false).setMarkOfDarknessSpell(false).setForinthrySurge(false)
                .setSoulreaperStacks(5).setBaAttackerLevel(0).setChinchompaDistance(4).setUsingSunfireRunes(false)
                .setFragmentOfWind(false).setFragmentOfWater(false).setFragmentOfEarth(false).setFragmentOfFire(false));
        player.setStyle(UtilsModule.getCombatStylesForCategory(gear.weapon.category).get(1));

        Monster abyssalDemon = monster("Abyssal demon", "Standard");
        Monster target = abyssalDemon.copy().setInputs(MonstersModule.INITIAL_MONSTER_INPUTS.copy()
            .setMonsterCurrentHp(abyssalDemon.skills.hp));
        Player totals = EquipmentModule.calculateEquipmentBonusesFromGear(player, target);
        player.setBonuses(totals.bonuses).setOffensive(totals.offensive).setDefensive(totals.defensive)
            .setAttackSpeed(totals.attackSpeed);
        assertEquals(4.0, player.attackSpeed);
        assertEquals(129.0, player.offensive.slash);

        PlayerVsNPCCalc calc = new PlayerVsNPCCalc(player, target);
        double dps = calc.getDps();
        System.out.printf("Smoke test: max hit %s, hit chance %s, dps %s%n", calc.getMax(), calc.getHitChance(), dps);
        assertTrue(Double.isFinite(dps) && dps > 0, "dps " + dps);
        // What the TypeScript calc gives for the same loadout.
        assertEquals(39.0, calc.getMax());
        assertEquals(6.1277822257125765, dps, 1e-12 * dps);
    }
}
