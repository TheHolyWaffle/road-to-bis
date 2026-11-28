export interface ConvertConfig {
  /** Files whose every top-level declaration is converted. Declarations they reference elsewhere follow. */
  entries: string[];
  /** `Class.member` names left out of the Java, for members that only serve the web UI. */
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
    'src/enums/UserIssueType.ts',
  ],
  skip: [],
};

/** What the converter would need to cover to convert the whole calc. */
export const fullCalcConfig: ConvertConfig = {
  entries: ['src/lib/PlayerVsNPCCalc.ts'],
  skip: config.skip,
};
