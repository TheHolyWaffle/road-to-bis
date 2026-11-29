package com.roadtobis.dpscalc;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.roadtobis.dpscalc.lib.EquipmentModule;
import com.roadtobis.dpscalc.lib.MonstersModule;
import com.roadtobis.dpscalc.lib.NPCVsPlayerCalc;
import com.roadtobis.dpscalc.lib.PlayerVsNPCCalc;
import com.roadtobis.dpscalc.types.Monster;
import com.roadtobis.dpscalc.types.Player;
import com.roadtobis.dpscalc.types.SpellModule;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Times the converted calc on the golden cases' loadouts and writes the numbers as JSON to {@code bench.out}.
 * {@code dps} is one search step of the optimizer: gear bonuses, a new calc and its DPS.
 */
public final class Bench {
    private static final com.sun.management.ThreadMXBean THREADS =
        (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();

    private static double sink;

    private static final class Case {
        final Player player;
        final Monster monster;

        Case(Player player, Monster monster) {
            this.player = player;
            this.monster = monster;
        }
    }

    private Bench() {
    }

    public static void main(String[] args) throws IOException {
        Map<String, Object> out = new LinkedHashMap<>();
        // Before anything else touches the calc's data, so this is what a plugin pays when it first loads.
        long t0 = System.nanoTime();
        int loaded = EquipmentModule.availableEquipment.size() + MonstersModule.getMonsters().size() + SpellModule.spells.size();
        out.put("dataLoadMs", (System.nanoTime() - t0) / 1e6);
        out.put("dataHeapMb", usedHeapMb());
        sink += loaded;

        int rounds = Integer.getInteger("bench.rounds", 7);
        List<Case> pvn = cases("player-vs-npc.json");
        List<Case> npc = cases("npc-vs-player.json");
        if (Boolean.getBoolean("bench.ttkSpread")) {
            ttkSpread(pvn);
            return;
        }
        time(out, "dps", pvn, rounds, c -> {
            Player totals = EquipmentModule.calculateEquipmentBonusesFromGear(c.player, c.monster);
            c.player.setBonuses(totals.bonuses).setOffensive(totals.offensive).setDefensive(totals.defensive)
                .setAttackSpeed(totals.attackSpeed);
            sink += new PlayerVsNPCCalc(c.player, c.monster).getDps();
        });
        // Every tenth case, as one distribution takes about as long as a hundred search steps.
        List<Case> ttk = new ArrayList<>();
        for (int i = 0; i < pvn.size(); i += 10) {
            ttk.add(pvn.get(i));
        }
        time(out, "ttk", ttk, rounds, c -> sink += new PlayerVsNPCCalc(c.player, c.monster).getTtkDistribution().size());
        // Bosses: TTK cost grows with HP, and exact kill time matters most there.
        List<Case> bosses = new ArrayList<>();
        for (Case c : pvn) {
            if (c.monster.skills.hp >= 1000 && c.monster.skills.hp < 10000 && bosses.size() < 12) {
                bosses.add(c);
            }
        }
        time(out, "bossTtk", bosses, 5, c -> sink += new PlayerVsNPCCalc(c.player, c.monster).getTtkDistribution().size());
        time(out, "npc", npc, rounds, c -> sink += new NPCVsPlayerCalc(c.player, c.monster).getDps());
        System.err.println("checksum " + sink);
        out.put("java", '"' + System.getProperty("java.version") + '"');

        StringBuilder json = new StringBuilder("{");
        for (Map.Entry<String, Object> e : out.entrySet()) {
            json.append(json.length() > 1 ? "," : "").append('"').append(e.getKey()).append("\":").append(e.getValue());
        }
        String line = json.append('}').toString();
        System.out.println(line);
        String file = System.getProperty("bench.out");
        if (file != null) {
            Files.write(Paths.get(file), line.getBytes(StandardCharsets.UTF_8));
        }
    }

    /** How long each case's TTK distribution takes, as percentiles, with the slowest cases. */
    private static void ttkSpread(List<Case> pvn) {
        double[][] ms = new double[pvn.size()][];
        for (int i = 0; i < pvn.size(); i++) {
            Case c = pvn.get(i);
            new PlayerVsNPCCalc(c.player, c.monster).getTtkDistribution();
            long start = System.nanoTime();
            new PlayerVsNPCCalc(c.player, c.monster).getTtkDistribution();
            ms[i] = new double[] {(System.nanoTime() - start) / 1e6, i, c.monster.skills.hp};
        }
        Arrays.sort(ms, (a, b) -> Double.compare(a[0], b[0]));
        double total = 0;
        for (double[] m : ms) {
            total += m[0];
        }
        System.out.printf("total %.0f ms, p50 %.2f, p90 %.2f, p99 %.2f ms%n", total, ms[ms.length / 2][0],
            ms[ms.length * 9 / 10][0], ms[ms.length * 99 / 100][0]);
        for (int i = ms.length - 1; i >= ms.length - 15; i--) {
            System.out.printf("%.1f ms case %d hp %.0f%n", ms[i][0], (int) ms[i][1], ms[i][2]);
        }
    }

    /** The golden file's cases that the calc runs without an error, prepared as the golden tests do. */
    private static List<Case> cases(String file) {
        JsonArray all = Golden.load(file);
        List<Case> cases = new ArrayList<>();
        for (int i = 0; i < all.size(); i++) {
            JsonObject c = all.get(i).getAsJsonObject();
            if (c.getAsJsonObject("expected").has("error")) {
                continue;
            }
            JsonObject input = c.getAsJsonObject("input");
            Monster monster = Loadouts.monster(input.getAsJsonObject("monster"));
            cases.add(new Case(Loadouts.player(input, c.getAsJsonObject("player"), monster, "case " + i + " "), monster));
        }
        return cases;
    }

    /**
     * CPU microseconds per case in the fastest measured round, which other work on the machine disturbs less than wall
     * time, after as many rounds of warmup, and bytes allocated. GC threads' time is not counted; the bytes stand for it.
     */
    private static void time(Map<String, Object> out, String name, List<Case> cases, int rounds, Consumer<Case> op) {
        String only = System.getProperty("bench.only");
        if (only != null && !Arrays.asList(only.split(",")).contains(name)) {
            return;
        }
        for (int r = 0; r < rounds; r++) {
            cases.forEach(op);
        }
        double[] us = new double[rounds];
        long allocated = 0;
        for (int r = 0; r < rounds; r++) {
            long bytes = allocatedBytes();
            long start = THREADS.getCurrentThreadCpuTime();
            cases.forEach(op);
            us[r] = (THREADS.getCurrentThreadCpuTime() - start) / 1e3 / cases.size();
            System.err.printf("%s round %d: %.1f us%n", name, r + 1, us[r]);
            allocated += allocatedBytes() - bytes;
        }
        Arrays.sort(us);
        out.put(name + "Us", us[0]);
        out.put(name + "Kb", allocated / 1024.0 / rounds / cases.size());
    }

    private static long allocatedBytes() {
        return THREADS.getThreadAllocatedBytes(Thread.currentThread().getId());
    }

    private static double usedHeapMb() {
        Runtime rt = Runtime.getRuntime();
        for (int i = 0; i < 3; i++) {
            System.gc();
        }
        return (rt.totalMemory() - rt.freeMemory()) / 1048576.0;
    }
}
