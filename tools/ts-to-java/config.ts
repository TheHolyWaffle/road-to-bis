export interface ConvertConfig {
  /** Files whose every top-level declaration, or JSON value, is converted. Declarations they reference elsewhere follow. */
  entries: string[];
  /**
   * What is left out of the Java because it only serves the web UI: `Class.member`, a top-level `Class`, or a module
   * member as `FileModule.name`.
   */
  skip: string[];
}

export const ENGINE_ROOT = 'vendor/osrs-dps-calc';
export const OUT_DIR = 'runelite/dps-calc/src/generated/java';
export const BASE_PACKAGE = 'com.roadtobis.dpscalc';

export const config: ConvertConfig = {
  entries: [
    'src/lib/Math.ts', 'src/lib/HitDist.ts', 'src/lib/dists/claws.ts', 'src/types/Player.ts', 'src/types/Monster.ts',
    'src/lib/constants.ts', 'src/lib/scaling/Phases.ts', 'src/lib/scaling/ChambersOfXeric.ts', 'src/enums/MonsterAttribute.ts',
    'src/lib/scaling/TheatreOfBlood.ts', 'src/lib/scaling/TombsOfAmascut.ts', 'src/lib/scaling/Vardorvis.ts',
    'src/lib/scaling/DefenceReduction.ts', 'src/lib/MonsterScaling.ts', 'src/lib/dists/bolts.ts', 'src/lib/CalcDetails.ts',
    'src/lib/EquipmentAliases.ts', 'src/enums/EquipmentCategory.ts', 'src/enums/Potion.ts', 'src/enums/Prayer.ts',
    'src/enums/UserIssueType.ts', 'src/lib/PlayerVsNPCCalc.ts', 'src/lib/NPCVsPlayerCalc.ts', 'src/lib/Equipment.ts',
    'src/lib/Monsters.ts', 'src/utils.ts', 'src/types/Spell.ts', 'src/types/PlayerCombatStyle.ts', 'cdn/json/monsters.json',
  ],
  skip: [
    // The web worker's messages, network calls, CSS class names, image URLs and icons, keyboard shortcuts, and merging UI state.
    'DeferredPromise', 'Debouncer', 'UtilsModule.classNames', 'UtilsModule.WORKER_JSON_REPLACER', 'UtilsModule.WORKER_JSON_REVIVER',
    'UtilsModule.fetchPlayerSkills', 'UtilsModule.fetchShortlinkData', 'UtilsModule.generateShortlink', 'UtilsModule.getWikiImage',
    'UtilsModule.getCdnImage', 'UtilsModule.typedMerge', 'UtilsModule.CombatStyleMap', 'UtilsModule.isMac',
  ],
};

