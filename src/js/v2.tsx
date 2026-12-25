import leftAnimAsset from '../images/left-animated.gif';
import rightAnimAsset from '../images/right-animated.gif';
import {render} from 'preact';

const leftAnimUrl = new URL(leftAnimAsset, import.meta.url).href;
const rightAnimUrl = new URL(rightAnimAsset, import.meta.url).href;
import {useEffect, useMemo, useState} from 'preact/hooks';
import {CharacterSet, generateThumbnailImage, parseNssFile, Sprite} from './characters';
import {Config, ConfigGenerator, ModuleGenerator} from './config';
import {FieldInfo, MessageType, Script} from './config/runtime';
import {ScriptEvaluator} from './config/script';
import {FlagSet} from './flagset';
import {parseAPCrysArchive, ShuffleData} from './appatch';
import * as patch from './patch';
import {Random} from './random';
import {validateVanillaRom} from './rom';
import {FieldControl, FieldDoc, formatFieldValue, getFieldDefault, SearchableSelect} from './ui/controls';
import {
  CuratedPool,
  CustomMusicPrefs,
  DEFAULT_PINNED_SPRITES,
  deleteSpriteAsset,
  ImportSource,
  listPools,
  listSources,
  listSprites,
  listTracks,
  loadMusicPrefs,
  loadPinnedSprites,
  renameSpriteAsset,
  resolveMusicSongsForShuffle,
  saveMusicPrefs,
  savePinnedSprites,
  saveSpriteAsset,
  StoredSprite,
  StoredTrack,
} from './ui/assets';
import {BundlePanel, ImportedOptionsMode} from './ui/bundle_panel';
import {MusicTab} from './ui/music_tab';
import {
  attachBundledModules,
  base64UrlToBytes,
  bytesToBase64Url,
  cloneGenerator,
  configVerificationHash,
  countGeneratorFields,
  decodeGeneratorFromHash,
  DEFAULT_PINNED_MODULES,
  DEFAULT_PINNED_PRESETS,
  deleteCommunityPreset,
  detectSingleSection,
  encodeGeneratorUrl,
  encodeModuleCode,
  encodeModuleUrl,
  formatFieldName,
  getBuiltinModules,
  getBuiltinPresets,
  loadPinnedModules,
  loadPinnedPresets,
  loadSavedPresets,
  loadUserOptions,
  makeModuleContainer,
  mergePresetLayers,
  saveUserOptions,
  PresetLayer,
  saveCommunityPreset,
  savePinnedModules,
  savePinnedPresets,
  SavedPreset,
} from './ui/presets';
import {SpoilerData, SpoilerView} from './ui/spoiler';
import {BuilderConstraints, buildRandomConfig, estimateConfigDifficulty, getDifficultyRange} from './ui/builder';
import * as version from './version';

type SectionKey =
  | 'placement' | 'items' | 'maps' | 'triggers' | 'enemies' | 'towns' | 'glitches'
  | 'quality' | 'fun' | 'accessibility' | 'debug';

type TabId = 'play' | 'presets' | 'modules' | 'summary' | SectionKey | 'music' | 'scripts' | 'about';

const SEED_SECTIONS: Array<{id: SectionKey; label: string}> = [
  {id: 'placement', label: 'Placement'},
  {id: 'items', label: 'Items'},
  {id: 'maps', label: 'Maps'},
  {id: 'triggers', label: 'Triggers'},
  {id: 'enemies', label: 'Enemies'},
  {id: 'towns', label: 'Towns'},
  {id: 'glitches', label: 'Glitches'},
  {id: 'debug', label: 'Debug'},
];

const OPTION_SECTIONS: Array<{id: SectionKey; label: string; isOptions?: boolean}> = [
  {id: 'quality', label: 'Quality', isOptions: true},
  {id: 'fun', label: 'Fun & Sprites', isOptions: true},
  {id: 'accessibility', label: 'Accessibility', isOptions: true},
];

const OPTIONS_KEYS = new Set<SectionKey>(['quality', 'fun', 'accessibility']);
const LOCKABLE_OPTION_SECTIONS = new Set<SectionKey>(['quality', 'fun']);

function getSectionDescriptor(key: SectionKey): MessageType<any, any> {
  const parent = OPTIONS_KEYS.has(key) ? Config.Options.descriptor : Config.descriptor;
  const field = parent.fieldsByCanonicalizedName.get(key.toLowerCase());
  if (!field || !(field.type instanceof MessageType)) {
    throw new Error(`Missing section descriptor for ${key}`);
  }
  return field.type;
}

function listEditableFields(desc: MessageType<any, any>, includeUnimplemented = false): FieldInfo<any, any>[] {
  const out: FieldInfo<any, any>[] = [];
  for (const f of desc.fieldsById.values()) {
    if (f.type instanceof MessageType) continue;
    if (f.name === 'scripts' || f.name === 'presets') continue;
    if (f.options.hidden) continue;
    if (!includeUnimplemented && f.options.unimplemented) continue;
    out.push(f);
  }
  return out;
}

interface FieldDep {
  /** Parent field name(s) in the same section. */
  parent: string;
  /** Returns true if this field is active given the parent's concrete value and section object. */
  when: (parentVal: unknown, getVal: (name: string) => unknown, rawObj: Record<string, unknown>) => boolean;
  /** Short hint displayed when the parent is scripted or hidden. */
  hint: string;
}

// TODO - refactor this into an IIFE so we can reuse common parents more easily.
const FIELD_DEPS: Partial<Record<SectionKey, Record<string, FieldDep>>> = {
  placement: {
    mimicCount: {
      parent: 'mimics',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Mimics ≠ Vanilla',
    },
    shuffleMimicsWithKeyItems: {
      parent: 'mimics',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Mimics ≠ Vanilla',
    },
    shuffleConsumablesWithKeyItems: {
      parent: 'consumables',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Consumables ≠ Vanilla',
    },
    allowLostOpel: {
      parent: 'consumables',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Consumables ≠ Vanilla',
    },
    checkBeta: {
      parent: 'algorithm',
      when: v => v === Config.Placement.Algorithm.ASSUMED_FILL,
      hint: 'if Algorithm = Assumed Fill',
    },
    itemBeta: {
      parent: 'algorithm',
      when: v => v === Config.Placement.Algorithm.ASSUMED_FILL,
      hint: 'if Algorithm = Assumed Fill',
    },
    checkDistributionWeight: {
      parent: 'algorithm',
      when: v => v === Config.Placement.Algorithm.ASSUMED_FILL,
      hint: 'if Algorithm = Assumed Fill',
    },
  },
  items: {
    warriorRingTurretDelay: {
      parent: 'warriorRingTurret',
      when: v => v === true,
      hint: 'if Warrior Ring Turret',
    },
    warriorRingTurretFreeShotFrequency: {
      parent: 'warriorRingTurret',
      when: v => v === true,
      hint: 'if Warrior Ring Turret',
    },
  },
  maps: {
    wildWarpCount: {
      parent: 'wildWarp',
      when: v => v === Config.Maps.WildWarp.RANDOM,
      hint: 'if Wild Warp = Random',
    },
    wildWarpLocations: {
      parent: 'wildWarp',
      when: v => v === Config.Maps.WildWarp.FIXED,
      hint: 'if Wild Warp = Fixed',
    },
    wildWarpInLogic: {
      parent: 'wildWarp',
      when: v => v !== Config.Maps.WildWarp.MEZAME,
      hint: 'if Wild Warp ≠ Mezame',
    },
    addEastCaveNortheastExit: {
      parent: 'addEastCave',
      when: v => v === true,
      hint: 'if Add East Cave',
    },
    addEastCaveSouthwestExit: {
      parent: 'addEastCave',
      when: v => v === true,
      hint: 'if Add East Cave',
    },
    addWindLimePassage: {
      parent: 'addEastCave',
      when: v => v !== true,
      hint: 'if not Add East Cave',
    },
    reverseGoaFloorDirections: {
      parent: 'shuffleGoaFloorConnections',
      when: v => v === true,
      hint: 'if Shuffle Goa Floors',
    },
    shuffleTowerMesia: {
      parent: 'shuffleHouseEntrances',
      when: v => Number(v) > 0,
      hint: 'if Shuffle House Entrances > 0',
    },
  },
  triggers: {
    thunderSwordWarpLocation: {
      parent: 'thunderSwordWarp',
      when: v => v === Config.Triggers.ThunderSwordWarp.FIXED,
      hint: 'if Thunder Warp = Fixed',
    },
    thunderSwordWarpItem: {
      parent: 'thunderSwordWarp',
      when: v => v !== Config.Triggers.ThunderSwordWarp.NONE,
      hint: 'if Thunder Warp ≠ None',
    },
    thunderSwordWarpItemFixed: {
      parent: 'thunderSwordWarpItem',
      when: (v, getVal) =>
        v === Config.Triggers.ThunderSwordWarpItem.FIXED &&
        getVal('thunderSwordWarp') !== Config.Triggers.ThunderSwordWarp.NONE,
      hint: 'if Warp Item = Fixed',
    },
  },
  enemies: {
    changeWeaknessCount: {
      parent: 'enemyWeaknesses',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Enemy Weaknesses ≠ Vanilla',
    },
    allowDraygonImmunity: {
      parent: 'enemyWeaknesses',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Enemy Weaknesses ≠ Vanilla',
    },
    allowRobotImmunity: {
      parent: 'enemyWeaknesses',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Enemy Weaknesses ≠ Vanilla',
    },
    randomizeBossStats: {
      parent: 'randomizeStats',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Randomize Stats ≠ Vanilla',
    },
    rewardVariance: {
      parent: 'randomizeStats',
      when: v => v !== Config.Randomization.VANILLA,
      hint: 'if Randomize Stats ≠ Vanilla',
    },
  },
  towns: {
    priceVariation: {
      parent: 'rescalePrices',
      when: v => v === true,
      hint: 'if Rescale Prices',
    },
    initialMoneySource: {
      parent: 'initialMoney',
      when: v => typeof v === 'number' && v > 0,
      hint: 'if Initial Money > 0',
    },
  },
  glitches: {
    requireLongTriggerSkip: {
      parent: 'triggerSkip',
      when: v => v === Config.GlitchMode.REQUIRE,
      hint: 'if Trigger Skip = Require',
    },
  },
};

const SECTION_GROUPS: Partial<Record<SectionKey, ReadonlyArray<{title: string; fields: readonly string[]}>>> = {
  placement: [
    {
      title: 'Algorithm & Weighting',
      fields: ['algorithm', 'checkBeta', 'itemBeta', 'checkDistributionWeight', 'allReachable'],
    },
    {
      title: 'Mimics & Consumables',
      fields: [
        'mimics', 'mimicCount', 'shuffleMimicsWithKeyItems',
        'consumables', 'shuffleConsumablesWithKeyItems', 'allowLostOpel',
      ],
    },
    {
      title: 'Logic Guarantees',
      fields: [
        'earlySword',
        'ensureGasMaskBeforeSwamp', 'ensureGasMaskBeforeInsect',
        'ensureBarrierBeforeStatues', 'ensureRefreshBeforeBosses',
        'ensureMinimumSwordLevelBeforeTetrarchs', 'ensureOffensiveUpgradeBeforeTetrarchs',
      ],
    },
  ],
  items: [
    {
      title: 'Swords & Charging',
      fields: [
        'swordLevelForWalls', 'noStabs',
        'chargeSpeed', 'chargeWhileWalkingSpeed', 'chargeWithItemSpeed', 'chargeWhileWalkingWithItemSpeed',
        'warriorRingTurret', 'warriorRingTurretDelay', 'warriorRingTurretFreeShotFrequency',
        'adjustTornadoSpeed',
      ],
    },
    {
      title: 'Consumables & Recovery',
      fields: [
        'medicalHerbHeal', 'fruitOfPowerMp', 'magicRingMp',
        'deosPendantMpRestoreSpeed', 'deosPendantMpRestoreWhileWalkingSpeed',
        'psychoArmorHealSpeed', 'psychoArmorHealWhileWalkingSpeed',
      ],
    },
    {
      title: 'Armor, Shields & Equipment',
      fields: [
        'hazmatSuit', 'addSpeedBoots', 'rabbitBootsChargeWhileWalking',
        'ceramicShieldPreventsParalysis', 'sacredShieldPreventsCurse',
        'balancedArmorDefense', 'capArmorDefenseByLevel', 'armorDefense',
      ],
    },
    {
      title: 'Magic & Misc',
      fields: [
        'startingItems', 'unidentifiedItems', 'nerfFlightStab',
        'pityHp', 'pityMp', 'pityMpWithSword',
      ],
    },
  ],
  maps: [
    {
      title: 'Shuffling & Connections',
      fields: [
        'shuffleHouseEntrances', 'shuffleTowerMesia',
        'shuffleAreaConnections', 'dungeonMaps', 'overworldMaps', 'townMaps',
        'shuffleGoaFloorConnections', 'reverseGoaFloorDirections',
        'wallElements',
      ],
    },
    {
      title: 'Map Edits & Shortcuts',
      fields: [
        'mezameChests',
        'addEastCave', 'addEastCaveNortheastExit', 'addEastCaveSouthwestExit',
        'addWindLimePassage', 'reversibleSwanGate', 'blackout',
      ],
    },
    {
      title: 'Wild Warp',
      fields: ['wildWarp', 'wildWarpCount', 'wildWarpLocations', 'wildWarpInLogic'],
    },
  ],
  triggers: [
    {
      title: 'Endgame & Draygon 2',
      fields: [
        'draygon2RequiresAllSwords', 'draygon2RequiresAllBosses',
        'draygon2SpawnsWithoutBowOfTruth', 'draygon2PortalAtStart',
      ],
    },
    {
      title: 'Ocean, Dolphin & Story',
      fields: [
        'whirlpoolItemRequiresCalmSea', 'rideDolphin', 'spawnFisherman',
        'bidirectionalBoat', 'spawnBeachKensu', 'beachKensuGivesItem',
        'deoRequiresTelepathy', 'triggersPushSouth',
      ],
    },
    {
      title: 'Thunder Sword Warp',
      fields: ['thunderSwordWarp', 'thunderSwordWarpLocation'],
    },
  ],
  enemies: [
    {
      title: 'Spawns & Placement',
      fields: ['randomizeEnemies', 'robotsOutsideTower', 'randomizeFlyerSpawns', 'paletteSwap', 'itemsFromMimics'],
    },
    {
      title: 'Stats, Scaling & Weaknesses',
      fields: [
        'randomizeStats', 'randomizeBossStats', 'rewardVariance',
        'enemyWeaknesses', 'changeWeaknessCount', 'allowDraygonImmunity', 'allowRobotImmunity',
        'tetrarchWeaknesses', 'tinkMode', 'removeLevelMinimums',
        'expScalingFactor', 'initialEnemyDamageScalingFactor',
      ],
    },
    {
      title: 'Tower & Bosses',
      fields: ['noExpInTower', 'maxScalingInTower', 'buffDyna', 'nerfMado2', 'fixDraygonIframes'],
    },
    {
      title: 'Challenge',
      fields: ['permadeath'],
    },
  ],
  towns: [
    {
      title: 'Shops & Economy',
      fields: ['shopContents', 'rescalePrices', 'priceVariation', 'initialMoney', 'initialMoneySource'],
    },
    {
      title: 'NPCs, Trades & Warping',
      fields: ['shuffleTrades', 'shuffleNpcs', 'warpFromAnywhere', 'zombieWarp'],
    },
  ],
  quality: [
    {
      title: 'Controls & HUD',
      fields: [
        'autoEquipBracelet', 'quickSwapSword', 'quickWildWarp',
        'colorSwordByElement', 'updateHud', 'enemyHpInHud', 'statTracking',
      ],
    },
    {
      title: 'Bugfixes',
      fields: ['fixScreenShake', 'fixBlizzardDespawn', 'fixOpelStatue', 'fixSwordMagicMp', 'fixVampireSpeed'],
    },
  ],
};

function evaluateFieldDep(
  section: SectionKey,
  fieldName: string,
  obj: Record<string, unknown>,
  desc: MessageType<any, any>,
  hiddenFields: Set<string>,
): {visible: boolean; isDependent: boolean; hint?: string} {
  const dep = FIELD_DEPS[section]?.[fieldName];
  if (!dep) return {visible: true, isDependent: false};

  const getVal = (name: string): unknown => {
    const raw = obj[name];
    if (raw !== undefined) return raw;
    const f = desc.fieldsByCanonicalizedName.get(name.toLowerCase());
    return f ? getFieldDefault(f) : undefined;
  };

  if (hiddenFields.has(`${section}.${dep.parent}`)) {
    return {visible: true, isDependent: true, hint: dep.hint};
  }
  const parentVal = getVal(dep.parent);
  if (parentVal instanceof Script) {
    return {visible: true, isDependent: true, hint: dep.hint};
  }
  return {
    visible: dep.when(parentVal, getVal, obj),
    isDependent: true,
  };
}

function downloadBytes(data: Uint8Array, filename: string): void {
  const blob = new Blob([data as BlobPart], {type: 'application/octet-stream'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function loadCachedRom(): {name: string; bytes: Uint8Array} | null {
  try {
    const name = window.localStorage.getItem('name');
    const data = window.localStorage.getItem('rom');
    if (!name || !data) return null;
    let bytes: Uint8Array;
    if (data.startsWith('4e45531a') && (data.length & 1) === 0) {
      // Canonical hex format used by classic UI (main.js) and rom.ts.
      const len = data.length >> 1;
      bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = parseInt(data.slice(i * 2, i * 2 + 2), 16);
      }
    } else if (data.startsWith('NES\x1a')) {
      // Legacy Latin-1 format from earlier v2 builds; migrate to hex.
      bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
      cacheRom(name, bytes);
    } else {
      return null;
    }
    return {name, bytes};
  } catch {
    return null;
  }
}

function cacheRom(name: string, bytes: Uint8Array): void {
  try {
    const hex = new Array<string>(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      hex[i] = bytes[i].toString(16).padStart(2, '0');
    }
    window.localStorage.setItem('rom', hex.join(''));
    window.localStorage.setItem('name', name);
  } catch {
    // Ignore quota errors
  }
}

function randomHexSeed(): string {
  return Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
}

function App() {
  const builtins = useMemo(() => getBuiltinPresets(), []);
  const builtinModules = useMemo(() => getBuiltinModules(), []);

  // Initialize from URL hash if present, else @Standard.
  const initial = useMemo(() => {
    const std = builtins.find(b => b.id === 'Standard') ?? builtins[0];
    const makeStdLayer = (): PresetLayer => {
      const stdGen = std.makeGenerator();
      return {
        id: `builtin-${std.id}`,
        moduleId: `preset:${std.id}`,
        name: std.name,
        gen: stdGen,
        hidden: false,
        hash: configVerificationHash(stdGen),
        baseFlags: std.flagString,
        isBase: true,
      };
    };

    try {
      const fromHash = decodeGeneratorFromHash(window.location.hash);
      // Dedicated #mod= import flow: keep normal @Standard base and land on Modules tab.
      if (fromHash.mod) {
        return {
          layers: [makeStdLayer()],
          incomingModule: fromHash.mod,
          pendingModules: [] as ModuleGenerator[],
          initialTab: 'modules' as TabId,
          seed: randomHexSeed(),
          race: false,
        };
      }
      if (fromHash.gen) {
        const existingHashes = new Set(loadSavedPresets().map(p => p.hash));
        const pending: ModuleGenerator[] = [];
        const bundled = fromHash.gen.modules || [];
        for (const m of bundled) {
          if (m.config && !existingHashes.has(configVerificationHash(m.config))) {
            pending.push(m);
          }
        }
        const baseGen = cloneGenerator(fromHash.gen);
        baseGen.modules = undefined;
        const name = fromHash.name || (fromHash.flags ? `Flags (${fromHash.flags})` : 'Imported');
        const layer: PresetLayer = {
          id: `init-${Date.now()}`,
          name,
          gen: baseGen,
          hidden: Boolean(baseGen.hideConfig),
          hash: configVerificationHash(baseGen),
          baseFlags: fromHash.flags || '@Standard',
          isBase: true,
        };
        const mTab = /[&#]tab=([a-z]+)/i.exec(window.location.hash);
        return {
          layers: [layer],
          incomingModule: null as ModuleGenerator | null,
          pendingModules: pending,
          initialTab: (mTab ? mTab[1] : 'play') as TabId,
          seed: fromHash.seed || randomHexSeed(),
          race: Boolean(fromHash.race || fromHash.gen.race),
        };
      }
    } catch (e) {
      console.error('Failed to decode URL hash:', e);
    }
    const mTab = /[&#]tab=([a-z]+)/i.exec(window.location.hash);
    return {
      layers: [makeStdLayer()],
      incomingModule: null as ModuleGenerator | null,
      pendingModules: [] as ModuleGenerator[],
      initialTab: (mTab ? mTab[1] : 'play') as TabId,
      seed: randomHexSeed(),
      race: false,
    };
  }, [builtins]);

  const [tab, setTab] = useState<TabId>(initial.initialTab);
  const [layers, setLayers] = useState<PresetLayer[]>(initial.layers);
  const [incomingModule, setIncomingModule] = useState<ModuleGenerator | null>(initial.incomingModule);
  const [pendingModules, setPendingModules] = useState<ModuleGenerator[]>(initial.pendingModules);
  const [localOverrides, setLocalOverrides] = useState<ConfigGenerator>(() => {
    const g = new ConfigGenerator();
    const savedOpts = loadUserOptions();
    if (savedOpts) g.options = savedOpts;
    return g;
  });
  const clearSeedOverrides = () => {
    setLocalOverrides(prev => {
      const next = new ConfigGenerator();
      if (prev.options) next.options = Config.OptionsGenerator.fromBinary(prev.options.toBinary());
      return next;
    });
  };
  const [seed, setSeed] = useState<string>(initial.seed);
  const [race, setRace] = useState<boolean>(initial.race);
  const [savedPresets, setSavedPresets] = useState<SavedPreset[]>(() => loadSavedPresets());

  // ROM & Sprite state
  const [rom, setRom] = useState<{name: string; bytes: Uint8Array} | null>(() => {
    const cached = loadCachedRom();
    return cached && validateVanillaRom(cached.bytes).ok ? cached : null;
  });
  const [romWarn, setRomWarn] = useState<string>(() => {
    const cached = loadCachedRom();
    if (!cached) return '';
    const v = validateVanillaRom(cached.bytes);
    return v.ok ? '' : (v.error || 'Cached ROM is invalid. Please re-select a vanilla Crystalis.nes ROM.');
  });
  const [apPatch, setApPatch] = useState<{
    name: string;
    seed: string;
    flags: FlagSet;
    data: ShuffleData;
  } | null>(null);
  const [apError, setApError] = useState<string>('');
  const [sprites, setSprites] = useState<Array<{id: string; name: string; thumb?: string; assetId?: string}>>([]);
  const [selectedSprite, setSelectedSprite] = useState<string>(
      () => window.localStorage.getItem('simea-replacement') || 'Simea');
  const [pinnedSprites, setPinnedSprites] = useState<string[]>(() => loadPinnedSprites());
  const [spriteRenameInput, setSpriteRenameInput] = useState<string>('');
  const [musicPrefs, setMusicPrefs] = useState<CustomMusicPrefs>(() => loadMusicPrefs());
  const [musicTracks, setMusicTracks] = useState<StoredTrack[]>([]);
  const [musicSources, setMusicSources] = useState<ImportSource[]>([]);
  const [musicPools, setMusicPools] = useState<CuratedPool[]>([]);
  const [customSprites, setCustomSprites] = useState<StoredSprite[]>([]);

  // Shuffle / progress / spoiler state
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{done: number; total: number}>({done: 0, total: 0});
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [spoiler, setSpoiler] = useState<SpoilerData | null>(null);
  const [lastCrc, setLastCrc] = useState<string>('');

  // Preset sharing UI state
  const [shareName, setShareName] = useState<string>('');
  const [shareDesc, setShareDesc] = useState<string>('');
  const [shareHidden, setShareHidden] = useState<boolean>(false);
  const [shareOut, setShareOut] = useState<string>('');
  const [importInput, setImportInput] = useState<string>('');
  const [importStatus, setImportStatus] = useState<string>('');

  // Script preview & UI help state
  const [previewSeed, setPreviewSeed] = useState<string>('1');
  const [showUnimplemented, setShowUnimplemented] = useState<boolean>(false);
  const [hoveredDoc, setHoveredDoc] = useState<FieldDoc | null>(null);
  const [dragLayerIdx, setDragLayerIdx] = useState<number | null>(null);
  const [overLayerIdx, setOverLayerIdx] = useState<number | null>(null);
  const [archivePresetId, setArchivePresetId] = useState<string>('');
  const [archiveModuleId, setArchiveModuleId] = useState<string>('');
  const [pinnedPresets, setPinnedPresets] = useState<string[]>(() => loadPinnedPresets());
  const [pinnedModules, setPinnedModules] = useState<string[]>(() => loadPinnedModules());
  const [openCondLayerIds, setOpenCondLayerIds] = useState<Record<string, boolean>>({});
  const [highlightField, setHighlightField] = useState<string | null>(null);
  const [summaryMode, setSummaryMode] = useState<'source' | 'category' | 'alpha'>('source');
  const [builderConstraints, setBuilderConstraints] = useState<BuilderConstraints>({
    targetDifficulty: 40,
    allowMinorGlitches: true,
    allowMajorGlitches: false,
    allowMinorMaps: true,
    allowMajorMaps: false,
    allowChallenge: false,
  });

  const baseMerged = useMemo(() => mergePresetLayers(layers), [layers]);
  const mergedResult = useMemo(
      () => mergePresetLayers(layers, localOverrides),
      [layers, localOverrides]);
  const gen = mergedResult.merged;
  const isHidden = mergedResult.hasHiddenLayer;
  const hiddenFields = mergedResult.hiddenFields;
  const fieldSource = mergedResult.fieldSource;
  const baseFlags = mergedResult.baseFlags;
  const presetName = layers.length > 0 ? layers.map(l => l.name).join(' + ') : 'Custom';
  const localCount = useMemo(() => countGeneratorFields(localOverrides), [localOverrides]);
  const headerLabel = localCount > 0 ? `${presetName} + ${localCount} local` : presetName;
  const verifyHash = useMemo(() => configVerificationHash(gen), [gen]);

  // Keep the URL hash continuously in sync with the current config, seed, and tab.
  useEffect(() => {
    try {
      const baseUrl = encodeGeneratorUrl(gen, {
        name: presetName,
        seed,
        hide: isHidden,
      });
      const fullUrl = tab !== 'play' ? `${baseUrl}&tab=${encodeURIComponent(tab)}` : baseUrl;
      if (window.location.href !== fullUrl) {
        window.history.replaceState(null, '', fullUrl);
      }
    } catch {
      // Ignore history API errors in restricted contexts
    }
  }, [gen, presetName, seed, isHidden, tab]);

  const updateMusicPrefs = (next: CustomMusicPrefs) => {
    setMusicPrefs(next);
    saveMusicPrefs(next);
  };

  const reloadAssets = async () => {
    try {
      const [tracks, sources, pools, sPacks] = await Promise.all([
        listTracks(),
        listSources(),
        listPools(),
        listSprites(),
      ]);
      setMusicTracks(tracks);
      setMusicSources(sources);
      setMusicPools(pools);
      setCustomSprites(sPacks);
      const set = CharacterSet.get('simea');
      const customByName = new Map<string, StoredSprite>();
      for (const spAsset of sPacks) {
        customByName.set(spAsset.name, spAsset);
        set.set(
          spAsset.name,
          Sprite.init(spAsset.name, 'simea', parseNssFile(`${spAsset.name}.nss`, spAsset.text), 'Custom upload'),
        );
      }
      const list: Array<{id: string; name: string; thumb?: string; assetId?: string}> = [];
      for (const [id, spPromise] of set.entries()) {
        // Keep built-ins (Simea, Mesia) and currently stored custom sprites
        if (id !== 'Simea' && id !== 'Mesia' && !customByName.has(id)) continue;
        const sp = await spPromise;
        const thumb = sp?.nssdata?.rendered?.length
            ? await generateThumbnailImage(sp.nssdata)
            : undefined;
        list.push({id, name: sp?.name || id, thumb, assetId: customByName.get(id)?.id});
      }
      setSprites(list);
    } catch {
      try {
        const set = CharacterSet.get('simea');
        const list: Array<{id: string; name: string; thumb?: string}> = [];
        for (const [id, spPromise] of set.entries()) {
          const sp = await spPromise;
          const thumb = sp?.nssdata?.rendered?.length
              ? await generateThumbnailImage(sp.nssdata)
              : undefined;
          list.push({id, name: sp?.name || id, thumb});
        }
        setSprites(list);
      } catch {
        setSprites([{id: 'Simea', name: 'Simea'}, {id: 'Mesia', name: 'Mesia'}]);
      }
    }
  };

  // Load built-in sprites (Simea, Mesia) + IndexedDB custom sprites & music packs
  useEffect(() => {
    reloadAssets();
  }, []);

  const updateLocal = (mutator: (draft: ConfigGenerator) => void) => {
    const next = cloneGenerator(localOverrides);
    mutator(next);
    saveUserOptions(next.options);
    setLocalOverrides(next);
  };

  const getSectionObj = (g: ConfigGenerator, key: SectionKey): Record<string, unknown> => {
    const rec = g as unknown as Record<string, Record<string, unknown> | undefined>;
    if (OPTIONS_KEYS.has(key)) {
      const opts = g.options as unknown as Record<string, Record<string, unknown> | undefined> | undefined;
      if (LOCKABLE_OPTION_SECTIONS.has(key)) {
        // Locked top-level fields take precedence over unlocked options.
        return {...(opts?.[key] || {}), ...(rec[key] || {})};
      }
      return opts?.[key] || {};
    }
    return rec[key] || {};
  };

  const isFieldLockedInGen = (g: ConfigGenerator, key: SectionKey, fieldName: string): boolean => {
    if (!LOCKABLE_OPTION_SECTIONS.has(key)) return false;
    const rec = g as unknown as Record<string, Record<string, unknown> | undefined>;
    return rec[key]?.[fieldName] !== undefined;
  };

  const toggleFieldLock = (key: SectionKey, fieldName: string) => {
    if (!LOCKABLE_OPTION_SECTIONS.has(key)) return;
    const desc = getSectionDescriptor(key);
    const fieldInfo = desc.fieldsByCanonicalizedName.get(fieldName.toLowerCase());
    const currentlyLocked = isFieldLockedInGen(gen, key, fieldName);
    const baseLocked = isFieldLockedInGen(baseMerged.merged, key, fieldName);
    if (currentlyLocked && baseLocked) return; // locked by base preset/module

    const curObj = getSectionObj(gen, key);
    const curVal = curObj[fieldName] !== undefined
      ? curObj[fieldName]
      : (fieldInfo ? getFieldDefault(fieldInfo) : undefined);

    updateLocal(draft => {
      const rec = draft as unknown as Record<string, Record<string, unknown> | undefined>;
      if (!draft.options) draft.options = new Config.OptionsGenerator();
      const opts = draft.options as unknown as Record<string, Record<string, unknown> | undefined>;
      if (currentlyLocked) {
        // Unlock: remove top-level lock, keep preference in options
        if (rec[key]) delete rec[key]![fieldName];
        if (curVal !== undefined) {
          if (!opts[key]) opts[key] = new desc.generatorCtor();
          opts[key]![fieldName] = curVal;
        }
      } else {
        // Lock: copy current value into seed-affecting top-level section
        if (!rec[key]) rec[key] = new desc.generatorCtor();
        rec[key]![fieldName] = curVal;
      }
    });
  };

  const setFieldValue = (key: SectionKey, fieldName: string, val: unknown) => {
    const desc = getSectionDescriptor(key);
    const fieldInfo = desc.fieldsByCanonicalizedName.get(fieldName.toLowerCase());
    const writeToTopLevel = !OPTIONS_KEYS.has(key) || isFieldLockedInGen(gen, key, fieldName);
    const isLockedOption = OPTIONS_KEYS.has(key) && writeToTopLevel;
    // Auto-clear local override when manually set back to the well-defined base/module effective value
    // (skip for locked option fields so locking a field to its default value stays locked).
    let effectiveVal = val;
    if (!isLockedOption && effectiveVal !== undefined && fieldInfo && !fieldInfo.isRepeated() && !fieldInfo.isMap() && !(effectiveVal instanceof Script)) {
      const fKey = `${key}.${fieldName}`;
      const isBaseHidden = !OPTIONS_KEYS.has(key) && baseMerged.hiddenFields.has(fKey);
      if (!isBaseHidden) {
        const baseObj = getSectionObj(baseMerged.merged, key);
        const curObj = getSectionObj(gen, key);
        let underlying = baseObj[fieldName];
        if (underlying === undefined) {
          // Also check proto group default using the CURRENT merged parent value
          // (so disabling a group member like Warrior Ring Turret while Charge Shot Only Mode
          // is enabled locally is preserved as an explicit local override!).
          const grp = fieldInfo.group;
          if (grp != null) {
            const parentField = desc.fieldsById.get(grp[0]);
            if (parentField) {
              const pv = curObj[parentField.name] !== undefined
                ? curObj[parentField.name]
                : getFieldDefault(parentField);
              if (pv === true) underlying = grp[1];
            }
          }
          if (underlying === undefined) underlying = getFieldDefault(fieldInfo);
        }
        if (!(underlying instanceof Script) && underlying === effectiveVal) {
          effectiveVal = undefined;
        }
      }
    }

    updateLocal(draft => {
      let container: Record<string, Record<string, unknown> | undefined>;
      if (!writeToTopLevel) {
        if (!draft.options) draft.options = new Config.OptionsGenerator();
        container = draft.options as unknown as Record<string, Record<string, unknown> | undefined>;
      } else {
        container = draft as unknown as Record<string, Record<string, unknown> | undefined>;
      }
      if (!container[key]) container[key] = new desc.generatorCtor();
      if (effectiveVal === undefined) {
        delete container[key]![fieldName];
      } else {
        container[key]![fieldName] = effectiveVal;
      }
      // Enabling East Cave supersedes Wind-Lime Passage; clear/reset it.
      if (key === 'maps' && fieldName === 'addEastCave' && val === true) {
        const baseObj = getSectionObj(baseMerged.merged, 'maps');
        if (baseObj.addWindLimePassage === true || baseObj.addWindLimePassage instanceof Script) {
          container.maps!.addWindLimePassage = false;
        } else {
          delete container.maps!.addWindLimePassage;
        }
      }
    });
  };

  const jumpToField = (sectionId: SectionKey, fieldName: string, isUnimpl: boolean) => {
    if (isUnimpl) setShowUnimplemented(true);
    const targetKey = `${sectionId}.${fieldName}`;
    setTab(sectionId);
    setHighlightField(targetKey);
    window.setTimeout(() => {
      const el = document.getElementById(`field-${targetKey}`);
      el?.scrollIntoView({behavior: 'smooth', block: 'center'});
    }, 50);
    window.setTimeout(() => {
      setHighlightField(prev => (prev === targetKey ? null : prev));
    }, 2600);
  };

  // Count non-default visible fields per section for sidebar badges
  const sectionCounts = useMemo(() => {
    const map = new Map<SectionKey, {changed: number; random: number}>();
    for (const s of [...SEED_SECTIONS, ...OPTION_SECTIONS]) {
      const obj = getSectionObj(gen, s.id);
      let changed = 0;
      let random = 0;
      for (const f of listEditableFields(getSectionDescriptor(s.id))) {
        if (hiddenFields.has(`${s.id}.${f.name}`)) continue;
        const v = obj[f.name];
        if (v instanceof Script) {
          random++;
        } else if (f.isRepeated()) {
          if (Array.isArray(v) && v.length > 0) changed++;
        } else if (f.isMap()) {
          if (v instanceof Map && v.size > 0) changed++;
        } else if (v !== undefined && v !== getFieldDefault(f)) {
          changed++;
        }
      }
      map.set(s.id, {changed, random});
    }
    return map;
  }, [gen, hiddenFields]);

  const handleRomFile = async (file: File) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    const v = validateVanillaRom(buf);
    if (!v.ok) {
      setRomWarn(v.error || 'Unrecognized ROM.');
      setRom(null);
      return;
    }
    setRomWarn('');
    setRom({name: file.name, bytes: buf});
    cacheRom(file.name, buf);
  };

  const handleApPatchFile = async (file: File) => {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const [apSeed, apFlags, apData] = await parseAPCrysArchive(buf);
      setApPatch({name: file.name, seed: apSeed, flags: apFlags, data: apData});
      setApError('');
    } catch (e: any) {
      setApPatch(null);
      setApError(`Failed to read .apcrys: ${e?.message || e}`);
    }
  };

  const handleSpriteUpload = async (file: File) => {
    try {
      const text = await file.text();
      const name = file.name.replace(/\.nss$/i, '');
      const sp = await Sprite.init(name, 'simea', parseNssFile(file.name, text), 'Custom upload');
      CharacterSet.get('simea').set(name, Promise.resolve(sp));
      try {
        await saveSpriteAsset(name, text);
      } catch {
        // Sprite remains active in memory if IndexedDB is unavailable
      }
      await reloadAssets();
      setSelectedSprite(name);
      window.localStorage.setItem('simea-replacement', name);
    } catch (e: any) {
      setErrorMsg(`Failed to load sprite: ${e?.message || e}`);
    }
  };

  const runShuffle = async (downloadRom: boolean) => {
    if (!rom) {
      setErrorMsg('Please select a valid vanilla Crystalis.nes ROM first.');
      return;
    }
    const validation = validateVanillaRom(rom.bytes);
    if (!validation.ok) {
      setRomWarn(validation.error || 'Invalid ROM.');
      setErrorMsg(validation.error || 'Cannot randomize: invalid ROM.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg(downloadRom ? 'Shuffling ROM...' : 'Generating spoiler...');
    setProgress({done: 0, total: 1});
    try {
      const runGen = cloneGenerator(gen);
      if (race) runGen.race = true;
      const flags = FlagSet.fromConfig(runGen, baseFlags);
      const effectiveFlags = apPatch ? apPatch.flags : flags;
      const parsedSeed = patch.parseSeed(apPatch ? apPatch.seed : seed);
      const bootPresetName = localCount > 0 ? `${presetName}+${localCount}` : presetName;
      const log: {spoiler?: any; presetName?: string; musicLog?: string} = {presetName: bootPresetName};
      let spriteList: Sprite[] | undefined;
      try {
        const sp = await CharacterSet.get('simea').get(selectedSprite);
        if (sp) spriteList = [sp];
      } catch {
        // Fallback to default sprite
      }
      let customMusicCfg: patch.CustomMusicConfig | undefined;
      if (musicPrefs.enabled) {
        const {songs} = await resolveMusicSongsForShuffle(musicPrefs);
        customMusicCfg = {
          enabled: true,
          songs,
          includeBuiltin: musicPrefs.includeBuiltin,
          includeDiverse: musicPrefs.includeDiverse,
          includeUnsafe: musicPrefs.includeUnsafe,
          randomizeShyron: musicPrefs.randomizeShyron,
        };
      }
      let tasks = 1;
      let completed = 0;
      const tracker: patch.ProgressTracker = {
        addTasks(n: number) { tasks += n; setProgress({done: completed, total: tasks}); },
        addCompleted(n: number) { completed += n; setProgress({done: completed, total: tasks}); },
      };
      const [shuffled, outCrc] = await patch.shuffle(
          rom.bytes.slice(), parsedSeed, effectiveFlags, spriteList, log, tracker, apPatch?.data, customMusicCfg);
      const crcHex = outCrc.toString(16).padStart(8, '0');
      setLastCrc(crcHex);
      if (!race && !apPatch && log.spoiler) setSpoiler(log.spoiler as SpoilerData);
      else setSpoiler(null);

      if (downloadRom) {
        const outName = apPatch
            ? `${apPatch.name.replace(/\.apcrys$/i, '')}.nes`
            : `${rom.name.replace(/\.nes$/i, '')}_${presetName.replace(/[^A-Za-z0-9_-]/g, '')}_${parsedSeed.toString(16)}.nes`;
        downloadBytes(shuffled, outName);
        setStatusMsg(`Generated! Output CRC: ${crcHex}`);
      } else {
        setStatusMsg(`Spoiler ready! Output CRC: ${crcHex}`);
      }
    } catch (e: any) {
      setErrorMsg(String(e?.message || e));
      setStatusMsg('');
    } finally {
      setBusy(false);
    }
  };

  const makeBuiltinLayer = (id: string): PresetLayer | null => {
    const b = builtins.find(x => x.id === id);
    if (!b) return null;
    const g = b.makeGenerator();
    return {
      id: `builtin-${b.id}-${Date.now()}`,
      moduleId: `preset:${b.id}`,
      name: b.name,
      gen: g,
      hidden: false,
      hash: configVerificationHash(g),
      baseFlags: b.flagString,
      isBase: true,
    };
  };

  const applyBaseLayer = (layer: PresetLayer, keepModsAndLocal = false) => {
    if (keepModsAndLocal) {
      setLayers(prev => {
        const rest = prev.filter((_, idx) => idx > 0 || !prev[0]?.isBase);
        return [layer, ...rest];
      });
    } else {
      setLayers([layer]);
      clearSeedOverrides();
    }
    setSpoiler(null);
  };

  const applyBuiltin = (id: string, keepModsAndLocal = false) => {
    const layer = makeBuiltinLayer(id);
    if (!layer) return;
    applyBaseLayer(layer, keepModsAndLocal);
  };

  const isModuleActive = (moduleId: string): boolean =>
    layers.some(l => l.moduleId === moduleId);

  const makeBuiltinModuleLayer = (id: string): PresetLayer | null => {
    const m = builtinModules.find(x => x.id === id);
    if (!m) return null;
    const g = m.makeGenerator();
    return {
      id: `${m.id}-${Date.now()}`,
      moduleId: m.id,
      name: m.name,
      description: m.description,
      section: m.section,
      gen: g,
      hidden: false,
      hash: configVerificationHash(g),
    };
  };

  const makeSavedModuleLayer = (p: SavedPreset): PresetLayer | null => {
    try {
      const loaded = ConfigGenerator.fromBinary(base64UrlToBytes(p.binary));
      return {
        id: `saved-${p.id}-${Date.now()}`,
        moduleId: `saved:${p.id}`,
        name: p.name,
        description: p.description,
        section: p.section,
        gen: loaded,
        hidden: !p.createdByMe && (p.hidden || Boolean(loaded.hideConfig)),
        hash: p.hash,
        baseFlags: p.baseFlags,
      };
    } catch (e: any) {
      setErrorMsg(`Failed to load module: ${e?.message || e}`);
      return null;
    }
  };

  const toggleModuleCondition = (moduleId: string, makeLayer: () => PresetLayer | null) => {
    const idx = layers.findIndex(l => l.moduleId === moduleId);
    if (idx < 0) {
      const layer = makeLayer();
      if (!layer) return;
      layer.condition = '?';
      setLayers(prev => [...prev, layer]);
      setSpoiler(null);
      return;
    }
    const existing = layers[idx];
    if (existing.condition) {
      setLayerCondition(idx, '');
    } else {
      setLayerCondition(idx, '?');
    }
  };

  const toggleBuiltinModule = (id: string) => {
    if (isModuleActive(id)) {
      setLayers(prev => prev.filter(l => l.moduleId !== id));
    } else {
      const m = builtinModules.find(x => x.id === id);
      if (!m) return;
      const g = m.makeGenerator();
      setLayers(prev => [...prev, {
        id: `${m.id}-${Date.now()}`,
        moduleId: m.id,
        name: m.name,
        gen: g,
        hidden: false,
        hash: configVerificationHash(g),
      }]);
    }
    setSpoiler(null);
  };

  const toggleSavedModule = (p: SavedPreset) => {
    const modKey = `saved:${p.id}`;
    if (isModuleActive(modKey)) {
      const target = layers.find(l => l.moduleId === modKey);
      if (target?.hidden && !window.confirm(`Remove hidden module "${target.name}"?`)) return;
      setLayers(prev => prev.filter(l => l.moduleId !== modKey));
      setSpoiler(null);
      return;
    }
    try {
      const loaded = ConfigGenerator.fromBinary(base64UrlToBytes(p.binary));
      setLayers(prev => [...prev, {
        id: `saved-${p.id}-${Date.now()}`,
        moduleId: modKey,
        name: p.name,
        gen: loaded,
        hidden: p.hidden || Boolean(loaded.hideConfig),
        hash: p.hash,
        baseFlags: p.baseFlags,
      }]);
      setSpoiler(null);
    } catch (e: any) {
      setErrorMsg(`Failed to load module: ${e?.message || e}`);
    }
  };

  const applySaved = (p: SavedPreset, keepModsAndLocal = false) => {
    try {
      const loaded = ConfigGenerator.fromBinary(base64UrlToBytes(p.binary));
      const layer: PresetLayer = {
        id: `saved-${p.id}-${Date.now()}`,
        moduleId: `saved:${p.id}`,
        name: p.name,
        description: p.description,
        gen: loaded,
        hidden: p.hidden || Boolean(loaded.hideConfig),
        createdByMe: p.createdByMe,
        hash: p.hash,
        baseFlags: p.baseFlags,
        isBase: true,
      };
      applyBaseLayer(layer, keepModsAndLocal);
    } catch (e: any) {
      setErrorMsg(`Failed to load preset: ${e?.message || e}`);
    }
  };

  const pinModule = (key: string) => {
    if (!key) return;
    setPinnedModules(prev => savePinnedModules([...prev, key]));
  };

  const unpinModule = (key: string) => {
    setPinnedModules(prev => savePinnedModules(prev.filter(x => x !== key)));
  };

  const resetPinnedPresets = () => {
    setPinnedPresets(savePinnedPresets([...DEFAULT_PINNED_PRESETS]));
  };

  const resetPinnedModules = () => {
    setPinnedModules(savePinnedModules([...DEFAULT_PINNED_MODULES]));
  };

  const isDefaultPinnedPresets =
    pinnedPresets.length === DEFAULT_PINNED_PRESETS.length &&
    pinnedPresets.every((k, i) => k === DEFAULT_PINNED_PRESETS[i]);

  const isDefaultPinnedModules =
    pinnedModules.length === DEFAULT_PINNED_MODULES.length &&
    pinnedModules.every((k, i) => k === DEFAULT_PINNED_MODULES[i]);

  const saveCurrentLocally = (asModule: boolean) => {
    const targetGen = asModule
      ? mergePresetLayers(layers.filter(l => !l.isBase), localOverrides).merged
      : attachBundledModules(gen, layers);
    const copy = cloneGenerator(targetGen);
    if (shareHidden) copy.hideConfig = true;
    const hash = configVerificationHash(copy);
    const name = shareName.trim() || (asModule ? `My Module ${hash.slice(0, 4)}` : `${presetName} (Saved)`);
    const section = asModule ? detectSingleSection(copy) : undefined;
    const saved: SavedPreset = {
      id: `${name}-${hash}`,
      name,
      description: shareDesc.trim() || undefined,
      section,
      isModule: asModule,
      binary: bytesToBase64Url(copy.toBinary()),
      hash,
      hidden: shareHidden,
      createdByMe: true,
      addedAt: Date.now(),
    };
    setSavedPresets(saveCommunityPreset(saved));
    if (asModule) {
      pinModule(`saved:${saved.id}`);
    } else {
      pinPreset(`saved:${saved.id}`);
    }
    setStatusMsg(`Saved ${asModule ? 'module' : 'preset'} "${name}"!`);
  };

  const acceptIncomingModule = (opts: {save: boolean; stack: boolean}) => {
    if (!incomingModule || !incomingModule.config) {
      setIncomingModule(null);
      return;
    }
    const cfg = cloneGenerator(incomingModule.config);
    const hash = configVerificationHash(cfg);
    const name = incomingModule.title || `Module ${hash.slice(0, 4)}`;
    const section = incomingModule.section || detectSingleSection(cfg);
    const id = `${name}-${hash}`;
    if (opts.save) {
      const saved: SavedPreset = {
        id,
        name,
        description: incomingModule.description ?? undefined,
        section,
        isModule: true,
        binary: bytesToBase64Url(cfg.toBinary()),
        hash,
        hidden: Boolean(cfg.hideConfig),
        createdByMe: false,
        addedAt: Date.now(),
      };
      setSavedPresets(saveCommunityPreset(saved));
      pinModule(`saved:${saved.id}`);
    }
    if (opts.stack) {
      setLayers(prev => [...prev, {
        id: `incoming-${hash}-${Date.now()}`,
        moduleId: `saved:${id}`,
        name,
        description: incomingModule.description ?? undefined,
        section,
        condition: incomingModule.condition ?? undefined,
        gen: cfg,
        hidden: Boolean(cfg.hideConfig),
        hash,
      }]);
    }
    setIncomingModule(null);
    setStatusMsg(
      opts.save && opts.stack
        ? `Saved & stacked module "${name}"!`
        : opts.save
          ? `Saved module "${name}"!`
          : `Stacked module "${name}" for this session!`,
    );
  };

  const reorderLayer = (from: number, to: number) => {
    // Index 0 is the pinned base preset when isBase is true; never drag a module before it.
    const minIdx = layers[0]?.isBase ? 1 : 0;
    if (from < minIdx || to < minIdx) return;
    if (from === to || from >= layers.length || to >= layers.length) return;
    setLayers(prev => {
      const copy = [...prev];
      const [item] = copy.splice(from, 1);
      copy.splice(to, 0, item);
      return copy;
    });
  };

  const pinPreset = (key: string) => {
    if (!key) return;
    setPinnedPresets(prev => savePinnedPresets([...prev, key]));
  };

  const unpinPreset = (key: string) => {
    setPinnedPresets(prev => {
      if (prev.length <= 1) return prev;
      return savePinnedPresets(prev.filter(x => x !== key));
    });
  };

  const startCleanModule = () => {
    const emptyBase: PresetLayer = {
      id: `empty-${Date.now()}`,
      moduleId: 'preset:Empty',
      name: 'Empty (Module Builder)',
      gen: new ConfigGenerator(),
      hidden: false,
      hash: configVerificationHash(new ConfigGenerator()),
      baseFlags: '@Standard',
      isBase: true,
    };
    setLayers([emptyBase]);
    clearSeedOverrides();
    setSpoiler(null);
    setStatusMsg('Module-building mode active: edit any flags, then export on the Modules tab.');
  };

  const setLayerCondition = (idx: number, condition: string) => {
    setLayers(prev => prev.map((l, i) => (i === idx ? {...l, condition} : l)));
  };

  const savePendingModules = () => {
    let latest = savedPresets;
    for (const m of pendingModules) {
      if (!m.config) continue;
      const hash = configVerificationHash(m.config);
      const name = m.title || `Module ${hash.slice(0, 4)}`;
      const saved: SavedPreset = {
        id: `${name}-${hash}`,
        name,
        description: m.description ?? undefined,
        section: m.section || detectSingleSection(m.config),
        isModule: true,
        binary: bytesToBase64Url(m.config.toBinary()),
        hash,
        hidden: Boolean(m.config.hideConfig),
        addedAt: Date.now(),
      };
      latest = saveCommunityPreset(saved);
      pinModule(`saved:${saved.id}`);
    }
    setSavedPresets(latest);
    setPendingModules([]);
    setStatusMsg('Saved bundled module(s) to My Modules!');
  };

  const removeLayer = (idx: number) => {
    const target = layers[idx];
    if (target?.hidden && !window.confirm(`Remove hidden layer "${target.name}" from the stack?`)) {
      return;
    }
    setLayers(prev => prev.filter((_, i) => i !== idx));
  };

  const resetHiddenConfig = () => {
    if (!window.confirm('Reset the entire config stack to @Standard?')) return;
    applyBuiltin('Standard', false);
  };

  const handleImportPreset = (stack = false, saveToLibrary = true) => {
    setImportStatus('');
    const raw = importInput.trim();
    if (!raw) return;
    try {
      let importedGen: ConfigGenerator;
      let detectedName = '';
      let detectedDesc: string | undefined;
      let detectedSection: string | undefined;
      let detectedCond: string | undefined;
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.config) {
          const m = ModuleGenerator.fromJson(parsed);
          importedGen = m.config ? cloneGenerator(m.config) : new ConfigGenerator();
          detectedName = m.title || '';
          detectedDesc = m.description ?? undefined;
          detectedSection = m.section ?? undefined;
          detectedCond = m.condition ?? undefined;
        } else {
          importedGen = ConfigGenerator.fromJson(parsed);
        }
      } else {
        const hashPart = raw.startsWith('mod:')
          ? raw
          : (raw.includes('#') ? raw.slice(raw.indexOf('#')) : `#cfg=${raw}`);
        const dec = decodeGeneratorFromHash(hashPart);
        if (!dec.gen) throw new Error('No #cfg=, #mod=, mod:..., or #flags= found in input');
        importedGen = dec.gen;
        if (dec.name) detectedName = dec.name;
        if (dec.mod) {
          detectedDesc = dec.mod.description ?? undefined;
          detectedSection = dec.mod.section ?? undefined;
          detectedCond = dec.mod.condition ?? undefined;
        }
      }
      const hash = configVerificationHash(importedGen);
      let name = detectedName || `Imported ${hash.slice(0, 4)}`;
      const section = detectedSection || detectSingleSection(importedGen);
      const isModule = stack || Boolean(section) || Boolean(detectedCond);
      const savedId = `${name}-${hash}`;
      let collisionWarn = '';
      if (saveToLibrary) {
        const saved: SavedPreset = {
          id: savedId,
          name,
          description: detectedDesc,
          section,
          isModule,
          binary: bytesToBase64Url(importedGen.toBinary()),
          hash,
          hidden: Boolean(importedGen.hideConfig),
          createdByMe: false,
          addedAt: Date.now(),
        };
        const updatedList = saveCommunityPreset(saved);
        setSavedPresets(updatedList);
        const stored = updatedList.find(p => p.id === saved.id);
        if (stored && stored.name !== name) {
          name = stored.name;
          collisionWarn = ' (name disambiguated with hash)';
        }
        if (isModule) {
          pinModule(`saved:${saved.id}`);
        } else {
          pinPreset(`saved:${saved.id}`);
        }
      }
      const layer: PresetLayer = {
        id: `import-${hash}-${Date.now()}`,
        moduleId: saveToLibrary ? `saved:${savedId}` : undefined,
        name,
        description: detectedDesc,
        section,
        condition: detectedCond,
        gen: importedGen,
        hidden: Boolean(importedGen.hideConfig),
        hash,
        isBase: !stack,
      };
      if (stack) {
        setLayers(prev => [...prev, layer]);
      } else {
        setLayers([layer]);
        clearSeedOverrides();
      }
      setImportInput('');
      setImportStatus(
        `${saveToLibrary ? (stack ? 'Saved & stacked' : 'Saved & loaded') : (stack ? 'Stacked once' : 'Loaded once')}: "${name}"${collisionWarn}`,
      );
    } catch (e: any) {
      setImportStatus(`Import error: ${e?.message || e}`);
    }
  };

  const renderSection = (key: SectionKey, title: string, isOptions = false) => {
    const desc = getSectionDescriptor(key);
    const obj = getSectionObj(gen, key);
    const localObj = getSectionObj(localOverrides, key);
    const implFields = listEditableFields(desc, false);
    const allFields = listEditableFields(desc, true);
    const unimplFields = allFields.filter(f => f.options.unimplemented);

    const getResolvedDefault = (f: FieldInfo<any, any>): unknown => {
      const grp = f.group;
      if (grp != null) {
        const [groupFieldId, groupVal] = grp;
        const parentField = desc.fieldsById.get(groupFieldId);
        if (parentField) {
          const parentVal = obj[parentField.name] !== undefined
            ? obj[parentField.name]
            : getFieldDefault(parentField);
          if (parentVal === true) {
            return groupVal;
          }
        }
      }
      return undefined;
    };

    const renderSingleField = (f: FieldInfo<any, any>, depState: ReturnType<typeof evaluateFieldDep>) => {
      const fKey = `${key}.${f.name}`;
      const isFieldHidden = !isOptions && hiddenFields.has(fKey);
      const lockable = LOCKABLE_OPTION_SECTIONS.has(key);
      const locked = lockable && isFieldLockedInGen(gen, key, f.name);
      const lockedByBase = lockable && isFieldLockedInGen(baseMerged.merged, key, f.name);
      const control = (
        <FieldControl
          key={f.name}
          domId={`field-${fKey}`}
          field={f}
          value={obj[f.name]}
          resolvedDefault={getResolvedDefault(f)}
          isHiddenValue={isFieldHidden}
          hasLocalOverride={localObj[f.name] !== undefined}
          sourceLabel={locked ? (lockedByBase ? 'locked by preset' : 'locked in seed') : fieldSource.get(fKey)}
          isDependent={depState.isDependent}
          dependentHint={depState.hint}
          highlighted={highlightField === fKey}
          onChange={v => setFieldValue(key, f.name, v)}
          onHover={setHoveredDoc}
        />
      );
      if (!lockable) return control;
      return (
        <div key={f.name} style="display:flex; align-items:flex-start; gap:6px;">
          <div style="flex:1; min-width:0;">{control}</div>
          <button
            type="button"
            disabled={lockedByBase}
            onClick={() => toggleFieldLock(key, f.name)}
            title={
              lockedByBase
                ? 'Locked into seed by active preset/module'
                : locked
                  ? 'Locked into seed (affects seed & CRC). Click to make optional.'
                  : 'Optional personal preference (does not affect seed). Click to lock into seed.'
            }
            style="margin-top:4px; padding:2px 6px; font-size:12px;"
          >
            {locked ? '🔒' : '🔓'}
          </button>
        </div>
      );
    };

    // Group each parent field with any visible dependent child fields so sub-options
    // always render directly beneath their parent in the same column cell.
    const renderGroupedFields = (list: FieldInfo<any, any>[]) => {
      const deps = FIELD_DEPS[key] || {};
      const byName = new Map(list.map(f => [f.name, f]));
      const childrenOf = new Map<string, FieldInfo<any, any>[]>();
      const topLevel: FieldInfo<any, any>[] = [];

      for (const f of list) {
        const dep = deps[f.name];
        if (dep && byName.has(dep.parent)) {
          const arr = childrenOf.get(dep.parent) || [];
          arr.push(f);
          childrenOf.set(dep.parent, arr);
        } else {
          topLevel.push(f);
        }
      }

      return topLevel.map(parent => {
        const pDep = evaluateFieldDep(key, parent.name, obj, desc, hiddenFields);
        if (!pDep.visible) return null;
        // If this field's declared parent is not in the same visible list (e.g. parent is WIP or implemented),
        // don't render an orphaned `└` arrow — just show a subtle condition hint if applicable.
        const parentDep = deps[parent.name];
        const effectiveParentDep = parentDep
          ? {...pDep, isDependent: false, hint: pDep.hint || parentDep.hint}
          : pDep;
        const declaredKids = childrenOf.get(parent.name) || [];
        const hasWideChild = declaredKids.some(c => c.isRepeated() || c.isMap());
        const kids = declaredKids
          .map(c => ({f: c, dep: evaluateFieldDep(key, c.name, obj, desc, hiddenFields)}))
          .filter(x => x.dep.visible);
        if (kids.length === 0 && !hasWideChild) {
          return renderSingleField(parent, effectiveParentDep);
        }
        return (
          <div key={parent.name} class={hasWideChild ? 'field-group wide-row' : 'field-group'}>
            {renderSingleField(parent, effectiveParentDep)}
            {kids.map(x => renderSingleField(x.f, x.dep))}
          </div>
        );
      });
    };

    const sectionBuiltinMods = builtinModules.filter(m => m.section === key);
    const sectionSavedMods = savedPresets.filter(p => p.section === key);

    return (
      <div>
        <h2>
          <span>{title}</span>
          <span style="display:flex; align-items:center; gap:10px;">
            {isOptions && <span class="muted">Cosmetic / QoL (does not affect seed)</span>}
            {!isOptions && isHidden && (
              <span class="hidden-field-pill">🔒 Partial Hidden Mode (override any field below)</span>
            )}
            {unimplFields.length > 0 && (
              <label class="muted" style="cursor:pointer; display:flex; align-items:center;">
                <input
                  type="checkbox"
                  checked={showUnimplemented}
                  onChange={(e: any) => setShowUnimplemented(Boolean(e.currentTarget.checked))}
                />
                <span>Show WIP ({unimplFields.length})</span>
              </label>
            )}
          </span>
        </h2>
        {(sectionBuiltinMods.length > 0 || sectionSavedMods.length > 0) && (
          <div class="section-modules-bar">
            <span class="muted">Modules:</span>
            {[
              ...sectionBuiltinMods.map(m => ({
                key: m.id,
                modKey: m.id,
                name: m.name,
                desc: m.description,
                hidden: false,
                toggle: () => toggleBuiltinModule(m.id),
                make: () => makeBuiltinModuleLayer(m.id),
              })),
              ...sectionSavedMods.map(p => ({
                key: p.id,
                modKey: `saved:${p.id}`,
                name: p.name,
                desc: p.description || `Community module (${p.name})`,
                hidden: p.hidden,
                toggle: () => toggleSavedModule(p),
                make: () => makeSavedModuleLayer(p),
              })),
            ].map(item => {
              const activeIdx = layers.findIndex(l => l.moduleId === item.modKey);
              const activeLayer = activeIdx >= 0 ? layers[activeIdx] : undefined;
              const hasCond = Boolean(activeLayer?.condition);
              return (
                <div
                  key={item.key}
                  class={`mod-chip${activeLayer ? (hasCond ? ' active-rand' : ' active') : ''}`}
                  title={item.desc}
                >
                  <button
                    type="button"
                    class="mod-chip-main"
                    onClick={item.toggle}
                  >
                    {activeLayer ? '☑ ' : '☐ '}{item.name}{item.hidden ? ' 🔒' : ''}
                  </button>
                  {hasCond && activeLayer ? (
                    <span class="mod-cond-box">
                      <input
                        type="text"
                        size={7}
                        class="cond-inline-input"
                        title="Module condition (=? means 50%, or e.g. =33%, =chaos)"
                        value={'=' + activeLayer.condition}
                        onClick={(e: any) => e.stopPropagation()}
                        onInput={(e: any) => {
                          const raw = String(e.currentTarget.value).trim();
                          const stripped = raw.startsWith('=') ? raw.slice(1) : raw;
                          setLayerCondition(activeIdx, stripped);
                        }}
                      />
                      <button
                        type="button"
                        class="mod-cond-clear"
                        title="Remove condition (keep module always ON)"
                        onClick={(e: any) => {
                          e.stopPropagation();
                          setLayerCondition(activeIdx, '');
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      class="mod-chip-q"
                      title="Enable conditionally (=?, 50% chance, or enter any expression)"
                      onClick={(e: any) => {
                        e.stopPropagation();
                        toggleModuleCondition(item.modKey, item.make);
                      }}
                    >
                      ?
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {(() => {
          const groups = SECTION_GROUPS[key];
          if (!groups) {
            return (
              <div class="field-list">
                {renderGroupedFields(implFields)}
              </div>
            );
          }
          const byName = new Map(implFields.map(f => [f.name, f]));
          const used = new Set<string>();
          const sections: Array<{title: string; fields: FieldInfo<any, any>[]}> = [];
          for (const g of groups) {
            const list: FieldInfo<any, any>[] = [];
            for (const name of g.fields) {
              const f = byName.get(name);
              if (f && !used.has(name)) {
                used.add(name);
                list.push(f);
              }
            }
            if (list.length > 0) sections.push({title: g.title, fields: list});
          }
          const remaining = implFields.filter(f => !used.has(f.name));
          if (remaining.length > 0) {
            sections.push({title: 'Other', fields: remaining});
          }
          return sections.map(sec => (
            <div class="field-subgroup" key={sec.title}>
              <h4 class="subgroup-title">{sec.title}</h4>
              <div class="field-list">
                {renderGroupedFields(sec.fields)}
              </div>
            </div>
          ));
        })()}
        {key === 'fun' && (() => {
          const pinnedSet = new Set(pinnedSprites);
          const pinnedList = sprites.filter(sp => pinnedSet.has(sp.id));
          const activeSp = sprites.find(sp => sp.id === selectedSprite);
          const spritesPinsModified =
            pinnedSprites.length !== DEFAULT_PINNED_SPRITES.length ||
            pinnedSprites.some((x, i) => x !== DEFAULT_PINNED_SPRITES[i]);
          const selectSprite = (id: string) => {
            setSelectedSprite(id);
            setSpriteRenameInput('');
            window.localStorage.setItem('simea-replacement', id);
          };
          const togglePinSprite = (id: string) => {
            const next = pinnedSet.has(id)
              ? pinnedSprites.filter(x => x !== id)
              : [...pinnedSprites, id];
            setPinnedSprites(savePinnedSprites(next));
          };
          return (
            <>
              <div style="margin-top: 16px;">
                <div class="row" style="justify-content:space-between; align-items:center;">
                  <h3 style="margin:0;">Player Sprite</h3>
                  {spritesPinsModified && (
                    <button
                      type="button"
                      class="mini"
                      onClick={() => setPinnedSprites(savePinnedSprites([...DEFAULT_PINNED_SPRITES]))}
                    >
                      ↺ Reset Pins
                    </button>
                  )}
                </div>
                <div class="panel" style="margin-top:6px; display:flex; flex-direction:column; gap:10px;">
                  <div class="row" style="flex-wrap:wrap; gap:8px; align-items:center;">
                    <span class="muted">Select Sprite:</span>
                    <SearchableSelect
                      value={selectedSprite}
                      options={sprites.map(sp => ({
                        value: sp.id,
                        label: sp.name,
                        sublabel: sp.assetId ? 'custom' : 'built-in',
                      }))}
                      onChange={selectSprite}
                      minWidth={210}
                    />
                    {activeSp && (
                      <button
                        type="button"
                        class="mini"
                        onClick={() => togglePinSprite(activeSp.id)}
                        title={pinnedSet.has(activeSp.id) ? 'Unpin from favorites' : 'Pin to favorites'}
                      >
                        {pinnedSet.has(activeSp.id) ? '★ Pinned' : '☆ Pin'}
                      </button>
                    )}
                    {activeSp?.assetId && (
                      <>
                        <input
                          type="text"
                          size={16}
                          placeholder="Rename sprite..."
                          value={spriteRenameInput}
                          onInput={(e: any) => setSpriteRenameInput(String(e.currentTarget.value))}
                        />
                        <button
                          type="button"
                          class="mini"
                          disabled={!spriteRenameInput.trim()}
                          onClick={async () => {
                            const updated = await renameSpriteAsset(activeSp.assetId!, spriteRenameInput);
                            if (updated) {
                              await reloadAssets();
                              selectSprite(updated.name);
                            }
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          class="mini danger"
                          title="Delete custom sprite"
                          onClick={async () => {
                            await deleteSpriteAsset(activeSp.assetId!);
                            setPinnedSprites(savePinnedSprites(pinnedSprites.filter(x => x !== activeSp.id)));
                            selectSprite('Simea');
                            await reloadAssets();
                          }}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>

                  {pinnedList.length > 0 && (
                    <div class="sprite-grid">
                      {pinnedList.map(sp => (
                        <div
                          key={sp.id}
                          class={selectedSprite === sp.id ? 'sprite-card active' : 'sprite-card'}
                          onClick={() => selectSprite(sp.id)}
                        >
                          {sp.thumb && <img src={sp.thumb} alt={sp.name} />}
                          <span>{sp.name}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div class="row">
                    <label class="muted">
                      Upload custom <code>.nss</code>:{' '}
                      <input
                        type="file"
                        accept=".nss"
                        onChange={(e: any) => {
                          const f = e.currentTarget.files?.[0];
                          if (f) handleSpriteUpload(f);
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div style="margin-top: 16px;">
                <div class="row" style="justify-content:space-between; align-items:center;">
                  <h3 style="margin:0;">Custom Music</h3>
                  <button type="button" class="mini" onClick={() => setTab('music')}>
                    Manage Music Library &amp; Pools →
                  </button>
                </div>
                <div class="panel" style="margin-top:6px; display:flex; flex-direction:column; gap:10px;">
                  <div class="row" style="flex-wrap:wrap; gap:12px; align-items:center;">
                    <label style="cursor:pointer; display:flex; align-items:center;">
                      <input
                        type="checkbox"
                        checked={musicPrefs.enabled}
                        onChange={(e: any) => updateMusicPrefs({...musicPrefs, enabled: Boolean(e.currentTarget.checked)})}
                      />
                      <span><strong>Enable Custom Music Engine</strong></span>
                    </label>
                    <span class="muted">Pool:</span>
                    <SearchableSelect
                      value={musicPrefs.activePoolId || ''}
                      options={[
                        {
                          value: '',
                          label: `All Enabled Tracks (${musicTracks.filter(t => t.enabled).length}/${musicTracks.length})`,
                        },
                        ...musicPools.map(p => ({
                          value: p.id,
                          label: p.name,
                          sublabel: `${p.entries.length} tracks`,
                        })),
                      ]}
                      onChange={v => updateMusicPrefs({...musicPrefs, activePoolId: v || null})}
                      minWidth={230}
                    />
                    <span class="muted">(Tracklist appears in Spoiler Log)</span>
                  </div>
                  <div class="row" style="flex-wrap:wrap; gap:12px;">
                    <label style="cursor:pointer; display:flex; align-items:center;">
                      <input
                        type="checkbox"
                        checked={musicPrefs.includeBuiltin}
                        onChange={(e: any) => updateMusicPrefs({...musicPrefs, includeBuiltin: Boolean(e.currentTarget.checked)})}
                      />
                      <span>Include Built-in Tracks</span>
                    </label>
                    <label style="cursor:pointer; display:flex; align-items:center;">
                      <input
                        type="checkbox"
                        checked={musicPrefs.includeDiverse}
                        onChange={(e: any) => updateMusicPrefs({...musicPrefs, includeDiverse: Boolean(e.currentTarget.checked)})}
                      />
                      <span>Include Diverse</span>
                    </label>
                    <label style="cursor:pointer; display:flex; align-items:center;">
                      <input
                        type="checkbox"
                        checked={musicPrefs.includeUnsafe}
                        onChange={(e: any) => updateMusicPrefs({...musicPrefs, includeUnsafe: Boolean(e.currentTarget.checked)})}
                      />
                      <span>Include Unsafe</span>
                    </label>
                    <label style="cursor:pointer; display:flex; align-items:center;">
                      <input
                        type="checkbox"
                        checked={musicPrefs.randomizeShyron}
                        onChange={(e: any) => updateMusicPrefs({...musicPrefs, randomizeShyron: Boolean(e.currentTarget.checked)})}
                      />
                      <span>Randomize Shyron (as one town)</span>
                    </label>
                  </div>
                </div>
              </div>
            </>
          );
        })()}
        {showUnimplemented && unimplFields.length > 0 && (
          <>
            <h3>Unimplemented / Work In Progress ({unimplFields.length})</h3>
            <p class="muted" style="margin-top:0;">
              These options exist in <code>config.proto</code> but are not yet wired into the shuffle passes.
            </p>
            <div class="field-list">
              {renderGroupedFields(unimplFields)}
            </div>
          </>
        )}
      </div>
    );
  };

  const renderPlay = () => (
    <div>
      <h2>
        <span>Play / Generate ROM</span>
        <span class="muted">{headerLabel}</span>
      </h2>

      {isHidden && (
        <div class="panel hidden-banner">
          <div class="row" style="justify-content: space-between; margin: 0;">
            <span>🔒 Hidden Preset Active: <strong>{headerLabel}</strong></span>
            <button class="danger mini" onClick={resetHiddenConfig}>Reset Config</button>
          </div>
        </div>
      )}

      <div class="panel">
        <div class="row">
          <span>ROM File:</span>
          <input
            type="file"
            accept=".nes"
            onChange={(e: any) => {
              const f = e.currentTarget.files?.[0];
              if (f) handleRomFile(f);
            }}
          />
          {rom && <span class="ok">Loaded: {rom.name} ({rom.bytes.length} B)</span>}
        </div>
        {romWarn && <div class="warn">{romWarn}</div>}

        <div class="row">
          <span>Archipelago (.apcrys, optional):</span>
          <input
            type="file"
            accept=".apcrys"
            onChange={(e: any) => {
              const f = e.currentTarget.files?.[0];
              if (f) handleApPatchFile(f);
            }}
          />
          {apPatch && (
            <>
              <span class="ok">
                AP: {apPatch.name} (Seed: {apPatch.seed}, Flags: {String(apPatch.flags)})
              </span>
              <button type="button" class="mini danger" onClick={() => { setApPatch(null); setApError(''); }}>
                ✕ Clear
              </button>
            </>
          )}
        </div>
        {apError && <div class="warn">{apError}</div>}

        {!apPatch && (
          <div class="row">
            <span>Seed:</span>
            <input
              type="text"
              size={16}
              value={seed}
              onInput={(e: any) => setSeed(e.currentTarget.value)}
            />
            <button type="button" onClick={() => setSeed(randomHexSeed())}>New Seed</button>
            <label style="cursor:pointer; display:flex; align-items:center;">
              <input
                type="checkbox"
                checked={race}
                onChange={(e: any) => setRace(Boolean(e.currentTarget.checked))}
              />
              <span>Race Mode (no spoiler)</span>
            </label>
          </div>
        )}

        <div class="row" style="margin-top: 10px;">
          <button
            type="button"
            class="primary"
            disabled={busy || !rom}
            onClick={() => runShuffle(true)}
          >
            {busy ? 'Working...' : 'Generate ROM'}
          </button>
          <button
            type="button"
            disabled={busy || !rom || race}
            onClick={() => runShuffle(false)}
          >
            Spoiler Only
          </button>
          <button
            type="button"
            onClick={() => {
              const url = encodeGeneratorUrl(gen, {name: presetName, seed});
              window.history.replaceState(null, '', url);
              navigator.clipboard?.writeText(url);
              setStatusMsg('Permalink copied to clipboard!');
            }}
          >
            Copy Permalink
          </button>
        </div>

        {busy && (
          <div class="progress-bar">
            <div
              class="fill"
              style={{width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`}}
            />
          </div>
        )}
        {statusMsg && <div class="ok">{statusMsg}</div>}
        {errorMsg && <div class="warn">{errorMsg}</div>}
        {lastCrc && (
          <div class="muted" style="margin-top: 6px;">
            Config Hash: {verifyHash} · Output ROM CRC32: {lastCrc}
          </div>
        )}
      </div>

      <SpoilerView spoiler={spoiler} race={race} />
    </div>
  );

  const renderPresets = () => {
    const savedBasePresets = savedPresets.filter(p => !p.isModule);
    const pinnedSet = new Set(pinnedPresets);
    const currentBaseId = layers[0]?.isBase ? layers[0].moduleId : undefined;

    type PinnedCard = {
      key: string;
      name: string;
      desc: string;
      hidden?: boolean;
      isActive: boolean;
      load: (keepMods: boolean) => void;
    };

    const pinnedCards: PinnedCard[] = [];
    for (const key of pinnedPresets) {
      if (key.startsWith('builtin:')) {
        const id = key.slice(8);
        const b = builtins.find(x => x.id === id);
        if (!b) continue;
        pinnedCards.push({
          key,
          name: b.name,
          desc: b.description || b.flagString,
          isActive: currentBaseId === `preset:${b.id}`,
          load: keep => applyBuiltin(b.id, keep),
        });
      } else if (key.startsWith('saved:')) {
        const id = key.slice(6);
        const p = savedBasePresets.find(x => x.id === id);
        if (!p) continue;
        pinnedCards.push({
          key,
          name: p.name,
          desc: p.description || (p.hidden ? 'Hidden community preset.' : 'Imported community preset.'),
          hidden: p.hidden,
          isActive: currentBaseId === `saved:${p.id}`,
          load: keep => applySaved(p, keep),
        });
      }
    }

    const unpinnedBuiltins = builtins.filter(b => !pinnedSet.has(`builtin:${b.id}`));
    const unpinnedSaved = savedBasePresets.filter(p => !pinnedSet.has(`saved:${p.id}`));
    const allDropdownKeys = [
      ...unpinnedBuiltins.map(b => `builtin:${b.id}`),
      ...unpinnedSaved.map(p => `saved:${p.id}`),
    ];
    const selectedArchive = allDropdownKeys.includes(archivePresetId)
      ? archivePresetId
      : (allDropdownKeys[0] || '');

    const selectedArchiveDesc = (() => {
      if (!selectedArchive) return '';
      if (selectedArchive.startsWith('builtin:')) {
        const b = builtins.find(x => x.id === selectedArchive.slice(8));
        return b?.description || b?.flagString || '';
      }
      if (selectedArchive.startsWith('saved:')) {
        const p = savedBasePresets.find(x => x.id === selectedArchive.slice(6));
        return p?.description || (p?.hidden ? 'Hidden community preset.' : 'Imported community preset.');
      }
      return '';
    })();

    const loadSelectedArchive = (keepModsAndLocal: boolean) => {
      if (!selectedArchive) return;
      if (selectedArchive.startsWith('builtin:')) {
        applyBuiltin(selectedArchive.slice(8), keepModsAndLocal);
      } else if (selectedArchive.startsWith('saved:')) {
        const sp = savedBasePresets.find(p => p.id === selectedArchive.slice(6));
        if (sp) applySaved(sp, keepModsAndLocal);
      }
    };

    return (
      <div>
        <h2>
          <span>Presets</span>
          <span style="display:inline-flex;align-items:center;gap:8px;">
            {!isDefaultPinnedPresets && (
              <button
                type="button"
                class="mini"
                title="Restore default pinned presets (Casual, Basic, Standard, Advanced, Mystery)"
                onClick={resetPinnedPresets}
              >
                ↺ Reset Pins
              </button>
            )}
            <span class="muted" title={`Verification hash: ${verifyHash}`}>{headerLabel}</span>
          </span>
        </h2>

        <div class="preset-row-4">
          {pinnedCards.map(c => (
            <div
              key={c.key}
              class={c.isActive ? 'preset-card active' : 'preset-card'}
              onClick={() => c.load(false)}
              title="Click to load preset (resets modules & local edits)"
            >
              <div class="preset-card-head">
                <span class="preset-name">{c.name}{c.hidden ? ' 🔒' : ''}</span>
                <span class="preset-card-tools">
                  {!c.isActive && (
                    <button
                      type="button"
                      class="mini icon-btn"
                      title="Swap base preset only (keep active modules & local edits)"
                      onClick={(e: any) => {
                        e.stopPropagation();
                        c.load(true);
                      }}
                    >
                      ⇄
                    </button>
                  )}
                  {pinnedCards.length > 1 && (
                    <button
                      type="button"
                      class="mini icon-btn"
                      title="Unpin card back into More / Imported dropdown"
                      onClick={(e: any) => {
                        e.stopPropagation();
                        unpinPreset(c.key);
                      }}
                    >
                      ✕
                    </button>
                  )}
                </span>
              </div>
              <div class="preset-desc">{c.desc}</div>
            </div>
          ))}
        </div>

        {allDropdownKeys.length > 0 && (
          <div class="panel" style="margin-top:10px;">
            <div class="row" style="margin:0;">
              <span class="muted">More / Imported:</span>
              <SearchableSelect
                value={selectedArchive}
                options={[
                  ...unpinnedBuiltins.map(b => ({value: `builtin:${b.id}`, label: b.name, sublabel: 'built-in'})),
                  ...unpinnedSaved.map(p => ({value: `saved:${p.id}`, label: `${p.name}${p.hidden ? ' 🔒' : ''}`, sublabel: 'imported'})),
                ]}
                onChange={v => setArchivePresetId(v)}
                minWidth={220}
              />
              <button type="button" class="mini primary" onClick={() => loadSelectedArchive(false)}>
                Load
              </button>
              <button
                type="button"
                class="mini"
                title="Swap base preset only (keep active modules & local edits)"
                onClick={() => loadSelectedArchive(true)}
              >
                ⇄ Swap Base
              </button>
              <button
                type="button"
                class="mini"
                title="Pin this preset onto your grid above"
                onClick={() => pinPreset(selectedArchive)}
              >
                + Pin
              </button>
              {selectedArchive.startsWith('saved:') && (
                <button
                  type="button"
                  class="danger mini"
                  title="Permanently delete this imported preset"
                  onClick={() => {
                    const id = selectedArchive.slice(6);
                    setSavedPresets(deleteCommunityPreset(id));
                    setArchivePresetId('');
                  }}
                >
                  Trash
                </button>
              )}
            </div>
            {selectedArchiveDesc && (
              <div class="muted" style="margin-top:6px;">{selectedArchiveDesc}</div>
            )}
          </div>
        )}

        <h3>Save & Share Current Preset</h3>
        <div class="panel">
          <div class="row">
            <input
              type="text"
              placeholder="Preset name..."
              value={shareName}
              onInput={(e: any) => setShareName(e.currentTarget.value)}
            />
            <input
              type="text"
              size={28}
              placeholder="Optional description..."
              value={shareDesc}
              onInput={(e: any) => setShareDesc(e.currentTarget.value)}
            />
            <label style="cursor:pointer; display:flex; align-items:center;" title="Importers cannot see hidden flags; you can still inspect & edit presets you save locally.">
              <input
                type="checkbox"
                checked={shareHidden}
                onChange={(e: any) => setShareHidden(Boolean(e.currentTarget.checked))}
              />
              <span>Hide flags</span>
            </label>
          </div>
          <div class="row">
            <button
              type="button"
              class="primary"
              onClick={() => saveCurrentLocally(false)}
            >
              Save Preset
            </button>
            <button
              type="button"
              onClick={() => {
                const url = encodeGeneratorUrl(attachBundledModules(gen, layers), {
                  name: shareName || presetName,
                  hide: shareHidden,
                });
                setShareOut(url);
                navigator.clipboard?.writeText(url);
              }}
            >
              Create Share URL
            </button>
            <button
              type="button"
              onClick={() => {
                const container = makeModuleContainer({
                  name: shareName || presetName,
                  description: shareDesc || undefined,
                  gen: attachBundledModules(gen, layers),
                  hide: shareHidden,
                });
                setShareOut(JSON.stringify(container.toJson(), null, 2));
              }}
            >
              Export JSON
            </button>
          </div>
          {shareOut && <textarea rows={3} style="width:100%;" readOnly value={shareOut} />}
        </div>

        <h3>Import Preset</h3>
        <div class="panel">
          <textarea
            rows={2}
            style="width:100%;"
            placeholder="Paste a share URL (#cfg=...), or Preset JSON (name & description embedded)..."
            value={importInput}
            onInput={(e: any) => setImportInput(e.currentTarget.value)}
          />
          <div class="row" style="margin-top:6px;">
            <button type="button" class="primary" onClick={() => handleImportPreset(false, true)}>
              Import & Save
            </button>
            <button type="button" onClick={() => handleImportPreset(false, false)}>
              Load Once
            </button>
            {importStatus && <span class="ok">{importStatus}</span>}
          </div>
        </div>

        <BundlePanel
          currentGen={attachBundledModules(gen, layers)}
          currentName={shareName || presetName}
          currentSeed={seed}
          musicPools={musicPools}
          customSprites={customSprites}
          onApplyImportedConfig={(importedGen, name, importedSeed, hidden) => {
            const layer: PresetLayer = {
              id: `bundle-${Date.now()}`,
              name,
              gen: importedGen,
              hidden: Boolean(hidden || importedGen.hideConfig),
              hash: configVerificationHash(importedGen),
              baseFlags: '@Standard',
              isBase: true,
            };
            setLayers([layer]);
            clearSeedOverrides();
            if (importedSeed) setSeed(importedSeed);
          }}
          onApplyImportedOptions={(opts, mode: ImportedOptionsMode) => {
            setLocalOverrides(prev => {
              const next = cloneGenerator(prev);
              next.options = Config.OptionsGenerator.fromBinary(opts.toBinary());
              if (mode === 'save') saveUserOptions(next.options);
              return next;
            });
          }}
          onAssetsChanged={async (activatePoolId, selectSpriteName) => {
            await reloadAssets();
            if (activatePoolId) {
              updateMusicPrefs({
                ...musicPrefs,
                enabled: true,
                activePoolId: activatePoolId,
              });
            }
            if (selectSpriteName) {
              setSelectedSprite(selectSpriteName);
              window.localStorage.setItem('simea-replacement', selectSpriteName);
            }
          }}
        />
      </div>
    );
  };

  const renderModules = () => {
    const savedModules = savedPresets.filter(p => p.isModule);
    const nonBaseLayers = layers.filter(l => !l.isBase);
    const moduleOnlyGen = mergePresetLayers(nonBaseLayers, localOverrides).merged;

    return (
      <div>
        <h2>
          <span>Modules & Stacking</span>
          <span class="muted">{nonBaseLayers.length} active module(s) · {localCount} local</span>
        </h2>

        <h3>Active Stack</h3>
        <div class="panel">
          <div class="layer-stack">
            {layers.map((l, idx) => {
              const isPinnedBase = Boolean(l.isBase && idx === 0);
              const condOpen = Boolean(openCondLayerIds[l.id] || l.condition);
              return (
                <div
                  key={l.id}
                  class={`layer-row${l.hidden ? ' hidden' : ''}${isPinnedBase ? ' base-layer' : ''}${overLayerIdx === idx && dragLayerIdx !== idx ? ' drag-over' : ''}`}
                  draggable={!isPinnedBase}
                  onDragStart={(e: any) => {
                    if (isPinnedBase) return;
                    setDragLayerIdx(idx);
                    e.dataTransfer?.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e: any) => {
                    if (isPinnedBase) return;
                    e.preventDefault();
                    if (overLayerIdx !== idx) setOverLayerIdx(idx);
                  }}
                  onDrop={(e: any) => {
                    if (isPinnedBase) return;
                    e.preventDefault();
                    if (dragLayerIdx != null) reorderLayer(dragLayerIdx, idx);
                    setDragLayerIdx(null);
                    setOverLayerIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragLayerIdx(null);
                    setOverLayerIdx(null);
                  }}
                >
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    {isPinnedBase
                      ? <span class="base-badge">BASE</span>
                      : <span class="drag-handle" title="Drag to reorder modules">≡</span>}
                    <strong>{l.name}</strong>
                    {l.hidden && <span class="hidden-field-pill">🔒 HIDDEN</span>}
                    {!isPinnedBase && condOpen && (
                      <label style="display:inline-flex; align-items:center; gap:4px;" title="Condition expression (e.g. 33%, chaos, or rand()<0.5)">
                        <span class="muted">if:</span>
                        <input
                          type="text"
                          size={14}
                          placeholder="e.g. 33% or chaos"
                          value={l.condition || ''}
                          onClick={(e: any) => e.stopPropagation()}
                          onInput={(e: any) => setLayerCondition(idx, String(e.currentTarget.value))}
                        />
                      </label>
                    )}
                  </div>
                  <div style="display:flex; align-items:center; gap:2px;">
                    {!isPinnedBase && (
                      <button
                        type="button"
                        class={l.condition ? 'mini active-rand' : 'mini'}
                        title="Toggle conditional probability or script expression (e.g. 33% or chaos)"
                        onClick={() => {
                          if (condOpen && !l.condition) {
                            setOpenCondLayerIds(prev => ({...prev, [l.id]: false}));
                          } else if (l.condition) {
                            setLayerCondition(idx, '');
                            setOpenCondLayerIds(prev => ({...prev, [l.id]: false}));
                          } else {
                            setOpenCondLayerIds(prev => ({...prev, [l.id]: true}));
                          }
                        }}
                      >
                        ?
                      </button>
                    )}
                    {!isPinnedBase && (
                      <button
                        type="button"
                        class="danger mini"
                        title="Remove module from stack"
                        onClick={() => removeLayer(idx)}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {localCount > 0 && (
            <div class="row" style="margin-top:8px; justify-content:space-between;">
              <span class="muted">{localCount} local override(s) sitting on top of the stack.</span>
              <button
                type="button"
                class="mini"
                onClick={() => clearSeedOverrides()}
              >
                Clear Local Edits
              </button>
            </div>
          )}
        </div>

        {(() => {
          const pinnedModSet = new Set(pinnedModules);
          type PinnedModCard = {
            key: string;
            name: string;
            desc: string;
            section?: string;
            hidden?: boolean;
            createdByMe?: boolean;
            active: boolean;
            toggle: () => void;
          };
          const pinnedModCards: PinnedModCard[] = [];
          for (const key of pinnedModules) {
            if (key.startsWith('builtin:')) {
              const id = key.slice(8);
              const m = builtinModules.find(x => x.id === id);
              if (!m) continue;
              pinnedModCards.push({
                key,
                name: m.name,
                desc: m.description,
                section: m.section,
                active: isModuleActive(m.id),
                toggle: () => toggleBuiltinModule(m.id),
              });
            } else if (key.startsWith('saved:')) {
              const id = key.slice(6);
              const p = savedModules.find(x => x.id === id);
              if (!p) continue;
              pinnedModCards.push({
                key,
                name: p.name,
                desc: p.description || '',
                section: p.section,
                hidden: p.hidden,
                createdByMe: p.createdByMe,
                active: isModuleActive(`saved:${p.id}`),
                toggle: () => toggleSavedModule(p),
              });
            }
          }
          const unpinnedBuiltinMods = builtinModules.filter(m => !pinnedModSet.has(`builtin:${m.id}`));
          const unpinnedSavedMods = savedModules.filter(p => !pinnedModSet.has(`saved:${p.id}`));
          const allModDropdownKeys = [
            ...unpinnedBuiltinMods.map(m => `builtin:${m.id}`),
            ...unpinnedSavedMods.map(p => `saved:${p.id}`),
          ];
          const selectedModKey = allModDropdownKeys.includes(archiveModuleId)
            ? archiveModuleId
            : (allModDropdownKeys[0] || '');

          const selectedModDesc = (() => {
            if (!selectedModKey) return '';
            if (selectedModKey.startsWith('builtin:')) {
              return builtinModules.find(m => m.id === selectedModKey.slice(8))?.description || '';
            }
            if (selectedModKey.startsWith('saved:')) {
              const p = savedModules.find(x => x.id === selectedModKey.slice(6));
              return p?.description || (p?.hidden ? (p.createdByMe ? 'Your hidden module (visible to you, hidden to importers).' : 'Hidden community module.') : 'Saved module.');
            }
            return '';
          })();

          const toggleSelectedMod = () => {
            if (!selectedModKey) return;
            if (selectedModKey.startsWith('builtin:')) {
              toggleBuiltinModule(selectedModKey.slice(8));
            } else if (selectedModKey.startsWith('saved:')) {
              const p = savedModules.find(x => x.id === selectedModKey.slice(6));
              if (p) toggleSavedModule(p);
            }
          };

          const isSelectedModActive = selectedModKey.startsWith('builtin:')
            ? isModuleActive(selectedModKey.slice(8))
            : selectedModKey.startsWith('saved:')
              ? isModuleActive(selectedModKey)
              : false;

          return (
            <>
              <h3 style="display:flex;align-items:center;justify-content:space-between;">
                <span>Pinned Modules (click to toggle)</span>
                {!isDefaultPinnedModules && (
                  <button
                    type="button"
                    class="mini"
                    title="Restore default pinned modules"
                    onClick={resetPinnedModules}
                  >
                    ↺ Reset Pins
                  </button>
                )}
              </h3>
              {pinnedModCards.length > 0 && (
                <div class="preset-row-4">
                  {pinnedModCards.map(c => (
                    <div
                      key={c.key}
                      class={c.active ? 'preset-card active' : 'preset-card'}
                      onClick={c.toggle}
                    >
                      <div class="preset-card-head">
                        <span class="preset-name">
                          {c.active ? '☑ ' : '☐ '}{c.name}
                          {c.hidden ? (c.createdByMe ? ' 🔒*' : ' 🔒') : ''}
                          {c.section && <span class="muted" style="margin-left:6px;">[{c.section}]</span>}
                        </span>
                        <button
                          type="button"
                          class="mini icon-btn"
                          title="Unpin module back into dropdown"
                          onClick={(e: any) => {
                            e.stopPropagation();
                            unpinModule(c.key);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                      {c.desc && <div class="preset-desc">{c.desc}</div>}
                    </div>
                  ))}
                </div>
              )}

              {allModDropdownKeys.length > 0 && (
                <div class="panel" style="margin-top:8px;">
                  <div class="row" style="margin:0;">
                    <span class="muted">More / Saved Modules:</span>
                    <SearchableSelect
                      value={selectedModKey}
                      options={[
                        ...unpinnedBuiltinMods.map(m => ({
                          value: `builtin:${m.id}`,
                          label: `${isModuleActive(m.id) ? '☑ ' : ''}${m.name}`,
                          sublabel: m.section || 'built-in',
                        })),
                        ...unpinnedSavedMods.map(p => ({
                          value: `saved:${p.id}`,
                          label: `${isModuleActive(`saved:${p.id}`) ? '☑ ' : ''}${p.name}${p.hidden ? ' 🔒' : ''}`,
                          sublabel: 'saved',
                        })),
                      ]}
                      onChange={v => setArchiveModuleId(v)}
                      minWidth={230}
                    />
                    <button type="button" class="mini primary" onClick={toggleSelectedMod}>
                      {isSelectedModActive ? 'Remove' : 'Stack'}
                    </button>
                    <button
                      type="button"
                      class="mini"
                      title="Pin this module onto your grid above"
                      onClick={() => pinModule(selectedModKey)}
                    >
                      + Pin
                    </button>
                    {selectedModKey.startsWith('saved:') && (
                      <button
                        type="button"
                        class="danger mini"
                        title="Permanently delete this saved module"
                        onClick={() => {
                          const id = selectedModKey.slice(6);
                          setSavedPresets(deleteCommunityPreset(id));
                          setArchiveModuleId('');
                        }}
                      >
                        Trash
                      </button>
                    )}
                  </div>
                  {selectedModDesc && (
                    <div class="muted" style="margin-top:6px;">{selectedModDesc}</div>
                  )}
                </div>
              )}
            </>
          );
        })()}

        <h3>Build, Save & Share a Module</h3>
        <div class="panel">
          <div class="row" style="justify-content:space-between;">
            <span class="muted">
              Captures all stacked modules + local edits (excluding the base preset).
            </span>
            <button type="button" class="mini" onClick={startCleanModule}>
              Start Clean Module
            </button>
          </div>
          <div class="row">
            <input
              type="text"
              placeholder="Module name..."
              value={shareName}
              onInput={(e: any) => setShareName(e.currentTarget.value)}
            />
            <input
              type="text"
              size={28}
              placeholder="Optional description..."
              value={shareDesc}
              onInput={(e: any) => setShareDesc(e.currentTarget.value)}
            />
            <label style="cursor:pointer; display:flex; align-items:center;" title="Hidden to importers, but remains editable for you locally.">
              <input
                type="checkbox"
                checked={shareHidden}
                onChange={(e: any) => setShareHidden(Boolean(e.currentTarget.checked))}
              />
              <span>Hide flags</span>
            </label>
          </div>
          <div class="row">
            <button
              type="button"
              class="primary"
              onClick={() => saveCurrentLocally(true)}
            >
              Save Module
            </button>
            <button
              type="button"
              onClick={() => {
                const code = encodeModuleCode({
                  name: shareName || 'Custom Module',
                  description: shareDesc || undefined,
                  section: detectSingleSection(moduleOnlyGen),
                  gen: moduleOnlyGen,
                  hide: shareHidden,
                });
                setShareOut(code);
                navigator.clipboard?.writeText(code);
              }}
            >
              Copy Module Code
            </button>
            <button
              type="button"
              onClick={() => {
                const url = encodeModuleUrl({
                  name: shareName || 'Custom Module',
                  description: shareDesc || undefined,
                  section: detectSingleSection(moduleOnlyGen),
                  gen: moduleOnlyGen,
                  hide: shareHidden,
                });
                setShareOut(url);
                navigator.clipboard?.writeText(url);
              }}
            >
              Export Module URL
            </button>
            <button
              type="button"
              onClick={() => {
                const container = makeModuleContainer({
                  name: shareName || 'Custom Module',
                  description: shareDesc || undefined,
                  section: detectSingleSection(moduleOnlyGen),
                  gen: moduleOnlyGen,
                  hide: shareHidden,
                });
                setShareOut(JSON.stringify(container.toJson(), null, 2));
              }}
            >
              Export JSON
            </button>
          </div>
          {shareOut && <textarea rows={3} style="width:100%;" readOnly value={shareOut} />}
        </div>

        <h3>Import Module</h3>
        <div class="panel">
          <textarea
            rows={2}
            style="width:100%;"
            placeholder="Paste a module code (mod:...), #mod=... URL, or Module JSON..."
            value={importInput}
            onInput={(e: any) => setImportInput(e.currentTarget.value)}
          />
          <div class="row" style="margin-top:6px;">
            <button type="button" class="primary" onClick={() => handleImportPreset(true, true)}>
              Import & Stack
            </button>
            <button type="button" onClick={() => handleImportPreset(true, false)}>
              Stack Once
            </button>
            {importStatus && <span class="ok">{importStatus}</span>}
          </div>
        </div>
      </div>
    );
  };

  const renderSummary = () => {
    const diffs: Array<{
      sectionId: SectionKey;
      section: string;
      fieldName: string;
      field: string;
      val: string;
      kind: string;
      source?: string;
      isUnimpl: boolean;
    }> = [];
    for (const s of [...SEED_SECTIONS, ...OPTION_SECTIONS]) {
      const obj = getSectionObj(gen, s.id);
      for (const f of listEditableFields(getSectionDescriptor(s.id), true)) {
        const fKey = `${s.id}.${f.name}`;
        if (hiddenFields.has(fKey)) continue;
        const v = obj[f.name];
        if (v === undefined) continue;
        if (f.isRepeated() && (!Array.isArray(v) || v.length === 0)) continue;
        if (f.isMap() && (!(v instanceof Map) || v.size === 0)) continue;
        const formatted = formatFieldValue(f, v);
        const src = fieldSource.get(fKey);
        const isUnimpl = Boolean(f.options.unimplemented);
        if (v instanceof Script) {
          diffs.push({
            sectionId: s.id, section: s.label, fieldName: f.name,
            field: formatFieldName(f.name), val: formatted, kind: 'changed-rand', source: src, isUnimpl,
          });
        } else if (f.isRepeated() || f.isMap() || v !== getFieldDefault(f) || isHidden || src === 'Local') {
          diffs.push({
            sectionId: s.id,
            section: s.label,
            fieldName: f.name,
            field: formatFieldName(f.name),
            val: formatted,
            kind: v === false ? 'changed-off' : 'changed-on',
            source: src,
            isUnimpl,
          });
        }
      }
    }
    const renderDiffRow = (d: typeof diffs[number], i: number, showSection: boolean, showSource: boolean) => (
      <div
        class={`field-row summary-row ${d.kind}`}
        key={`${d.sectionId}.${d.fieldName}.${i}`}
        title={`Click to edit ${d.field} in ${d.section}`}
        onClick={() => jumpToField(d.sectionId, d.fieldName, d.isUnimpl)}
      >
        <div class="field-label">
          {showSection && <span class="muted" style="margin-right:4px;">[{d.section}]</span>}
          <span>{d.field}</span>
        </div>
        <div class="field-control summary-val">{d.val}</div>
        <div class="muted" style="white-space:nowrap;">
          {showSource && d.source ? <span class="source-tag">{d.source}</span> : null} ›
        </div>
      </div>
    );

    const renderGroupedSummary = () => {
      if (diffs.length === 0) {
        return (
          <p class="muted">
            {isHidden
              ? 'No visible overrides on top of the hidden preset.'
              : 'All fields are at their defaults.'}
          </p>
        );
      }

      if (summaryMode === 'source') {
        // Stack order: Local overrides at top, then modules (top-to-bottom), then base preset at bottom.
        const order: string[] = ['Local', ...[...layers].reverse().map(l => l.name)];
        const groups = new Map<string, typeof diffs>();
        for (const d of diffs) {
          const src = d.source || 'Other';
          const baseSrc = src.replace(/\s*\(if .*\)$/, '');
          const list = groups.get(baseSrc) || [];
          list.push(d);
          groups.set(baseSrc, list);
        }
        const sortedKeys = [...groups.keys()].sort((a, b) => {
          const ia = order.indexOf(a);
          const ib = order.indexOf(b);
          if (ia >= 0 && ib >= 0) return ia - ib;
          if (ia >= 0) return -1;
          if (ib >= 0) return 1;
          return a.localeCompare(b);
        });
        return sortedKeys.map(src => (
          <div key={src} style="margin-bottom:12px;">
            <h3>{src === 'Local' ? 'Local Overrides' : src} ({groups.get(src)!.length})</h3>
            <div class="field-list">
              {groups.get(src)!.map((d, i) => renderDiffRow(d, i, true, false))}
            </div>
          </div>
        ));
      }

      if (summaryMode === 'category') {
        const groups = new Map<string, typeof diffs>();
        for (const d of diffs) {
          const list = groups.get(d.section) || [];
          list.push(d);
          groups.set(d.section, list);
        }
        return [...groups.entries()].map(([sec, list]) => (
          <div key={sec} style="margin-bottom:12px;">
            <h3>{sec} ({list.length})</h3>
            <div class="field-list">
              {list.map((d, i) => renderDiffRow(d, i, false, true))}
            </div>
          </div>
        ));
      }

      const sorted = [...diffs].sort((a, b) => a.field.localeCompare(b.field));
      return (
        <div class="field-list">
          {sorted.map((d, i) => renderDiffRow(d, i, true, true))}
        </div>
      );
    };

    const diffEstimate = !isHidden ? estimateConfigDifficulty(gen) : null;

    const builderRange = getDifficultyRange(builderConstraints);
    const sliderMin = Math.floor(builderRange.min / 5) * 5;
    const sliderMax = Math.ceil(builderRange.max / 5) * 5;
    const effectiveTarget = Math.max(sliderMin, Math.min(sliderMax, builderConstraints.targetDifficulty));

    return (
      <div>
        <h2>
          <span>Summary of Active Settings</span>
          <span style="display:flex; align-items:center; gap:6px;">
            {diffEstimate && (
              <span class="muted" title="Estimated difficulty score (0 = Casual, ~25 = Basic, ~45 = Standard, ~115 = Advanced, ~170 = Hardcore, ~260 = Full Stupid)">
                Diff ~{diffEstimate.score} ·
              </span>
            )}
            <span class="muted" title={`Verification hash: ${verifyHash}`}>{diffs.length} overrides</span>
            <button
              type="button"
              class={summaryMode === 'source' ? 'mini active-help' : 'mini'}
              onClick={() => setSummaryMode('source')}
            >
              By Source
            </button>
            <button
              type="button"
              class={summaryMode === 'category' ? 'mini active-help' : 'mini'}
              onClick={() => setSummaryMode('category')}
            >
              By Category
            </button>
            <button
              type="button"
              class={summaryMode === 'alpha' ? 'mini active-help' : 'mini'}
              onClick={() => setSummaryMode('alpha')}
            >
              A–Z
            </button>
          </span>
        </h2>
        {isHidden && (
          <div class="panel hidden-banner">
            <div class="row" style="justify-content: space-between; margin: 0;">
              <span>
                🔒 Hidden layer active ({hiddenFields.size} mystery fields redacted). Showing {diffs.length} visible override(s) stacked on top.
              </span>
              <button class="danger mini" onClick={resetHiddenConfig}>Reset Stack</button>
            </div>
          </div>
        )}
        {renderGroupedSummary()}
        <details class="builder-panel">
          <summary>🎲 Build Me a Config</summary>
          <div class="builder-body">
            <div class="builder-row">
              <label style="display:flex; align-items:center; gap:8px; flex:1;">
                <span>Target Difficulty: <strong>{effectiveTarget}</strong> <span class="muted">({sliderMin}–{sliderMax})</span></span>
                <input
                  type="range"
                  min={sliderMin}
                  max={sliderMax}
                  step={5}
                  value={effectiveTarget}
                  onInput={(e: any) => setBuilderConstraints(c => ({...c, targetDifficulty: Number(e.currentTarget.value)}))}
                  style="flex:1; max-width:260px;"
                />
              </label>
              <button
                type="button"
                class="primary mini"
                onClick={() => {
                  const {gen: builtGen, score} = buildRandomConfig({...builderConstraints, targetDifficulty: effectiveTarget});
                  setLayers([{
                    id: `built:${Date.now()}`,
                    name: `Built (~${score})`,
                    description: `Generated config targeting difficulty ${effectiveTarget}`,
                    gen: builtGen,
                    hidden: false,
                    hash: configVerificationHash(builtGen),
                    isBase: true,
                  }]);
                  clearSeedOverrides();
                }}
              >
                Roll Config
              </button>
            </div>
            <div class="builder-checks">
              <label>
                <input
                  type="checkbox"
                  checked={builderConstraints.allowMinorGlitches}
                  onChange={(e: any) => setBuilderConstraints(c => ({...c, allowMinorGlitches: e.currentTarget.checked}))}
                />
                <span>Minor Glitches</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={builderConstraints.allowMajorGlitches}
                  onChange={(e: any) => setBuilderConstraints(c => ({...c, allowMajorGlitches: e.currentTarget.checked}))}
                />
                <span>Major Glitches</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={builderConstraints.allowMinorMaps}
                  onChange={(e: any) => setBuilderConstraints(c => ({...c, allowMinorMaps: e.currentTarget.checked}))}
                />
                <span>Minor Map Shuffles</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={builderConstraints.allowMajorMaps}
                  onChange={(e: any) => setBuilderConstraints(c => ({...c, allowMajorMaps: e.currentTarget.checked}))}
                />
                <span>Major Map Shuffles</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={builderConstraints.allowChallenge}
                  onChange={(e: any) => setBuilderConstraints(c => ({...c, allowChallenge: e.currentTarget.checked}))}
                />
                <span>Challenge Modes</span>
              </label>
            </div>
          </div>
        </details>
      </div>
    );
  };

  const renderScripts = () => {
    if (isHidden) {
      return (
        <div class="panel hidden-banner">
          <h3>Base Scripts Hidden</h3>
          <p class="muted">
            Base layer scripts are redacted while a hidden layer is active. You may still add local scripts below:
          </p>
          <textarea
            rows={4}
            style="width:100%;"
            placeholder="localVar = rand() < 0.5"
            value={(localOverrides.scripts || []).join('\n')}
            onChange={(e: any) => {
              const lines = String(e.currentTarget.value)
                  .split('\n')
                  .map(s => s.trim())
                  .filter(Boolean);
              updateLocal(d => { d.scripts = lines; });
            }}
          />
        </div>
      );
    }
    const baseScripts = baseMerged.merged.scripts || [];
    const localScriptsText = (localOverrides.scripts || []).join('\n');
    let previewJson = '';
    let previewErr = '';
    try {
      const resolved = gen.generate(new ScriptEvaluator(new Random(patch.parseSeed(previewSeed))));
      previewJson = JSON.stringify(resolved.toJson(), null, 2);
    } catch (e: any) {
      previewErr = String(e?.message || e);
    }
    return (
      <div>
        <h2>
          <span>Coupled Scripts & Expression Tester</span>
          <span class="muted">jsep expressions</span>
        </h2>
        {baseScripts.length > 0 && (
          <div style="margin-bottom: 10px;">
            <h3>From Active Preset & Conditional Modules (read-only)</h3>
            <p class="muted" style="margin: 2px 0 4px;">
              Edit module conditions directly on each module chip's <code>[?]</code> box.
            </p>
            <pre class="code-box" style="max-height: 140px;">{baseScripts.join('\n')}</pre>
          </div>
        )}
        <h3>Local Scripts</h3>
        <p class="muted">
          Define shared local variables here (one per line, e.g. <code>chaos = 50%</code>),
          then reference them in any field with <code>=chaos</code>.
        </p>
        <textarea
          rows={5}
          style="width:100%;"
          placeholder="myRoll = 50%"
          value={localScriptsText}
          onChange={(e: any) => {
            const lines = String(e.currentTarget.value)
                .split('\n')
                .map(s => s.trim())
                .filter(Boolean);
            updateLocal(d => { d.scripts = lines.length ? lines : undefined; });
          }}
        />
        <h3>Live Roll Preview</h3>
        <div class="row">
          <span>Test Seed:</span>
          <input
            type="text"
            size={12}
            value={previewSeed}
            onInput={(e: any) => setPreviewSeed(e.currentTarget.value)}
          />
          <button type="button" onClick={() => setPreviewSeed(randomHexSeed())}>Roll Seed</button>
        </div>
        {previewErr
          ? <div class="warn">{previewErr}</div>
          : <pre class="code-box">{previewJson}</pre>}
      </div>
    );
  };

  const renderAbout = () => {
    const shortHash = version.HASH && version.HASH !== 'HEAD' ? version.HASH.slice(0, 7) : 'HEAD';
    const isTagRelease = version.STATUS === 'stable' || version.STATUS === 'rc';
    const commitUrl = version.HASH && version.HASH !== 'HEAD'
      ? `https://github.com/crystalis-randomizer/crystalis-randomizer/commit/${version.HASH}`
      : null;
    return (
      <div>
        <h2>About Crystalis Randomizer (v2 UI Prototype)</h2>
        <p>
          {isTagRelease ? (
            <>Version: <strong>{version.VERSION}</strong></>
          ) : (
            <>Branch: <strong>{version.VERSION}</strong></>
          )}
          {' · '}
          Commit:{' '}
          {commitUrl ? (
            <a href={commitUrl} target="_blank" rel="noreferrer" title={version.HASH} style="color:#68b4ff;">
              <code>{shortHash}</code>
            </a>
          ) : (
            <code>{shortHash}</code>
          )}
        </p>
        <p class="muted">
          <a href="index.html" style="color:#68b4ff;">Classic UI (index.html)</a> ·{' '}
          <a href="help.html" style="color:#68b4ff;">Help</a> ·{' '}
          <a href="https://discord.gg/ktyz5E6" style="color:#68b4ff;">Discord</a>
        </p>
        {!isHidden && (
          <>
            <h3>Current ConfigGenerator JSON</h3>
            <pre class="code-box">{JSON.stringify(gen.toJson(), null, 2)}</pre>
          </>
        )}
      </div>
    );
  };

  const renderContent = () => {
    if (tab === 'play') return renderPlay();
    if (tab === 'presets') return renderPresets();
    if (tab === 'modules') return renderModules();
    if (tab === 'summary') return renderSummary();
    if (tab === 'music') {
      return (
        <MusicTab
          tracks={musicTracks}
          sources={musicSources}
          pools={musicPools}
          onReloadMusic={reloadAssets}
          onPoolDeleted={poolId => {
            if (musicPrefs.activePoolId === poolId) {
              updateMusicPrefs({...musicPrefs, activePoolId: null});
            }
          }}
        />
      );
    }
    if (tab === 'scripts') return renderScripts();
    if (tab === 'about') return renderAbout();
    const sec = [...SEED_SECTIONS, ...OPTION_SECTIONS].find(s => s.id === tab);
    if (sec) return renderSection(sec.id, sec.label, (sec as any).isOptions);
    return null;
  };

  const renderTabItem = (id: TabId, label: string, count?: {changed: number; random: number}) => (
    <div
      key={id}
      class={tab === id ? 'line selected' : 'line'}
      onClick={() => setTab(id)}
    >
      <span>{label}</span>
      {count && (count.changed > 0 || count.random > 0) && (
        <span class={count.random > 0 ? 'badge random' : 'badge'}>
          {count.random > 0 ? `?${count.random}` : `+${count.changed}`}
        </span>
      )}
    </div>
  );

  const shaPathMatch = typeof window !== 'undefined'
    ? window.location.pathname.match(/\/sha\/([0-9a-f]+)/i)
    : null;
  const isPinnedCommit = Boolean((globalThis as any).CR_PERMALINK) || Boolean(shaPathMatch);
  const shortSha = (shaPathMatch?.[1] || version.HASH || 'HEAD').slice(0, 7);
  const versionBadge = isPinnedCommit
    ? {
        text: `PINNED ${shortSha}`,
        cls: 'version-pill pinned',
        title: `Pinned commit ${shortSha} (permalink, not latest). Click for About.`,
      }
    : version.STATUS === 'rc'
      ? {
          text: `RC ${version.VERSION}`,
          cls: 'version-pill rc',
          title: `Release candidate ${version.VERSION} (${shortSha})`,
        }
      : version.STATUS === 'unstable'
        ? {
            text: version.VERSION === 'HEAD' ? 'DEV' : `BETA · ${version.VERSION}`,
            cls: 'version-pill beta',
            title: `Branch build: ${version.LABEL} (${shortSha})`,
          }
        : {
            text: `v${version.VERSION}`,
            cls: 'version-pill stable',
            title: `Release v${version.VERSION} (${shortSha})`,
          };

  return (
    <div class="main">
      <div class="header">
        <div class="left"><img src={leftAnimUrl} alt="" /></div>
        <div class="mid">
          <span class="title">Crystalis Randomizer</span>
          <div class="header-pills">
            <button
              type="button"
              class={versionBadge.cls}
              title={versionBadge.title}
              onClick={() => setTab('about')}
            >
              {versionBadge.text}
            </button>
            <button
              type="button"
              class={isHidden ? 'hash-pill hidden-mode' : 'hash-pill'}
              title={`Click to view Summary (hash: ${verifyHash})`}
              onClick={() => setTab('summary')}
            >
              {isHidden ? '🔒 ' : ''}{headerLabel}
            </button>
          </div>
        </div>
        <div class="right"><img src={rightAnimUrl} alt="" /></div>
      </div>

      <div class="body">
        <div class="topleft" />
        <div class="topmid" />
        <div class="toptee" />
        <div class="topmid" />
        <div class="topright" />

        <div class="left" />
        <div class="mid sidebar">
          <div class="nav-group">MAIN</div>
          {renderTabItem('play', 'Play')}
          {renderTabItem('presets', 'Presets')}
          {renderTabItem('modules', 'Modules', layers.length > 1 ? {changed: layers.length - 1, random: 0} : undefined)}
          {renderTabItem('summary', 'Summary')}

          <div class="nav-group">SEED FLAGS</div>
          {SEED_SECTIONS.map(s => renderTabItem(s.id, s.label, sectionCounts.get(s.id)))}

          <div class="nav-group">OPTIONS & FUN</div>
          {OPTION_SECTIONS.map(s => renderTabItem(s.id, s.label, sectionCounts.get(s.id)))}

          <div class="nav-group">ADVANCED</div>
          {renderTabItem('music', 'Music Library')}
          {renderTabItem('scripts', 'Scripts')}
          {renderTabItem('about', 'About')}
        </div>
        <div class="sep" />
        <div class="mid content-wrap">
          <div class="content">
            {incomingModule && (
              <div class="panel" style="border-color:#00c850; background:#04160a; margin-bottom:10px;">
                <div class="row" style="justify-content:space-between; margin:0;">
                  <div>
                    <strong>Shared Module: {incomingModule.title || 'Unnamed Module'}</strong>
                    {incomingModule.config?.hideConfig && <span class="hidden-field-pill" style="margin-left:6px;">🔒 HIDDEN</span>}
                    {incomingModule.description && (
                      <div class="muted" style="margin-top:3px;">{incomingModule.description}</div>
                    )}
                  </div>
                  <div style="display:flex; gap:4px; flex-wrap:wrap;">
                    <button type="button" class="primary mini" onClick={() => acceptIncomingModule({save: true, stack: true})}>
                      Save & Stack
                    </button>
                    <button type="button" class="mini" onClick={() => acceptIncomingModule({save: false, stack: true})}>
                      Stack Once
                    </button>
                    <button type="button" class="mini" onClick={() => acceptIncomingModule({save: true, stack: false})}>
                      Save Only
                    </button>
                    <button type="button" class="danger mini" onClick={() => setIncomingModule(null)}>
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            )}
            {pendingModules.length > 0 && (
              <div class="panel" style="border-color:#00c850; background:#04160a; margin-bottom:10px;">
                <div class="row" style="justify-content:space-between; margin:0;">
                  <span>
                    Shared link includes {pendingModules.length} custom module(s):{' '}
                    <strong>{pendingModules.map(m => m.title || 'Unnamed').join(', ')}</strong>
                    {' '}(active for this session).
                  </span>
                  <span>
                    <button type="button" class="primary mini" onClick={savePendingModules}>
                      Save to My Modules
                    </button>
                    <button type="button" class="mini" onClick={() => setPendingModules([])}>
                      Use Once
                    </button>
                  </span>
                </div>
              </div>
            )}
            {renderContent()}
          </div>
          {[...SEED_SECTIONS, ...OPTION_SECTIONS].some(s => s.id === tab) && (
            <div class="help-bar">
              {hoveredDoc ? (
                <>
                  <div class="help-bar-title">
                    <span>{hoveredDoc.title}</span>
                    {hoveredDoc.unimplemented && <span class="wip-badge">WIP — not yet wired</span>}
                  </div>
                  <div class="help-bar-body">
                    {hoveredDoc.text || 'No additional description.'}
                    {hoveredDoc.enumDocs.length > 0 && (
                      <span class="help-bar-enums">
                        {' '}
                        {hoveredDoc.enumDocs.map(e => `[${e.name}: ${e.comment}]`).join(' ')}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div class="muted">Hover or focus any option for documentation, or click [i] to expand inline help.</div>
              )}
            </div>
          )}
        </div>
        <div class="right" />

        <div class="botleft" />
        <div class="botmid" />
        <div class="bottee" />
        <div class="botmid" />
        <div class="botright" />
      </div>
    </div>
  );
}

render(<App />, document.getElementById('app')!);
