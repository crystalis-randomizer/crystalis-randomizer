import {Config, ConfigGenerator} from '../config';
import {expandConfigModules} from '../config/modules';
import {MessageType, Script} from '../config/runtime';
import {Random} from '../random';

export type OptionCategory =
  | 'minorGlitch'
  | 'majorGlitch'
  | 'minorMap'
  | 'majorMap'
  | 'combat'
  | 'logic'
  | 'challenge';

export interface BuilderConstraints {
  targetDifficulty: number;
  allowMinorGlitches: boolean;
  allowMajorGlitches: boolean;
  allowMinorMaps: boolean;
  allowMajorMaps: boolean;
  allowChallenge: boolean;
}

interface OptionChoice {
  value: unknown;
  delta: number;
  desc?: string;
}

interface OptionSpec {
  section: 'placement' | 'items' | 'maps' | 'triggers' | 'enemies' | 'towns' | 'glitches';
  field: string;
  label: string;
  category: OptionCategory;
  /** Neutral value (delta 0) used when this category is disallowed. */
  neutral: unknown;
  choices: readonly OptionChoice[];
  requires?: (get: (sec: string, field: string) => unknown) => boolean;
}

const {Randomization, GlitchMode} = Config;

const BASE_SCORE = 24;

export const DIFFICULTY_CATALOG: readonly OptionSpec[] = [
  // --- Minor Glitches ---
  {
    section: 'glitches', field: 'statueGlitch', label: 'Statue Glitch',
    category: 'minorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 3},
    ],
  },
  {
    section: 'glitches', field: 'shopGlitch', label: 'Shop Glitch',
    category: 'minorGlitch', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: -8},
    ],
  },
  {
    section: 'glitches', field: 'rabbitSkip', label: 'Rabbit Skip',
    category: 'minorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 3},
    ],
  },

  // --- Major Glitches ---
  {
    section: 'glitches', field: 'teleportSkip', label: 'Teleport Skip',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 7},
    ],
  },
  {
    section: 'glitches', field: 'swordChargeGlitch', label: 'Sword Charge Glitch',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 5},
    ],
  },
  {
    section: 'glitches', field: 'ghettoFlight', label: 'Ghetto Flight',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 8},
    ],
  },
  {
    section: 'glitches', field: 'flightStatueSkip', label: 'Flight Statue Skip',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 6},
    ],
  },
  {
    section: 'glitches', field: 'rageSkip', label: 'Rage Skip',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 9},
    ],
  },
  {
    section: 'glitches', field: 'triggerSkip', label: 'Trigger Skip',
    category: 'majorGlitch', neutral: GlitchMode.FORBID,
    choices: [
      {value: GlitchMode.FORBID, delta: 0},
      {value: GlitchMode.ALLOW, delta: 1},
      {value: GlitchMode.REQUIRE, delta: 16},
    ],
  },

  // --- Minor Map Shuffles ---
  {
    section: 'maps', field: 'wallElements', label: 'Wall Elements',
    category: 'minorMap', neutral: Randomization.VANILLA,
    choices: [
      {value: Randomization.VANILLA, delta: 0},
      {value: Randomization.SHUFFLE, delta: 3},
      {value: Randomization.RANDOM, delta: 3},
    ],
  },
  {
    section: 'maps', field: 'shuffleGoaFloorConnections', label: 'Shuffle Goa Floors',
    category: 'minorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 2},
    ],
  },
  {
    section: 'maps', field: 'reverseGoaFloorDirections', label: 'Reverse Goa Floors',
    category: 'minorMap', neutral: false,
    requires: get => get('maps', 'shuffleGoaFloorConnections') === true,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 2},
    ],
  },
  {
    section: 'maps', field: 'wildWarp', label: 'Wild Warp',
    category: 'minorMap', neutral: Config.Maps.WildWarp.MEZAME,
    choices: [
      {value: Config.Maps.WildWarp.MEZAME, delta: 0},
      {value: Config.Maps.WildWarp.RANDOM, delta: 4},
    ],
  },

  // --- Major Map Shuffles ---
  {
    section: 'maps', field: 'shuffleHouseEntrances', label: 'Shuffle House Entrances',
    category: 'majorMap', neutral: 0,
    choices: [
      {value: 0, delta: 0},
      {value: 0.5, delta: 4},
      {value: 1, delta: 7},
    ],
  },
  {
    section: 'maps', field: 'shuffleTowerMesia', label: 'Shuffle Tower Mesia',
    category: 'majorMap', neutral: false,
    requires: get => Number(get('maps', 'shuffleHouseEntrances')) > 0,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 5},
    ],
  },
  {
    section: 'maps', field: 'shuffleAreaConnections', label: 'Shuffle Area Connections',
    category: 'majorMap', neutral: 0,
    choices: [
      {value: 0, delta: 0},
      {value: 0.5, delta: 5},
      {value: 1, delta: 9},
    ],
  },
  {
    section: 'maps', field: 'dungeonMaps', label: 'Dungeon Mazes',
    category: 'majorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 15},
    ],
  },
  {
    section: 'maps', field: 'overworldMaps', label: 'Overworld Maps',
    category: 'majorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 12},
    ],
  },
  {
    section: 'maps', field: 'townMaps', label: 'Town Maps',
    category: 'minorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 6},
    ],
  },
  {
    section: 'maps', field: 'chaoticGeometry', label: 'Chaotic Geometry',
    category: 'majorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 4},
    ],
  },
  {
    section: 'towns', field: 'shuffleNpcs', label: 'Shuffle NPCs',
    category: 'majorMap', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 25},
    ],
  },

  // --- Combat & Enemies ---
  {
    section: 'enemies', field: 'enemyWeaknesses', label: 'Enemy Weaknesses',
    category: 'combat', neutral: Randomization.SHUFFLE,
    choices: [
      {value: Randomization.VANILLA, delta: 0},
      {value: Randomization.SHUFFLE, delta: 0},
      {value: Randomization.RANDOM, delta: 0},
    ],
  },
  {
    section: 'enemies', field: 'changeWeaknessCount', label: 'Change Weakness Count',
    category: 'combat', neutral: false,
    requires: get => get('enemies', 'enemyWeaknesses') !== Randomization.VANILLA,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 2},
    ],
  },
  {
    section: 'enemies', field: 'randomizeStats', label: 'Randomize Enemy Stats',
    category: 'combat', neutral: Randomization.VANILLA,
    choices: [
      {value: Randomization.VANILLA, delta: 0},
      {value: Randomization.SHUFFLE, delta: 1},
      {value: Randomization.RANDOM, delta: 2},
    ],
  },
  {
    section: 'enemies', field: 'randomizeBossStats', label: 'Randomize Boss Stats',
    category: 'combat', neutral: Randomization.VANILLA,
    requires: get => get('enemies', 'randomizeStats') !== Randomization.VANILLA,
    choices: [
      {value: Randomization.VANILLA, delta: 0},
      {value: Randomization.SHUFFLE, delta: 1},
      {value: Randomization.RANDOM, delta: 2},
    ],
  },
  {
    section: 'enemies', field: 'robotsOutsideTower', label: 'Robots Outside Tower',
    category: 'combat', neutral: 0,
    choices: [
      {value: 0, delta: 0},
      {value: 0.05, delta: 3},
      {value: 0.15, delta: 6},
    ],
  },
  {
    section: 'enemies', field: 'maxScalingInTower', label: 'Max Scaling in Tower',
    category: 'combat', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 6},
    ],
  },
  {
    section: 'enemies', field: 'noExpInTower', label: 'No EXP in Tower',
    category: 'combat', neutral: false,
    choices: [
      {value: false, delta: -2},
      {value: true, delta: 1},
    ],
  },
  {
    section: 'enemies', field: 'buffDyna', label: 'Buff Dyna',
    category: 'combat', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 3},
    ],
  },
  {
    section: 'enemies', field: 'expScalingFactor', label: 'EXP Scaling Factor',
    category: 'combat', neutral: 1,
    choices: [
      {value: 2.5, delta: -6},
      {value: 1.5, delta: -3},
      {value: 1, delta: 0},
      {value: 0.5, delta: 8},
      {value: 0.25, delta: 18},
    ],
  },
  {
    section: 'enemies', field: 'initialEnemyDamageScalingFactor', label: 'Initial Enemy Damage',
    category: 'combat', neutral: 1,
    choices: [
      {value: 0.33, delta: -5},
      {value: 0.67, delta: -2},
      {value: 1, delta: 0},
      {value: 1.5, delta: 5},
    ],
  },

  // --- Logic & Items ---
  {
    section: 'placement', field: 'earlySword', label: 'Early Sword',
    category: 'logic', neutral: true,
    choices: [
      {value: true, delta: -4},
      {value: false, delta: 0},
    ],
  },
  {
    section: 'placement', field: 'ensureRefreshBeforeBosses', label: 'Ensure Refresh Before Bosses',
    category: 'logic', neutral: false,
    choices: [
      {value: true, delta: -4},
      {value: false, delta: 0},
    ],
  },
  {
    section: 'placement', field: 'ensureGasMaskBeforeSwamp', label: 'Gas Mask Before Swamp',
    category: 'logic', neutral: true,
    choices: [
      {value: true, delta: 0},
      {value: false, delta: 5},
    ],
  },
  {
    section: 'placement', field: 'ensureBarrierBeforeStatues', label: 'Barrier Before Statues',
    category: 'logic', neutral: true,
    choices: [
      {value: true, delta: 0},
      {value: false, delta: 5},
    ],
  },
  {
    section: 'placement', field: 'ensureMinimumSwordLevelBeforeTetrarchs', label: 'Min Sword Level Before Tetrarchs',
    category: 'logic', neutral: 2,
    choices: [
      {value: 3, delta: -3},
      {value: 2, delta: 0},
      {value: 1, delta: 4},
    ],
  },
  {
    section: 'items', field: 'unidentifiedItems', label: 'Unidentified Items',
    category: 'logic', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 5},
    ],
  },
  {
    section: 'towns', field: 'shuffleTrades', label: 'Shuffle Trade-Ins',
    category: 'logic', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 4},
    ],
  },
  {
    section: 'triggers', field: 'draygon2RequiresAllBosses', label: 'Draygon 2 Requires All Bosses',
    category: 'logic', neutral: false,
    choices: [
      {value: false, delta: -2},
      {value: true, delta: 2},
    ],
  },
  {
    section: 'triggers', field: 'draygon2RequiresAllSwords', label: 'Draygon 2 Requires All Swords',
    category: 'logic', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 2},
    ],
  },

  // --- Challenge Modes ---
  {
    section: 'enemies', field: 'permadeath', label: 'Permadeath',
    category: 'challenge', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 55},
    ],
  },
  {
    section: 'maps', field: 'blackout', label: 'Blackout',
    category: 'challenge', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 40},
    ],
  },
  {
    section: 'items', field: 'noStabs', label: 'Charge Shots Only (No Stabs)',
    category: 'challenge', neutral: false,
    choices: [
      {value: false, delta: 0},
      {value: true, delta: 25},
    ],
  },
];

function resolveEffectiveVal(gen: ConfigGenerator, section: string, fieldName: string): unknown {
  const expanded = expandConfigModules(gen);
  const secField = Config.descriptor.fieldsByCanonicalizedName.get(section.toLowerCase());
  const secDesc = secField?.type as MessageType<any, any> | undefined;
  const f = secDesc?.fieldsByCanonicalizedName.get(fieldName.toLowerCase());
  if (!f) return undefined;
  let val: unknown = f.default;
  for (const p of expanded.presets ?? []) {
    const pid = typeof p === 'number'
      ? p
      : typeof p === 'string'
        ? (Config.Preset as unknown as Record<string, number>)[p.toUpperCase()]
        : undefined;
    if (pid !== undefined && f.preset && f.preset[pid] !== undefined) {
      val = f.preset[pid];
    }
  }
  const explicit = (expanded as any)[section]?.[fieldName];
  if (explicit !== undefined) val = explicit;
  return val;
}

function closestChoiceDelta(spec: OptionSpec, val: unknown): number {
  if (val instanceof Script) {
    // Average across choices for scripted/mystery fields.
    return spec.choices.reduce((s, c) => s + c.delta, 0) / spec.choices.length;
  }
  for (const c of spec.choices) {
    if (c.value === val) return c.delta;
  }
  if (typeof val === 'number') {
    let best = spec.choices[0];
    let bestDist = Infinity;
    for (const c of spec.choices) {
      if (typeof c.value === 'number') {
        const d = Math.abs(c.value - val);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
    }
    return best.delta;
  }
  return 0;
}

export function estimateConfigDifficulty(gen: ConfigGenerator): {
  score: number;
  breakdown: Array<{label: string; delta: number; category: OptionCategory}>;
} {
  const cache = new Map<string, unknown>();
  const get = (sec: string, field: string) => {
    const k = `${sec}.${field}`;
    if (!cache.has(k)) cache.set(k, resolveEffectiveVal(gen, sec, field));
    return cache.get(k);
  };

  let raw = BASE_SCORE;
  const breakdown: Array<{label: string; delta: number; category: OptionCategory}> = [];
  for (const spec of DIFFICULTY_CATALOG) {
    if (spec.requires && !spec.requires(get)) continue;
    const val = get(spec.section, spec.field);
    const delta = closestChoiceDelta(spec, val);
    raw += delta;
    if (Math.abs(delta) >= 0.5) {
      breakdown.push({label: spec.label, delta: Math.round(delta), category: spec.category});
    }
  }
  const score = Math.max(0, Math.round(raw));
  return {score, breakdown};
}

export function getDifficultyRange(
  constraints: Omit<BuilderConstraints, 'targetDifficulty'>,
): {min: number; max: number} {
  let minRaw = BASE_SCORE;
  let maxRaw = BASE_SCORE;
  const dummyConstraints: BuilderConstraints = {...constraints, targetDifficulty: 0};
  for (const spec of DIFFICULTY_CATALOG) {
    if (!isCategoryAllowed(spec.category, dummyConstraints)) continue;
    const deltas = spec.choices.map(c => c.delta);
    minRaw += Math.min(...deltas);
    maxRaw += Math.max(...deltas);
  }
  return {
    min: Math.max(0, Math.round(minRaw)),
    max: Math.max(10, Math.round(maxRaw)),
  };
}

function isCategoryAllowed(cat: OptionCategory, c: BuilderConstraints): boolean {
  switch (cat) {
    case 'minorGlitch': return c.allowMinorGlitches;
    case 'majorGlitch': return c.allowMajorGlitches;
    case 'minorMap': return c.allowMinorMaps;
    case 'majorMap': return c.allowMajorMaps;
    case 'challenge': return c.allowChallenge;
    case 'combat':
    case 'logic':
      return true;
  }
}

export function buildRandomConfig(
  constraints: BuilderConstraints,
  seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
): {gen: ConfigGenerator; score: number} {
  const random = new Random(seed);
  const target = Math.max(0, constraints.targetDifficulty);
  const state = new Map<string, unknown>();
  const get = (sec: string, field: string) => state.get(`${sec}.${field}`);

  // Start every catalog option at its neutral (0-delta) value.
  for (const spec of DIFFICULTY_CATALOG) {
    state.set(`${spec.section}.${spec.field}`, spec.neutral);
  }

  const allowed = DIFFICULTY_CATALOG.filter(s => isCategoryAllowed(s.category, constraints));

  const currentScore = () => {
    let total = BASE_SCORE;
    for (const spec of DIFFICULTY_CATALOG) {
      if (spec.requires && !spec.requires(get)) continue;
      total += closestChoiceDelta(spec, get(spec.section, spec.field));
    }
    return Math.max(0, total);
  };

  // Seed with a few random allowed picks so repeated rolls explore different combinations.
  const shuffled = random.shuffle([...allowed]);
  const initialPicks = Math.min(shuffled.length, 4 + random.nextInt(5));
  for (let i = 0; i < initialPicks; i++) {
    const spec = shuffled[i];
    if (spec.requires && !spec.requires(get)) continue;
    const pick = random.pick([...spec.choices]);
    state.set(`${spec.section}.${spec.field}`, pick.value);
  }

  // Annealed local search toward targetDifficulty.
  for (let step = 0; step < 120; step++) {
    const cur = currentScore();
    const err = Math.abs(cur - target);
    if (err <= 1 && step >= 20) break;

    const spec = random.pick(allowed);
    if (spec.requires && !spec.requires(get)) continue;
    const oldVal = get(spec.section, spec.field);
    const candidate = random.pick([...spec.choices]);
    if (candidate.value === oldVal) continue;

    state.set(`${spec.section}.${spec.field}`, candidate.value);
    const next = currentScore();
    const nextErr = Math.abs(next - target);
    const temp = Math.max(0.5, 6 * (1 - step / 120));
    if (nextErr <= err || random.next() < Math.exp((err - nextErr) / temp)) {
      // Accept move
    } else {
      state.set(`${spec.section}.${spec.field}`, oldVal);
    }
  }

  // Materialize into a clean ConfigGenerator.
  const gen = new ConfigGenerator();
  const genRec = gen as unknown as Record<string, Record<string, unknown> | undefined>;
  for (const spec of DIFFICULTY_CATALOG) {
    if (spec.requires && !spec.requires(get)) continue;
    const val = get(spec.section, spec.field);
    const secField = Config.descriptor.fieldsByCanonicalizedName.get(spec.section);
    if (!secField || !(secField.type instanceof MessageType)) continue;
    const f = secField.type.fieldsByCanonicalizedName.get(spec.field.toLowerCase());
    if (!f) continue;
    // Only write fields that differ from proto default so the generated config stays clean.
    if (val === f.default) continue;
    if (!genRec[spec.section]) genRec[spec.section] = new secField.type.generatorCtor();
    genRec[spec.section]![spec.field] = val;
  }

  const {score} = estimateConfigDifficulty(gen);
  return {gen, score};
}
