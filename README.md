# Road to BiS

Plans your Old School RuneScape gear upgrades from your own bank to best in slot, best value first, across the
monsters you fight: what to buy, in what order, and what to sell once it's replaced.

DPS comes from the [OSRS Wiki DPS calculator](https://github.com/weirdgloop/osrs-dps-calc) engine, which is vendored
as a git submodule and imported directly. Prices come from the [OSRS Wiki real-time prices API](https://prices.runescape.wiki/).

It runs entirely in your browser and is hosted on GitHub Pages: <https://theholywaffle.github.io/road-to-bis/>.

## Running it

```sh
git submodule update --init
npm install
npm run dev
```

`npm install` also prepares the engine (`npm run prepare-engine`): it installs the engine's own dependencies from its
`yarn.lock` and compiles it with its own TypeScript into `vendor/osrs-dps-calc/build`. We build against that output, so
upgrading our dependencies or build tools can't break the engine.

Then:

1. Paste your bank export (the [Bank Memory](https://runelite.net/plugin-hub/show/bank-memory) plugin's `Item id / Item name / Item quantity` format). Worn gear isn't in
   a bank export, so add it with the search box.
2. Set your levels (or look them up by username), prayers, boosts and spellbooks.
3. Add the monsters you fight, or a preset such as a full raid. Choose the styles you'd use at each monster, its weight
   (how much of your time goes there) and whether you're on a slayer task. Raid bosses also take the party size (CoX, ToB) or
   raid level (ToA); changing it on one boss changes it for the whole raid.
4. Select **Plan my upgrades**. Set a budget on the results to
   see how far it gets you.

Everything you enter is saved in the browser and survives a refresh; search results aren't kept. The dev
server always runs on port 5173, because browser storage is tied to the address.

The hiscores lookup goes through [Wise Old Man](https://wiseoldman.net/), because the hiscores API has no CORS
headers.

`npm test` runs the engine tests. Some need price snapshots in `scratch/` and are skipped without them:

```sh
mkdir -p scratch
curl -A 'road-to-bis' https://prices.runescape.wiki/api/v1/osrs/mapping -o scratch/mapping.json
curl -A 'road-to-bis' https://prices.runescape.wiki/api/v1/osrs/latest -o scratch/latest.json
```

## How the search works

Rather than asking "which single item improves my current setup most", which never finds value that needs several
purchases (switching style, completing a set), the search maps how far gp can take each style at each monster, then
plans a route through those maps. It runs on a pool of web workers:

1. **Cost curves.** For every monster and combat style, find the best loadout from gear you own, and the best loadout at
   every price: the optimizer maximises DPS minus a gp penalty, swept from "only if it's nearly free" down to zero
   (best in slot). Each weapon is scored with its best stance, spell and ammo, then coordinate ascent swaps one slot at
   a time; sets that only pay off when complete (void, Masori, Torva, …) are tried as starting points. Each loadout on
   the curve also gets build orders: adding its items one at a time, most score per gp first, and dropping them one at
   a time, least score lost per gp first. That covers buying the key item of a bundle (say, a Tumeken's shadow) on its
   own. With **Sell what's replaced** on, a loadout's price is what it costs after selling the gear it replaces, so a
   swap that's cheap once your old item is sold is found too; changing that setting needs a new search.
2. **Gear for every monster at once.** Per style, a joint search buys items for all your monsters together: each
   purchase is the item (or curve item set) that adds the most speed summed over every monster, less the same gp
   penalty swept from stingy to generous. That finds gear that's never the best value at any one monster but is
   good at all of them, like a ring or cape every fight wants.
3. **Cross-checks.** Every item set found for one monster, or by the joint search, is tried at every other monster in
   the same style, so an item bought for Graardor is valued at Kree'arra too.
4. **Path.** Starting from your gear, repeatedly take the step that adds the most speed per gp: whatever moves one
   monster to a better loadout, counting its effect at every monster. A step can be one item or several that only pay
   off together. Such a bundle is then split into the smallest parts that each pay off on their own, so only items
   that are worthless without each other share a step: a Masori body is slower than your elite void top until the
   void set bonus is gone anyway. Speed is measured per fight as how much faster a kill is than now, then averaged by
   weight, so a slow kill counts as much as a fast one. Steps that cost nothing after selling come first, by how much
   they help.
5. **Refining the order.** The best step now isn't always the best order: a pricier step can make the next ones
   cheap. So the path is then rebuilt by beam search, which keeps the four best paths so far, tries each one's four
   best next steps, and scores every path by finishing it step by step as above. Paths score by how much faster they
   are on average over every budget from 1 gp up, with each doubling of the budget counting the same, so being fast at
   500K matters as much as at 5B. The step-by-step path shows first while this runs in a background worker.
6. **Your budget.** The best path for every budget at once is rarely the best way to spend one particular budget: its
   cheap early steps can use up gp that one bigger purchase would have used better. So with a budget set, the steps
   within it are planned for exactly that amount, by the same beam search, also trying the steps that add the most
   speed and fit; the path then carries on from there step by step.

**Fights in phases.** The *all phases* presets (Zulrah, Alchemical Hydra, Kalphite Queen) and the raids add each
phase or boss as its own monster, grouped into one fight. Each phase gets its own best style and setup, as if you
switched gear completely, and the fight is scored by the time a whole kill takes: the HP you deal in each phase over
your DPS there. Phases listed with the whole boss's HP, like Hydra's, take an HP per kill instead. A phase no setup
you own can damage counts as taking ten times as long as in best in slot.

With **Sell what's replaced** on, gear is sold (at the GE sell price, after the 2% tax) once no style at any monster
still wears it and no better loadout on a cost curve needs it. Only gear the path has worn is sold, so spec weapons and
other items for content that isn't modelled stay put. Making an item from one you own (an imbue, a Neitiznot faceguard)
uses that item up.

`npm run benchmark` builds a path for the sample bank against eight bosses and writes `scratch/benchmark.txt`: each
style's cost curve and best-in-slot loadout, every best-in-slot item tagged with its tier in the OSRS Wiki's
recommended equipment table for that boss and style, and the path. Refresh those tables with
`npm run fetch-recommended-equipment`.

`npm run path-check` writes `scratch/path-check.txt`: the sample bank's path at Vorkath, each step's speed-up next to the
best loadout the search found for the same gp, greedy paths against beam-search paths there and at the eight bosses,
and the gain a path planned for each of a few budgets gets at that budget.

Pricing:

- Items are bought at the latest instant-buy price and sold at the latest instant-sell price, so swapping gear costs the
  gap between the two as well as the tax.
- Charged or degradable items are priced as their uncharged tradeable form.
- Untradeables that can be made are priced at the cheapest recipe from the OSRS Wiki, following nested recipes. Parts
  in your bank cost nothing, as long as you have enough of them: the whole bank counts, not just equipment. With a
  Helm of Neitiznot in your bank, a Neitiznot faceguard costs one Basilisk jaw. A part only counts once: when a step
  uses it up, a later step that needs it buys it. Untradeable parts and currencies such as NMZ points count as earned
  rather than bought, and gp fees count in full. Refresh the recipes with `npm run fetch-recipes`.
- Imbued versions of items you own count as free.
- Other untradeables count as 1 gp. Items that need an untradeable you'd have to earn are only planned with
  **Untradeables to earn** on.
- Seasonal items (leagues, Deadman seasons, Grid Master) are left out everywhere, and untradeable PvP-minigame rewards
  (Emir's Arena, Last Man Standing, Bounty Hunter) are never suggested. Both lists come from OSRS Wiki categories; refresh them with
  `npm run fetch-restricted-items`.
- Ammo and darts count as consumables, not upgrades.

## Known limits

- Gear switches are free and unlimited: each phase of a fight gets a full setup of its own, with no limit on
  inventory space or switch ticks, and no sharing of armour between styles.
- Item level requirements aren't in the engine's data. Use *Don't suggest this* for gear you can't wear yet.
- DPS is for the main attack only: special attacks, defence reduction and prayer upkeep aren't counted.
- The path only considers loadouts the search found. The joint search adds one item or curve item set at a time, so it
  can still miss a set whose value only shows once several monsters' needs are combined, and a monster's loadout after a step is the best one the search already found with the items
  held, not a fresh search. The beam search improves the order but doesn't guarantee the best one.
- Effects that depend on the monster's current HP are evaluated at half HP, unlike the wiki calculator's full-HP
  default. That's close to their average over a kill: at Vorkath, ruby dragon bolts (e) score 11.46 DPS this way, against
  11.28 over a whole kill and 12.01 at full HP. Turn on **Exact kill time** to re-score the setups the search finds by
  simulating whole kills from full HP. The search still picks setups at half HP, as simulating every setup it tries
  would take minutes; it adds about 40% to a search with ruby bolts, and more with Vardorvis.

## Deploying and data updates

`.github/workflows/deploy.yml` builds and deploys to GitHub Pages on every push to `main`. Every Monday it also moves
the engine submodule to its latest commit and refetches the wiki data (`fetch-recipes`, `fetch-restricted-items` and
`fetch-recommended-equipment`), runs the tests, then commits the new data and deploys. When the tests fail nothing is
committed and the site keeps its last build. Run the workflow by hand from the Actions tab to update sooner.

It deploys to the `gh-pages` branch, which GitHub Pages serves. Every pull request from this repository also gets a
preview there, at `pr-preview/pr-<number>/`, linked in a comment on the PR and removed when it closes. Previews share
the site's origin, so they see (and save) the same bank and settings as the live site.

Item and monster stats, recipes and the restricted item lists come with each build; GE prices are fetched live in the
browser.

## Updating the engine

```sh
git submodule update --remote vendor/osrs-dps-calc
npm run prepare-engine
```

Everything imported from the engine goes through `src/engine/dps-calc.ts`. Item effects the engine handles by name are
picked up from its source automatically.

## The Java calc

`runelite/dps-calc` is a Java 11 library for a future RuneLite plugin: the engine's TypeScript converted into Java by
`tools/ts-to-java`, so upstream changes reach it by rerunning the converter rather than by porting by hand. It covers
the whole calc: `PlayerVsNPCCalc.ts`, `NPCVsPlayerCalc.ts`, equipment bonuses and aliases, monsters and their scaling,
spells, potions and prayers, `utils.ts` and the equipment, monster and spell data, which is everything
`src/engine/dps-calc.ts` exports. `config.ts` lists what is converted and the few members left out because they only
serve the web UI (network calls, the web worker's messages, image URLs and icons).

```sh
npm run dps-java              # regenerate runelite/dps-calc/src/generated from the engine
npm run dps-java -- --check   # fail if the committed Java or JSON is stale
npm run dps-java -- --report  # list what the converter can't convert (nothing, at the moment)
npm run dps-golden            # golden cases from the TypeScript calc, into scratch/dps-golden
(cd runelite && ./gradlew test)  # compare the Java against them
```

The converter uses the engine's own TypeScript 5 compiler API, as TypeScript 7 has none. It maps every `number` to a
`double` and keeps JavaScript's semantics through a small runtime (`runtime/Js.java` and friends): truncation, ToInt32
for bitwise operators, insertion-ordered maps, d3's handling of missing values, and JavaScript number formatting. It
fails on any construct it doesn't know rather than guessing, so an upstream change that needs converter work shows up
as a failed conversion, not as wrong numbers. Interfaces and object types become classes with public fields, plus
`get(key)` and `set(key, value)` for computed keys like `skills[k]`; records, index signatures and mapped types such as
`{ [k in Style]?: T }` become insertion-ordered maps. Anonymous object types and intersections become classes named after
where they are written (`Monster.defensive` becomes `MonsterDefensive`); `Pick<X, K>` and `Required<X>` reuse `X`'s
class, while `Partial<X>` gets a class of nullable fields when `X` has required numbers or booleans, so that a missing
field reads as `undefined` and a spread doesn't copy it. Unions of unrelated types are `Object`, cast where TypeScript
narrows them with `typeof`, `in` or `Array.isArray`, and `[A] | [A, B]` is a tuple class with a `length`. Data
classes remember the order their keys were set in, so `Object.keys` lists them as JavaScript would, integer-like keys
first. A local typed by later writes (`let x;` or `const xs = [];`) takes the type TypeScript settles on. `process.env`
is `Js.ENV`, empty unless the application fills it, and `console` calls go to `Js.console`, which drops them by default.
An import of a non-code file, like a prayer's image, is its import path, and the type such files are declared with is
`String`. A tuple too long for a tuple class whose elements are all strings, numbers or booleans (`[...] as const`) is
a list.

An imported JSON file, like `cdn/json/equipment.json`, is copied as it is into `src/generated/resources`, which
`--check` compares too, so the library carries its own data and an upstream bump updates it with the code. The import
reads the file from the classpath the first time it is evaluated (for a module's constant, when that module's class is
first used) and every later read shares the value, as a module's does. `json as T` reads it into `T`'s classes;
otherwise the JSON's own type becomes classes, where an array's objects of slightly different shapes make one class
with every field, and an object type with the same fields as one of the code's own (or with fewer, where the others are
optional) uses that class. The runtime parses the JSON itself (`runtime/JsJson.java`), so the library has no
dependencies. `npm test` also converts the TypeScript fixtures in
`tools/ts-to-java/__tests__/fixtures`, runs them as Java (when a JDK is installed) and checks each result against the
TypeScript's.

The golden cases are random hit distributions, the engine's math helpers, and 800 player-versus-monster loadouts (half
random gear, half the wiki's recommended gear for the monster's strategy page). The Java must match the TypeScript to
within 1e-12; in practice it is bit-exact, apart from V8's `**`, which isn't always correctly rounded. For each loadout
the Java test builds the gear from item ids through the converted `availableEquipment`, the monster from
`getMonsters()` (by index, as a few monsters share an id, name and version) and the style and spell from the converted
data, checks the converted `calculateEquipmentBonusesFromGear` gives the TypeScript's bonuses, and compares max hit,
rolls, hit chance, dps, hits and time to kill and the time-to-kill distribution. Only the skills, boosts, prayers, buffs
and the monster's inputs are read from the TypeScript side's JSON. The cases are for the calc as it ships, so the
generator keeps out the web app's `items.ts`, which empties the calc's equipment alias table once it has read it.

The rest of the calc's API has golden cases too, built the same way:

- `NPCVsPlayerCalc`, 400 cases: monsters of every attack style, gear that changes what they hit (slayer helmets and
  their parts, Neitiznot shield, Elysian spirit shield, Dinh's bulwark, Justiciar, Torag's, Rondache), random defence and
  magic levels, defence potions, missing hitpoints and prayers. They compare the monster's attack roll and max hit, the
  player's defence roll, hit chance, the hit distribution, damage per tick and second, average damage taken per kill and
  user issues.
- `scaleMonster`, 700 cases: Chambers of Xeric (party size, challenge mode, the party's combat, mining and hitpoints
  levels), Theatre of Blood (party size, normal and entry mode), Tombs of Amascut (invocation and path levels, party
  size), Vardorvis's current HP, every monster with phases, and every defence reduction (accursed, vulnerability, elder
  maul, dwh, arclight, emberlight, tonalztic, seercull, bgs, ayak) on monsters with and without a defence floor, plus
  demonbane vulnerability. They compare the whole scaled monster, key by key, and a quarter of them run a player through
  the whole calc against it.
- `calculateEquipmentBonusesFromGear`, 2000 random loadouts across every item, a third of them ranged weapons with valid,
  mismatched or random ammo and blowpipes with darts, comparing bonuses, attack speed, `ammoApplicability` and the
  canonical items.
- The rest of the exports and the data: `getCombatStylesForCategory` and `getDefaultCombatStyle` for every category,
  `calculateCombatLevel`, every `PotionMap` boost over a range of levels, `spellByName` for every spell (and a missing
  one), 3000 `ammoApplicability` pairs, and `equipmentAliases`, `getMonsters()`, `availableEquipment` and `spells` field
  by field.
- Calc options, 300 cases, half with special-attack weapons: `loadoutName`, `detailedOutput` (the detail lines, which
  list the steps in the order they first ran), `disableMonsterScaling`, `usingSpecialAttack` and the accuracy, attack
  and defence roll overrides, on scaled and unscaled monsters. They compare everything the player-versus-monster cases
  do plus min and max hit, display hit chance, damage over time, prayer drain, spec cost, support and dps, user issues and
  the detail lines, for the calc and for its `getSpecCalc()`, which runs the sub-calcs `noInit` makes.

The Java tests take about a minute and a half, most of it the time-to-kill distributions.

A `Float64Array` allocates its storage when first written, as an engine's zeroed memory is only committed when
touched: the time-to-kill distribution allocates a ticks × HP grid, 2.8 GB for a 50,000 HP monster, of which it writes a
small part. A write allocates a segment spanning the view it goes through (or a block of a large view), so each grid
row's subarray gets its own dense storage.

A `number[]` is a `JsNumList`, a `List<Double>` over a `double[]`: `includes`, `indexOf` and d3's `sum`, `min` and `max`
scan it unboxed, and a hole or `undefined` element is stored as a NaN with a payload that no stored value can produce.

Known differences from JavaScript: `null` and `undefined` are both `null` (so `typeof null` is `"undefined"`, and a
spread skips an optional field that is `null` or explicitly `undefined` rather than copying it), an object literal with
spreads keeps only the fields of its type, or of its first spread's type where that is a subtype, an array index out of
range reads as `null` instead of throwing, a number or boolean field that TypeScript says is always there is never `===
undefined` (an element of an array or of a type with an index signature, and a local holding one, can be: it is boxed,
and reads as `NaN` or `false` where it is used as a number or boolean, or passed or stored where TypeScript's type is a
number or boolean), and a `Float64Array` index out of range reads as `NaN` instead of `undefined` (the same in
arithmetic, but not under `=== undefined` or `??`). `Object.keys` on a data class lists fields that were assigned
directly after the keys set through literals, spreads, setters and JSON files, in declaration order rather than in the
order they were assigned. A required number or boolean field that a JSON file leaves out reads as 0 or `false`, though
it is not one of the object's keys. A key in a JSON file that its Java class has no field for is left out, so
`Object.keys` and spreads don't see it, and a JSON file imported as two different types is read once for each, as
separate objects. The holes of `new Array(n)` are `undefined` elements, which `forEach`, `map` and `flat` visit rather
than skip. A Map's `keys()`, `values()` and `entries()` outside a `for...of` are read into a list when they are called
rather than iterated lazily. A `sort` comparator that isn't consistent can make Java's sort throw, where JavaScript
gives some order.

