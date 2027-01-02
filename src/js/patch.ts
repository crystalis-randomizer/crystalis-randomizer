import { assemble, Assembler, Cpu, SourceContents, type Module } from 'js65';
import { formatErrors, smudge, symbols } from './asmutil';
import { mergeLabels } from './mesenlabels';
import { crc32 } from './crc32';
import { FlagSet, Preset } from './flagset';
import { Graph } from './logic/graph';
import { World } from './logic/world';
import { compressMapData, moveScreensIntoExpandedRom } from './pass/compressmapdata';
import { crumblingPlatforms } from './pass/crumblingplatforms';
import { deterministic, deterministicPreParse } from './pass/deterministic';
import { fixDialog } from './pass/fixdialog';
import { fixEntranceTriggers } from './pass/fixentrancetriggers';
import { fixMovementScripts } from './pass/fixmovementscripts';
import { fixSkippableExits } from './pass/fixskippableexits';
import { updateThunderWarp } from './pass/thunderwarp';
import { rescaleMonsters } from './pass/rescalemonsters';
import { shuffleGoa } from './pass/shufflegoa';
import { shuffleHouses } from './pass/shufflehouses';
import { shuffleMazes } from './pass/shufflemazes';
import { shuffleMimics } from './pass/shufflemimics';
import { shuffleMonsterPositions } from './pass/shufflemonsterpositions';
import { shuffleMonsters } from './pass/shufflemonsters';
import { shuffleNpcs } from './pass/shufflenpcs';
import { shufflePalettes } from './pass/shufflepalettes';
import { shuffleTrades } from './pass/shuffletrades';
import { standardMapEdits } from './pass/standardmapedits';
import { toggleMaps } from './pass/togglemaps';
import { unidentifiedItems } from './pass/unidentifieditems';
import { misspell } from './pass/misspell';
import { writeLocationsFromMeta } from './pass/writelocationsfrommeta';
import { updateWildWarp } from './pass/wildwarp';
import { Random } from './random';
import { Rom, ModuleId } from './rom';
import { fixTilesets } from './rom/screenfix';
import { Shop, ShopType } from './rom/shop';
import { buildExpandedSpeedTables, remapObjectSpeedsForExpanded } from './rom/speeds';
import { Spoiler } from './rom/spoiler';
import { hex, seq, watchArray } from './rom/util';
import { sources, refs } from './data';
import { DefaultMap } from './util';
import * as version from './version';
import { shuffleAreas } from './pass/shuffleareas';
import { checkTriggers } from './pass/checktriggers';
import { Sprite } from './characters';
import { ShuffleData } from './appatch';
import { Config, ConfigGenerator } from './config';
import { isFieldLocked } from './config/runtime';
import {
  emitCrystalisMusicAsm,
  getBuiltinSongs,
  selectCrystalisSongs,
  VALID_USES,
} from './music/crystalis_music';
import { MusicSong, parseFtLibrary } from './music/library';
import {
  appendWatermark,
  bytesToBase64Url,
  configHashFromBytes,
  formatBootConfigBlock,
} from './watermark';
import { Shuffle } from './shuffle';
import { updateWalls } from './pass/walls';

const EXPAND_PRG: boolean = true;
const ASM = ModuleId('asm');
const ASM_FALLBACK = ModuleId('asm-fallback');
const SPEED_TABLES = ModuleId('speed-tables');
const SHARED_ALIAS = '__shared_';

// trivial interface for updating a progress bar.
export interface ProgressTracker {
  addTasks(tasks: number): void;
  addCompleted(tasks: number): void;
}

// Pull in all the patches we want to apply automatically.
// NOTE: This is only used by jsnesx's ?patch= parameter.
// TODO - make a debugger window for patches.
// TODO - this needs to be a separate non-compiled file.
export default ({
  async apply(rom: Uint8Array, hash: {[key: string]: unknown}, path: string): Promise<Uint8Array> {
    // Look for flag string and hash
    let flags;
    if (!hash.seed) {
      // TODO - send in a hash object with get/set methods
      hash.seed = parseSeed('').toString(16);
      window.location.hash += '&seed=' + hash.seed;
    }
    if (hash.flags) {
      flags = new FlagSet(String(hash.flags));
    } else {
      flags = new FlagSet('@FullShuffle');
    }
    for (const key in hash) {
      if (hash[key] === 'false') hash[key] = false;
    }
    const [result,] =
        await shuffle(rom, parseSeed(String(hash.seed)), flags);
    return result;
  },
});

export function parseSeed(seed: string): number {
  if (!seed) return Random.newSeed();
  if (/^[0-9a-f]{1,8}$/i.test(seed)) return Number.parseInt(seed, 16);
  return crc32(seed);
}

// prevent unused errors about watchArray - it's used for debugging.
const {} = {watchArray} as any;

function defines(config: Config,
                 pass: 'early' | 'late',
                 predetermined?: ShuffleData,
                 rom?: Rom,
                 customMusic = false): string {

  const zebuStudentMoney =
    config.towns.initialMoneySource === Config.Towns.InitialMoneySource.STUDENT
      ? config.towns.initialMoney : 0;

  const defines: Record<string, boolean|number|null> = {
    _ALLOW_TELEPORT_OUT_OF_BOSS: config.enemies.permadeath &&
                                 config.enemies.tetrarchWeaknesses !== Config.Randomization.VANILLA,
    _ALLOW_TELEPORT_OUT_OF_TOWER: config.towns.warpFromAnywhere,
    _ARCHIPELAGO: predetermined?.fromArchipelago === true,
    _AUDIBLE_WALLS: pass === 'late' && config.options.accessibility.audibleWallCues || false,
    _AUTO_EQUIP_BRACELET: pass === 'late' && config.quality.autoEquipBracelet || false,
    _BUFF_DYNA: config.enemies.buffDyna, // true,
    _CAP_ARMOR_DEFENSE: config.items.capArmorDefenseByLevel > 0,
    _CHECK_FLAG0: config.debug.checkFlag0,
    _CROWD_CONTROL: config.crowdControl,
    // NOTE: Quick-swap sword disables ctrl2 entirely, so if we turn off wild warp,
    //       then we're going to have a bad time.  We should make this an error if
    //       wild-warp is required in logic but it's impossible due to no ctrl2.
    _CTRL1_SHORTCUTS: pass === 'late' &&
      (config.quality.quickSwapSword || config.quality.quickWildWarp),
    _CUSTOM_MAGIC_RING_MP: config.items.magicRingMp < 255,
    _CUSTOM_MUSIC: pass === 'late' && customMusic,
    _CUSTOM_SHOOTING_WALLS: true,
    _DISABLE_SHOP_GLITCH: !config.glitches.shopGlitch,
    _DISABLE_STATUE_GLITCH: config.glitches.statueGlitch === Config.GlitchMode.FORBID,
    _DISABLE_GHETTO_FLIGHT: config.glitches.ghettoFlight === Config.GlitchMode.FORBID,
    _DISABLE_SWORD_CHARGE_GLITCH: config.glitches.swordChargeGlitch === Config.GlitchMode.FORBID,
    _DISABLE_TRIGGER_SKIP: config.glitches.triggerSkip === Config.GlitchMode.FORBID,
    _TRIGGERS_PUSH_SOUTH: config.triggers.triggersPushSouth,
    _BIDIRECTIONAL_BOAT: config.triggers.bidirectionalBoat,
    _DISABLE_WARP_BOOTS_REUSE: !config.glitches.allowWarpBootsReuse,
    _DISABLE_WILD_WARP: false,
    _EXPAND_SPEEDS: true,
    _EXTRA_EXTENDED_SCREENS: true,
    _FIX_BLIZZARD_SPAWN: config.quality.fixBlizzardDespawn,
    _FIX_COIN_SPRITES: config.enemies.randomizeEnemies !== Config.Randomization.VANILLA,
    _FIX_OPEL_STATUE: config.quality.fixOpelStatue,
    _FIX_SHAKING: config.quality.fixScreenShake,
    _FIX_SWORD_MANA_CHECK: config.quality.fixSwordMagicMp,
    _FIX_VAMPIRE: config.quality.fixVampireSpeed,
    _FIX_DRAYGON_IFRAMES: config.enemies.fixDraygonIframes,
    _HAZMAT_SUIT: config.items.hazmatSuit,
    _LEATHER_BOOTS_GIVE_SPEED: config.items.addSpeedBoots,
    _MAX_SCALING_IN_TOWER: config.enemies.maxScalingInTower,
    _MULTI_THUNDER_WARP:
      config.triggers.thunderSwordWarp === Config.Triggers.ThunderSwordWarp.RANDOM_PER_ITEM,
    _NO_EXP_IN_TOWER: config.enemies.noExpInTower,
    _NERF_FLIGHT: config.items.nerfFlightStab,
    _NERF_MADO: config.enemies.nerfMado2,
    _NEVER_DIE: config.debug.neverDie,
    _NORMALIZE_SHOP_PRICES: config.towns.rescalePrices,
    // TODO: how to make this fractional???
    _OOPS_ALL_MIMICS: Boolean(config.enemies.itemsFromMimics),
    _PITY_HP: config.items.pityHp,
    _PITY_MP: config.items.pityMp,
    _PITY_MP_WITH_SWORD: config.items.pityMpWithSword != config.items.pityMp ? config.items.pityMpWithSword : null,
    _PROGRESSIVE_BRACELET: true,
    _RABBIT_BOOTS_CHARGE_WHILE_WALKING: Boolean(config.items.rabbitBootsChargeWhileWalking),
    _RANDOM_FLYER_SPAWNS: config.enemies.randomizeFlyerSpawns,
    // TODO: this could be cleaned up if we had access to the rom itself.
    _RANDOM_WILD_WARP_COUNT:
      config.maps.wildWarp === Config.Maps.WildWarp.RANDOM ?
      config.maps.wildWarpCount < 16 : 
      config.maps.wildWarp === Config.Maps.WildWarp.FIXED ?
      config.maps.wildWarpLocations.length > 0 && config.maps.wildWarpLocations.length < 15 :
      false,
    _REMOVE_LEVEL_MINIMUMS: config.enemies.removeLevelMinimums,
    _RESCALE_DAMAGE: true,
    _SHUFFLE_NPCS: config.towns.shuffleNpcs,
    _SIMPLIFY_INVISIBLE_CHESTS: true,
    // skip title when debugging locally
    _SKIP_TITLE: globalThis?.location?.hostname === 'localhost',
    _STARTING_ITEMS: config.items.startingItems.length > 0,
    _STATS_TRACKING: config.quality.statTracking,
    _TINK_MODE: config.enemies.tinkMode !== Config.GlitchMode.FORBID,
    _TRAINER: config.debug.trainer,
    _TWELFTH_WARP_POINT: config.towns.zombieWarp, // zombie town warp
    _UNIDENTIFIED_ITEMS: config.items.unidentifiedItems,
    _CERAMIC_SHIELD_PREVENTS_PARALYSIS: config.items.ceramicShieldPreventsParalysis,
    _SACRED_SHIELD_PREVENTS_CURSE: config.items.sacredShieldPreventsCurse,
    _ENEMY_HP: config.quality.enemyHpInHud,
    _UPDATE_HUD: config.quality.updateHud,
    _WARP_FLAGS_TABLE: true,
    _WARRIOR_RING_TURRET: config.items.warriorRingTurret,
    _ZEBU_STUDENT_GIVES_MONEY: zebuStudentMoney > 0,
  };

  const exports = {
    armorDefenseCapFactor: config.items.capArmorDefenseByLevel,
    itemValueMagicRing: config.items.magicRingMp,
    warriorRingTurretDelay: config.items.warriorRingTurretDelay,
    warriorRingTurretFreeShotFrequency: config.items.warriorRingTurretFreeShotFrequency,
    swordChargeSpeed_still: speedMask(config.items.chargeSpeed!),
    swordChargeSpeed_moving: speedMask(config.items.chargeWhileWalkingSpeed!),
    swordChargeSpeedWithItem_still: speedMask(config.items.chargeWithItemSpeed!),
    swordChargeSpeedWithItem_moving:
      speedMask(config.items.chargeWhileWalkingWithItemSpeed!),
    deoSpeed_still: speedMask(config.items.deosPendantMpRestoreSpeed!),
    deoSpeed_moving: speedMask(config.items.deosPendantMpRestoreWhileWalkingSpeed!),
    psychoArmorSpeed_still: speedMask(config.items.psychoArmorHealSpeed!),
    psychoArmorSpeed_moving: speedMask(config.items.psychoArmorHealWhileWalkingSpeed!),
    startMoney: config.towns.initialMoneySource === Config.Towns.InitialMoneySource.START ? config.towns.initialMoney : 0,
    zebuStudentMoney,
  };

  function speedMask(speed: number) {
    if (speed <= 0) return 0;
    if (speed > 8) return 1;
    return (1 << (9 - speed)) - 1;
  }

  const definesString = Object.keys(defines)
      .filter(d => defines[d])
      .map(d => `.define ${d} ${defines[d]}\n`)
      .join('');
  const exportsString = Object.keys(exports)
      .map(e => `${e} = ${exports[e as keyof typeof exports]}\n.export ${e}\n`)
      .join('');
  let startingItemsAsm = '';
  const validStarting = config.items.startingItems.filter(id => id >= 0 && id < 0x49);
  if (validStarting.length > 0 && rom) {
    const entries: string[] = [];
    for (const id of validStarting) {
      const ig = rom.itemGets[id];
      const rowStart = ig ? ig.inventoryRowStart : 0;
      const rowLen = ig ? ig.inventoryRowLength : 0x80;
      entries.push(`  .byte $${id.toString(16).padStart(2, '0')}, $${rowStart.toString(16).padStart(2, '0')}, $${rowLen.toString(16).padStart(2, '0')}\n`);
    }
    startingItemsAsm =
      `.segment "3c"\n.reloc\n.export StartingItemsTable\nStartingItemsTable:\n` +
      entries.join('') +
      `  .byte $ff\n`;
  }
  return definesString + exportsString + startingItemsAsm;
}

function patchGraphics(rom: Uint8Array, sprites: Sprite[]) {
  for (let sprite of sprites) {
    Sprite.applyPatch(sprite, rom, true);
  }
}

export function expandRom(rom: Uint8Array, expandChr = true): Uint8Array {
  if (EXPAND_PRG && rom.length < 0x80000) {
    const newRom = new Uint8Array(rom.length + 0x40000);
    newRom.subarray(0, 0x40010).set(rom.subarray(0, 0x40010));
    newRom.subarray(0x80010).set(rom.subarray(0x40010));
    newRom[4] <<= 1;
    rom = newRom;

    const prg = rom.subarray(0x10);
    prg.subarray(0x7c000, 0x80000).set(prg.subarray(0x3c000, 0x40000));
  }
  if (expandChr && rom[5] < 32) {
    const newRom = new Uint8Array(rom.length + (32 - rom[5]) * 0x2000);
    newRom.set(rom);
    newRom[5] = 32;
    rom = newRom;
    // Mirror the original 128 KB CHR ($00..$7f) into the upper half ($80..$ff)
    // so vanilla routines that pass bank IDs with bit 7 set (such as $ff for
    // "not loaded" or $c7 for the name-entry computer sprites) still see their
    // original tiles instead of empty zeroes.
    const chr = rom.subarray(0x10 + (rom[6] & 4 ? 512 : 0) + (rom[4] << 14));
    chr.copyWithin(0x80 << 10, 0, 0x80 << 10);
  }
  return rom;
}

export interface CustomMusicConfig {
  readonly enabled: boolean;
  /** Optional raw JSON5 library strings (parsed via parseFtLibrary). */
  readonly libraries?: readonly string[];
  /** Optional pre-resolved MusicSong entries (e.g. from IndexedDB tracks / curated pool). */
  readonly songs?: readonly MusicSong[];
  readonly includeBuiltin?: boolean;
  readonly includeDiverse?: boolean;
  readonly includeUnsafe?: boolean;
  /** Defaults to config.fun.randomizeMusic (false = track-for-track replacement). */
  readonly shuffleRegions?: boolean;
}

export async function shuffle(rom: Uint8Array,
                              seed: number,
                              originalFlags: FlagSet,
                              spriteReplacements?: Sprite[],
                              log?: {spoiler?: Spoiler, labels?: string, rom?: Rom, presetName?: string, musicLog?: string},
                              progress?: ProgressTracker,
                              predetermined?: ShuffleData,
                              customMusic?: CustomMusicConfig,
                            ): Promise<readonly [Uint8Array, number]> {
  // Trim overdumps (main.js already does this, but there are other entrypoints)
  const expectedSize =
      16 + (rom[6] & 4 ? 512 : 0) + (rom[4] << 14) + (rom[5] << 13);
  if (rom.length > expectedSize) rom = rom.slice(0, expectedSize);

  // Only expand CHR when NPC shuffle may be enabled so non-NPC-shuffle ROMs stay 640KB.
  rom = expandRom(rom, Boolean(originalFlags.configGen.towns?.shuffleNpcs));
  // Capture vanilla PRG before deterministicPreParse mutates it, so dehydrated
  // `<@addr@>` / `[@addr@]` placeholders in bundled ASM patches can be
  // rehydrated at runtime against the user's ROM.
  const origPrg = rom.slice(0x10);

  deterministicPreParse(rom.subarray(0x10)); // TODO - trainer...

  // First reencode the seed, mixing in the seed-affecting flags (excluding
  // non-seed-affecting `options`) for security.
  if (typeof seed !== 'number') throw new Error('Bad seed');
  const seedFlagsGen = ConfigGenerator.fromBinary(originalFlags.configGen.toBinary());
  seedFlagsGen.options = undefined;
  const flagHash = seedFlagsGen.toBinary();
  const seedBytes = new Uint32Array(1);
  seedBytes[0] = seed;
  const newSeed = crc32([...new Uint8Array(seedBytes.buffer), ...flagHash]);
  const random = new Random(newSeed);

  const attemptErrors = [];
  const mayShuffleAreas = Boolean(originalFlags.configGen.maps?.shuffleAreaConnections);
  const maxAttempts = mayShuffleAreas ? 12 : 5;
  // const maxAttempts = 1;
  for (let i = 0; i < maxAttempts; i++) { // for now, we'll try 5 attempts
    try {
      return await shuffleInternal(rom, originalFlags, seed, random, log, progress, spriteReplacements, origPrg, predetermined, customMusic);
    } catch (error) {
      if (error.name === 'UsageError') throw error;
      attemptErrors.push(error);
      console.error(`Attempt ${i + 1} failed: ${error.stack}`);
    }
  }
  throw new Error(`Shuffle failed: ${attemptErrors.map(e => e.stack).join('\n\n')}`);
}

async function shuffleInternal(rom: Uint8Array,
                               originalFlags: FlagSet,
                               originalSeed: number,
                               random: Random,
                               log: {spoiler?: Spoiler, labels?: string, rom?: Rom, presetName?: string, musicLog?: string}|undefined,
                               progress: ProgressTracker|undefined,
                               spriteReplacements: Sprite[]|undefined,
                               origPrg: Uint8Array,
                               predetermined?: ShuffleData,
                               customMusic?: CustomMusicConfig,
                              ): Promise<readonly [Uint8Array, number]>  {
  // TODO - switch over generating Config once flags are gone
  const originalFlagString = String(originalFlags);
  const flags = originalFlags.filterRandom(random);
  flags.validate();
  const parsed = new Rom(rom);
  if (log && 'labels' in log) parsed.sourceContents = new SourceContents();
  const actualFlagString = String(flags);
  const config = flags.config;
  (globalThis as any).config = config;
  (globalThis as any).Config = Config;
  const s: Shuffle = {config, random, rom: parsed, predetermined};

// (window as any).cave = shuffleCave;
  parsed.flags.defrag();
  compressMapData(parsed);
  moveScreensIntoExpandedRom(parsed);
             // TODO - the screens aren't moving?!?
  // NOTE: delete these if we want more free space back...
  // parsed.moveScreens(parsed.metatilesets.swamp, 4); // move 17 screens to $40000
  // parsed.moveScreens(parsed.metatilesets.house, 4); // 15 screens
  // parsed.moveScreens(parsed.metatilesets.town, 4);
  // parsed.moveScreens(parsed.metatilesets.[cave, pyramid, fortress, labyrinth, iceCave], 4);
  // parsed.moveScreens(parsed.metatilesets.dolphinCave, 4);
  // parsed.moveScreens(parsed.metatilesets.lime, 4);
  // parsed.moveScreens(parsed.metatilesets.shrine, 4);
  if (typeof globalThis == 'object') (globalThis as any).rom = parsed;
  parsed.spoiler = new Spoiler(parsed);
  parsed.spoiler.populateConfig(originalFlags.configGen, config);
  if (log) log.spoiler = parsed.spoiler;
  // TODO - print out config
  if (actualFlagString !== originalFlagString) {
    parsed.spoiler.flags = actualFlagString;
  }

  // Make deterministic changes.
  deterministic(s);
  fixTilesets(parsed);
  standardMapEdits(parsed, standardMapEdits.generateOptions(flags, random, predetermined));
  toggleMaps(parsed, flags, random);

  // Set up shop and telepathy
  parsed.scalingLevels = 48;

  if (config.towns.shopContents !== Config.Randomization.VANILLA) {
    shuffleShops(parsed, flags, random, predetermined);
  }

  if (config.maps.shuffleGoaFloorConnections) {
    shuffleGoa(parsed, random, predetermined, config.maps.reverseGoaFloorDirections); // NOTE: must be before shuffleMazes!
  }
  updateWalls(s);
  crumblingPlatforms(parsed, random);

  updateWildWarp(s);
  updateThunderWarp(s);
  if (predetermined?.fromArchipelago) {
    const loc = parsed.locations;
    parsed.townWarp.oatsWarpTable = [
      loc.Leaf.id, loc.Brynmaer.id, loc.Oak.id, loc.Nadare_Inn.id,
      loc.Portoa.id, loc.Amazones.id, loc.Joel.id, loc.ZombieTown.id,
      loc.Swan.id, loc.Shyron.id, loc.Goa.id, loc.Sahara.id,
    ];
  }
  rescaleMonsters(s);
  unidentifiedItems(parsed, flags, random, predetermined);
  misspell(parsed, flags, random);
  shuffleTrades(parsed, flags, random, predetermined);
  if (config.maps.shuffleHouseEntrances > 0) shuffleHouses(parsed, flags, random, predetermined);
  if (config.maps.shuffleAreaConnections > 0) shuffleAreas(parsed, flags, random, predetermined);
  fixEntranceTriggers(parsed);
  if (config.maps.dungeonMaps || config.maps.overworldMaps || config.maps.townMaps) {
    shuffleMazes(parsed, flags, random);
  }
  writeLocationsFromMeta(parsed);
  shuffleMonsterPositions(parsed, random);

  // NOTE: Shuffle mimics and monsters *after* shuffling maps, but before logic.
  if (config.placement.mimics !== Config.Randomization.VANILLA) shuffleMimics(parsed, flags, random);
  if (config.enemies.randomizeEnemies !== Config.Randomization.VANILLA) {
    shuffleMonsters(parsed, flags, random, predetermined?.fromArchipelago === true);
  }
  if (config.towns.shuffleNpcs) {
    shuffleNpcs(parsed, flags, random);
  }

  // This wants to go as late as possible since we need to pick up
  // all the normalization and other handling that happened before.
  const world = new World(parsed, flags);
  const graph = new Graph([world.getLocationList()]);
  if (!predetermined?.fromArchipelago &&
      config.placement.algorithm !== Config.Placement.Algorithm.VANILLA) {
    const fill = await graph.shuffle(flags, random, undefined, progress, parsed.spoiler);
    if (fill) {
      // const n = (i: number) => {
      //   if (i >= 0x70) return 'Mimic';
      //   const item = parsed.items[parsed.itemGets[i].itemId];
      //   return item ? item.messageName : `invalid ${i}`;
      // };
      // console.log('item: slot');
      // for (let i = 0; i < fill.items.length; i++) {
      //   if (fill.items[i] != null) {
      //     console.log(`$${hex(i)} ${n(i)}: ${n(fill.items[i])} $${hex(fill.items[i])}`);
      //   }
      // }

      // TODO - fill the spoiler log!

      //w.traverse(w.graph, fill); // fill the spoiler (may also want to just be a sanity check?)

      for (const [slot, item] of fill) {
        parsed.slots[slot & 0xff] = item & 0xff;
      }
      parsed.slots.setCheckCount(fill.size);
    } else {
      throw new Error(`Shuffle failed`);
      //return [rom, -1];
      //console.error('COULD NOT FILL!');
    }
  }
  //console.log('fill', fill);

  // TODO - set omitItemGetDataSuffix and omitLocalDialogSuffix
  //await shuffleDepgraph(parsed, random, log, flags, progress);

  // TODO - rewrite rescaleShops to take a Rom instead of an array...
  if (config.towns.shopContents !== Config.Randomization.VANILLA) {
    // TODO - separate logic for handling shops w/o Pn specified (i.e. vanilla
    // shops that may have been randomized)
    rescaleShops(parsed, config.towns.priceVariation > 0 ? random : undefined);
  }

  // NOTE: monster shuffle needs to go after item shuffle because of mimic
  // placement constraints, but it would be nice to go before in order to
  // guarantee money.
  //identifyKeyItemsForDifficultyBuffs(parsed);

  // Medical herb and fruit of power amounts
  parsed.items.MedicalHerb.value = config.items.medicalHerbHeal;
  parsed.items.FruitOfPower.value = config.items.fruitOfPowerMp;

  // Do this *after* shuffling palettes
  if (config.maps.blackout) blackoutMode(parsed);

  misc(parsed, flags, random, predetermined);
  fixDialog(parsed, predetermined);
  fixMovementScripts(parsed);
  checkTriggers(parsed);

  // NOTE: This needs to happen BEFORE postshuffle
  if (config.enemies.buffDyna) buffDyna(parsed, flags); // TODO - conditional

  if (config.debug.trainer) {
    parsed.wildWarp.locations = [
      0x0a, // vampire
      0x1a, // swamp/insect
      0x35, // summit cave
      0x48, // fog lamp
      0x6d, // vampire 2
      0x6e, // sabera 1
      0x8c, // shyron
      0xaa, // behind kelbesqye 2
      0xac, // sabera 2
      0xb0, // behind mado 2
      0xb6, // karmine
      0x9f, // draygon 1
      0xa6, // draygon 2
      0x58, // tower
      0x5c, // tower outside mesia
      0x00, // mezame
    ];
  }

  const musicLocked = isFieldLocked(config.fun, 'randomizeMusic');
  const palettesLocked = isFieldLocked(config.fun, 'paletteSwapBackgrounds');
  if (musicLocked && config.fun.randomizeMusic) {
    shuffleMusic(parsed, flags, random);
  }
  if (palettesLocked && config.fun.paletteSwapBackgrounds) {
    shufflePalettes(parsed, flags, random);
  }
  updateTablesPreCommit(parsed, flags);
  random.shuffle(parsed.randomNumbers.values);


  // async function assemble(path: string) {
  //   asm.assemble(await reader.read(path), path, rom);
  // }

  // TODO - clean this up to not re-read the entire thing twice.
  // Probably just want to move the optional passes into a separate
  // file that runs afterwards all on its own.

  // Assembles the patch sources, and then the vanilla labels and refs
  // (from refs.json) that the patches don't replace, as a second module.
  function asm(pass: 'early' | 'late', customMusicAsm?: string): [Module, Module] {
    const refsJson = refs();
    // Symbols that may cross between the two modules.
    const shared = new Set([...refsJson.labels, ...refsJson.assigns].map(l => l.name));
    for (const ref of refsJson.refs) {
      for (const sym of symbols(ref.expr)) shared.add(sym);
    }

    // First synthesize the flags file, then read and rehydrate all patch sources.
    const files = new Map<string, string>([
      ['defines.s', defines(config, pass, predetermined, parsed, Boolean(customMusicAsm))],
      ...sources().map(({filename, contents}) =>
          [filename, smudge(contents, Cpu.P02, origPrg)] as const),
    ]);
    if (customMusicAsm) {
      files.set('ft_music_data.s', customMusicAsm);
    }
    // Create the "header" for the shared symbols from the flags.
    const code = [
      ...[...files.keys()].map(f => `.include ${JSON.stringify(f)}\n`),
      // TODO: hacky workaround to force imported symbols to stay in the module
      // so that we can properly replace them with the correct values later.
      // We replace whole chunks of code and make them reloc in the JS side of the
      // assembly, and these would not get replaced properly because they are not
      // referenced in the files.
      // We really need some .weak linker symbol or something later.
      ...[...shared].map(s => `.ifdef ${s}\n.global ${s}\n${
          SHARED_ALIAS}${s} = ${s}\n.endif\n`),
    ].join('');
    const result = assemble([{type: 'source', name: 'patch.s', code}], {
      lineContinuations: true,
      lint: {enabled: false},
      generateDebugInfo: !!parsed.sourceContents,
    }, {
      resolveText: (_bases, filename) => {
        const content = files.get(filename);
        return content != null ? {baseIndex: 0, content} : undefined;
      },
      resolveBinary: () => undefined,
    }, parsed.sourceContents);
    if (!result.success) throw new Error(formatErrors(result.messages));
    const patch = result.modules[0];
    // The public assemble() can't set overwriteMode, which only marks chunks.
    for (const chunk of patch.chunks || []) {
      chunk.overwrite = 'forbid';
    }
    // Find which shared symbols the patches define (or explicitly import),
    // and which vanilla labels they need from the fallbacks.
    const autoImports = new Set(patch.autoImports?.map(i => i.name));
    const defined = new Set<string>();
    for (const {export: name, expr} of patch.symbols || []) {
      if (name) defined.add(name);
      if (expr?.op === 'im' && !autoImports.has(expr.sym!)) defined.add(expr.sym!);
    }
    // Find the PRG offsets the patches write or free.
    const segmentData = new Map(patch.segments?.map(s => [s.name, s]));
    function toOffset(segments: readonly string[], org: number) {
      for (const name of segments) {
        const s = segmentData.get(name);
        if (s?.memory == null || s.size == null) continue;
        if (org < s.memory || org >= s.memory + s.size) continue;
        return s.offset != null ? s.offset + org - s.memory : undefined;
      }
      return undefined;
    }
    const written: Array<readonly [number, number]> = [];
    for (const chunk of patch.chunks || []) {
      if (chunk.org == null || !chunk.data.length) continue;
      const offset = toOffset(chunk.segments, chunk.org);
      if (offset != null) written.push([offset, offset + chunk.data.length]);
    }
    for (const segment of patch.segments || []) {
      for (const [start, end] of segment.free || []) {
        const offset = toOffset([segment.name], start);
        if (offset != null) written.push([offset, offset + end - start]);
      }
    }
    const isWritten = (offset: number) =>
        written.some(([start, end]) => offset >= start && offset < end);

    // Last apply all the fallbacks
    const fallback = new Assembler(Cpu.P02, {overwriteMode: 'forbid'});
    let segments: readonly string[] = [];
    function segment(s: readonly string[]) {
      if (segments.length !== s.length || segments.some((x, i) => x !== s[i])) {
        fallback.segment(...(segments = s));
      }
    }
    for (const label of refsJson.labels) {
      if (!defined.has(label.name)) {
        segment(label.segments);
        fallback.org(label.org);
        fallback.label(label.name);
        if (autoImports.has(label.name)) fallback.export(label.name);
      }
    }
    // Constants defined with := are treated as labels for debug purposes
    for (const {name, value} of refsJson.assigns) {
      if (!defined.has(name)) {
        fallback.assign(name, value);
        if (autoImports.has(name)) {
          fallback.export(name);
        }
      }
    }
    for (const ref of refsJson.refs) {
      // TODO - I might run into problems if an expression has multiple
      // symbols and only one is redefined in the patch sources.  We may
      // need to mark _all_ conflated symbols as also relevant, and also
      // consider non-label assignments???  For now, don't worry about it.

      // NOTE: Handle PRG expansion here.
      const offset = ref.offset + (ref.offset >= 0x3c000 ? 0x40000 : 0);
      if (!isWritten(offset)) {
        segment(ref.segments);
        fallback.org(ref.org);
        if (ref.bytes === 1) {
          fallback.byte(ref.expr);
        } else if (ref.bytes === 2) {
          fallback.word(ref.expr);
        } else {
          throw new Error(`bad bytes: ${ref.bytes}`);
        }
      }
    }
    if (fallback.hasErrors()) throw new Error(formatErrors(fallback.getMessages()));
    return [patch, fallback.module()];
  }

//     const asm = new Assembler(Cpu.P02);
//     const toks = new TokenStream();
//     toks.enter(new Tokenizer(code, file));
//     this.pre = new Preprocessor(toks, asm);
//     while (this.pre.next()) {}
//   }

//   assemble(code: string, file: string, rom: Uint8Array) {
//     const asm = new Assembler(Cpu.P02);
//     const toks = new TokenStream();
//     toks.enter(new Tokenizer(code, file));
//     const pre = new Preprocessor(toks, asm, this.pre);
//     asm.tokens(pre);
//     const link = new Linker();
//     link.read(asm.module());
  
  // const asm = new ShimAssembler(flagFile, 'flags.s');
//console.log('Multiply16Bit:', asm.expand('Multiply16Bit').toString(16));
  parsed.messages.compress(); // pull this out to make writeData a pure function
  const prgCopy = rom.slice(16);

  const setAsm = ([patch, fallback]: [Module, Module]) => {
    parsed.modules.set(ASM, patch);
    parsed.modules.set(ASM_FALLBACK, fallback);
  };
  setAsm(asm('early'));
  parsed.writeData(prgCopy);

  const hasGraphics = spriteReplacements?.some((spr) => Sprite.isCustom(spr)) || false;

  // Serialize seed-affecting config (options stripped) for both the Name-Entry
  // boot screen hash/label and the full v2 ROM watermark read by /check.
  const seedCfg = ConfigGenerator.fromBinary(originalFlags.configGen.toBinary());
  seedCfg.options = undefined;
  const seedCfgBytes = seedCfg.toBinary();
  const cfgEncoded = bytesToBase64Url(seedCfgBytes);
  const cfgHash = configHashFromBytes(seedCfgBytes);
  let displayPresetName = log?.presetName;
  if (!displayPresetName) {
    if (predetermined?.fromArchipelago) {
      displayPresetName = 'Archipelago';
    } else if (seedCfg.hideConfig) {
      displayPresetName = 'Hidden';
    } else {
      for (const p of Preset.all()) {
        const pg = ConfigGenerator.fromBinary(new FlagSet(p.flagString).configGen.toBinary());
        pg.options = undefined;
        if (configHashFromBytes(pg.toBinary()) === cfgHash) {
          displayPresetName = p.name;
          break;
        }
      }
    }
  }
  const bootPresetName = displayPresetName || 'Custom';

  const crc = stampVersionSeedAndHash(
      rom, originalSeed, originalFlagString, prgCopy, hasGraphics, predetermined,
      {cfgHash, presetName: bootPresetName});

  // Do optional (unlocked) randomization now, using a child RNG so it never
  // perturbs main seed state or the race-fair CRC captured above.
  const optRandom = random.child();
  let customMusicPool: MusicSong[] | undefined;
  let customMusicFreeSegs: string[] = [];
  let customMusicFreeDecls: string[] = [];
  let customMusicNativeAddrs: number[] = [];
  let customMusicBaseArea: Uint8Array | undefined;

  if (!config.options.accessibility.disableMusic && customMusic?.enabled) {
    const pool: MusicSong[] = [];
    if (customMusic.includeBuiltin ?? true) {
      pool.push(...getBuiltinSongs());
    }
    if (customMusic.songs) {
      pool.push(...customMusic.songs);
    }
    for (const libText of customMusic.libraries || []) {
      const parsedSongs = await parseFtLibrary(libText, {
        enabledOnly: true,
        safeOnly: !(customMusic.includeUnsafe ?? false),
        validUses: VALID_USES,
      });
      pool.push(...parsedSongs);
    }
    if (pool.length > 0) {
      customMusicPool = pool;
      // Read vanilla 32-entry BGM pointer table from $18:$8c0c (PRG $30c0c).
      for (let i = 0; i < 32; i++) {
        const off = 0x30c0c + i * 2;
        customMusicNativeAddrs.push(origPrg[off] | (origPrg[off + 1] << 8));
      }
      // Build 256-entry default area music table from parsed locations.
      customMusicBaseArea = new Uint8Array(0x100);
      for (const loc of parsed.locations) {
        if (loc && loc.id >= 0 && loc.id < 0x100) {
          customMusicBaseArea[loc.id] = loc.bgm & 0xff;
        }
      }

      // Dynamically discover completely blank 8KB map-plane tail banks in prgCopy
      // so custom music never collides with compressMapData() or future map growth.
      // Note: banks $3a:$a000 and $3b:$a000 are reserved for the 32x16x32 speed tables (_EXPAND_SPEEDS).
      customMusicFreeSegs = ['39'];
      customMusicFreeDecls = [];
      const candidateBanks = [
        0x33, 0x34, 0x35, 0x36, 0x37,
        0x2b, 0x2c, 0x2d, 0x2e, 0x2f,
        0x24, 0x25, 0x26, 0x27,
      ];
      for (const b of candidateBanks) {
        const slice = prgCopy.subarray(b * 0x2000, (b + 1) * 0x2000);
        let blank00 = true;
        let blankFF = true;
        for (let k = 0; k < slice.length; k++) {
          if (slice[k] !== 0x00) blank00 = false;
          if (slice[k] !== 0xff) blankFF = false;
          if (!blank00 && !blankFF) break;
        }
        if (blank00 || blankFF) {
          const segName = (b % 2 === 0)
            ? `${b.toString(16).padStart(2, '0')}:a`
            : b.toString(16).padStart(2, '0');
          customMusicFreeSegs.push(segName);
          customMusicFreeDecls.push(`FREE "${segName}" [$a000, $c000)`);
        }
      }
    }
  } else if (!musicLocked && config.fun.randomizeMusic) {
    shuffleMusic(parsed, flags, optRandom);
  }
  if (config.options.accessibility.disableMusic) {
    noMusic(parsed);
  }
  if (!palettesLocked && config.fun.paletteSwapBackgrounds) {
    shufflePalettes(parsed, flags, optRandom);
  }

  // Remap ObjectData speeds to the 32-speed expanded table and attach bank $3a/$3b + Atan2_32 tables.
  remapObjectSpeedsForExpanded(parsed, Boolean(config.enemies.nerfMado2));
  parsed.modules.set(SPEED_TABLES, buildExpandedSpeedTables(parsed));

  // Do this very late, since it's low-level on the locations.  Need to wait
  // until after the metalocations have been written back to the locations.
  fixSkippableExits(parsed);

  if (customMusicPool && customMusicBaseArea) {
    const musicRng = optRandom.child();
    const maxMusicRetries = 8;
    for (let attempt = 0; attempt < maxMusicRetries; attempt++) {
      const plan = selectCrystalisSongs(customMusicPool, musicRng.child(), {
        includeDiverse: customMusic!.includeDiverse ?? false,
        includeUnsafe: customMusic!.includeUnsafe ?? false,
        shuffleRegions: customMusic!.shuffleRegions ?? Boolean(config.fun.randomizeMusic),
      });
      const customMusicAsm =
        customMusicFreeDecls.join('\n') + '\n' +
        emitCrystalisMusicAsm(plan, customMusicBaseArea, customMusicNativeAddrs, customMusicFreeSegs);
      setAsm(asm('late', customMusicAsm));
      try {
        parsed.writeData();
        if (log) log.musicLog = plan.log;
        if (parsed.spoiler) {
          parsed.spoiler.musicTracklist.length = 0;
          parsed.spoiler.musicTracklist.push(...plan.log.split('\n').filter(Boolean));
        }
        break;
      } catch (err: any) {
        if (attempt + 1 >= maxMusicRetries || !String(err?.message || err).includes('Could not find space')) {
          throw err;
        }
      }
    }
  } else {
    setAsm(asm('late'));
    parsed.writeData();
  }
  if (log && parsed.debugInfo) {
    const {VANILLA_LABELS} = await import('./vanillalabels');
    const {labels, modules} = parsed.debugInfo;
    log.labels =
        mergeLabels(VANILLA_LABELS, labels, modules, parsed.modules.get(ASM)!);
  }

  // Patch graphics and update any metasprites after everything is done so the hashes will match
  const sprites = spriteReplacements ? spriteReplacements : [];
  patchGraphics(rom.subarray(0x10), sprites);

  // Append the full v2 watermark in trailing overdump space past the end of CHR (0 bytes of PRG).
  const wmVersion = version.STATUS === 'unstable'
    ? version.HASH.substring(0, 7).padStart(7, '0').toLowerCase()
    : version.VERSION.substring(0, 12).trim().toLowerCase();
  const outRom = appendWatermark(rom, {
    version: wmVersion,
    seed: originalSeed.toString(16).padStart(8, '0').toLowerCase(),
    crc: crc.toString(16).padStart(8, '0').toLowerCase(),
    cfg: cfgEncoded,
    cfgHash,
    name: displayPresetName,
  });

  // TODO - optional flags can possibly go here, but MUST NOT use parsed.prg!
  if (log) log.rom = parsed;
  return [outRom, crc];
}

function misc(rom: Rom, flags: FlagSet, random: Random, predetermined?: ShuffleData) {
// TODO - remove hack to visualize maps from the console...
// (Object.getPrototypeOf(rom.locations[0]) as any).show = function(ts: typeof rom.metatilesets.river) {
//   console.log(Maze.from(this, random, ts).show());
// };

  const {} = {rom, flags, random} as any;
  // NOTE: we still need to do some work actually adjusting
  // message texts to prevent line overflow, etc.  We should
  // also make some hooks to easily swap out items where it
  // makes sense.
  rom.messages.parts[2][2].text = `
{01:Akahana} is handed a statue.#
Thanks for finding that.
I was totally gonna sell
it for tons of cash.#
Here, have this lame
[29:Gas Mask] or something.`;
  // TODO - would be nice to add some more (higher level) markup,
  // e.g. `${describeItem(slotNum)}`.  We could also add markup
  // for e.g. `${sayWant(slotNum)}` and `${sayThanks(slotNum)}`
  // if we shuffle the wanted items.  These could be randomized
  // in various ways, as well as having some additional bits like
  // wantAuxiliary(...) for e.g. "the kirisa plant is ..." - then
  // it could instead say "the statue of onyx is ...".
  rom.messages.parts[0][0xe].text = `It's dangerous to go alone! Take this.`;
  rom.messages.parts[0][0xe].fixText();
  if (predetermined?.fromArchipelago) {
    // Generic Archipelago item pickup message (01:02, referenced by APItemMessagePart/Id).
    rom.messages.parts[1][2].text = `You've found an APItem!`;
    rom.messages.parts[1][2].fixText();
  } else if (flags.config.crowdControl) {
    rom.messages.parts[1][2].text =
        `      Ah shucks.\n Somehow you've done it\nand lost a level. So sad.\n`;
  }
};

function shuffleShops(rom: Rom, _flags: FlagSet, random: Random, predetermined?: ShuffleData): void {
  const shops: {[type: number]: {contents: number[], shops: Shop[]}} = {
    [ShopType.ARMOR]: {contents: [], shops: []},
    [ShopType.TOOL]: {contents: [], shops: []},
  };
  // Read all the contents.
  for (const shop of rom.shops) {
    if (!shop.used || shop.location === 0xff) continue;
    const data = shops[shop.type];
    if (data) {
      data.contents.push(...shop.contents.filter(x => x !== 0xff));
      data.shops.push(shop);
      shop.contents = [];
    }
  }
  // Shuffle the contents.  Pick order to drop items in.
  for (const [typeStr, data] of Object.entries(shops)) {
    const shopType = Number(typeStr);
    if (predetermined?.shopInventories.size && shopType === ShopType.TOOL) {
      for (const shop of data.shops) {
        const inv = predetermined.shopInventories.get(shop.location);
        if (inv) shop.contents = [...inv];
      }
      continue;
    }
    let slots: Shop[] | null = null;
    const items = [...data.contents];
    random.shuffle(items);
    while (items.length) {
      if (!slots || !slots.length) {
        if (slots) items.shift();
        slots = [...data.shops, ...data.shops, ...data.shops, ...data.shops];
        random.shuffle(slots);
      }
      const item = items[0];
      const shop = slots[0];
      if (shop.contents.length < 4 && !shop.contents.includes(item)) {
        shop.contents.push(item);
        items.shift();
      }
      slots.shift();
    }
  }
  // Sort and add 0xff's
  for (const data of Object.values(shops)) {
    for (const shop of data.shops) {
      while (shop.contents.length < 4) shop.contents.push(0xff);
      shop.contents.sort((a, b) => a - b);
    }
  }
}

function noMusic(rom: Rom): void {
  for (const m of [...rom.locations, ...rom.bosses.musics]) {
    m.bgm = 0;
  }
}

function shuffleMusic(rom: Rom, _flags: FlagSet, random: Random): void {
  interface HasMusic { bgm: number; }
  const musics = new DefaultMap<unknown, HasMusic[]>(() => []);
  const all = new Set<number>();
  for (const l of rom.locations) {
    if (l.id === 0x5f || l.id === 0 || !l.used) continue; // skip start and dyna
    const music = l.musicGroup;
    all.add(l.bgm);
    musics.get(music).push(l);
  }
  for (const b of rom.bosses.musics) {
    musics.set(b, [b]);
    all.add(b.bgm);
  }
  const list = [...all];
  const updated = new Set<HasMusic>();
  for (const partition of musics.values()) {
    const value = random.pick(list);
    for (const music of partition) {
      music.bgm = value;
      updated.add(music);
    }
  }
}

function buffDyna(rom: Rom, _flags: FlagSet): void {
  rom.objects[0xb8].collisionPlane = 4;
  rom.objects[0xb8].immobile = true;
  rom.objects[0xb9].collisionPlane = 4;
  rom.objects[0xb9].immobile = true;
  // rom.objects[0x33].collisionPlane = 2;
  rom.adHocSpawns[0x28].slotRangeLower = 0x1c; // counter
  rom.adHocSpawns[0x29].slotRangeUpper = 0x1c; // laser
  rom.adHocSpawns[0x2a].slotRangeUpper = 0x1c; // bubble
}

function blackoutMode(rom: Rom) {
  const indoors = new Set([
    rom.metatilesets.cave.tilesetId,
    rom.metatilesets.fortress.tilesetId,
    rom.metatilesets.iceCave.tilesetId,
    rom.metatilesets.labyrinth.tilesetId,
    rom.metatilesets.pyramid.tilesetId,
  ]);
  for (const loc of rom.locations) {
    if (indoors.has(loc.tileset)) loc.tilePalettes.fill(0x9a);
  }
}

// Stamp the ROM
export function stampVersionSeedAndHash(rom: Uint8Array,
                                        seed: number,
                                        flagString: string,
                                        early: Uint8Array,
                                        hasGraphics: boolean,
                                        predetermined?: ShuffleData,
                                        v2Meta?: {cfgHash: string; presetName?: string}): number {
  // Use up to 26 bytes starting at PRG $25ea8
  // Would be nice to store (1) commit, (2) flags, (3) seed, (4) hash
  // We can use base64 encoding to help some...
  // For now just stick in the commit and seed in simple hex
  const crc = crc32(early);
  const crcString = crc.toString(16).padStart(8, '0').toUpperCase();
  const hash = version.STATUS === 'unstable' ?
      version.HASH.substring(0, 7).padStart(7, '0').toUpperCase() + '     ' :
      version.VERSION.substring(0, 12).padEnd(12, ' ');
  const seedStr = seed.toString(16).padStart(8, '0').toUpperCase();
  const embed = (addr: number, ...values: (string|number)[]) => {
    addr += 0x10;
    for (const value of values) {
      if (typeof value === 'string') {
        for (const c of value) {
          rom[addr++] = c.charCodeAt(0);
        }
      } else if (typeof value === 'number') {
        rom[addr++] = value;
      } else {
        throw new Error(`Bad value: ${value}`);
      }
    }
  };
  const intercalate = (s1: string, s2: string): string => {
    const out = [];
    for (let i = 0; i < s1.length || i < s2.length; i++) {
      out.push(s1[i] || ' ');
      out.push(s2[i] || ' ');
    }
    return out.join('');
  };

  embed(0x277cf, intercalate('  VERSION     SEED      ',
                             `  ${hash}${seedStr}`));

  if (v2Meta) {
    const blk = formatBootConfigBlock(v2Meta.cfgHash, v2Meta.presetName);
    embed(0x277ff, intercalate(blk.row1, blk.row2));
  } else {
    let extraFlags;
    if (flagString.length > 46) {
      if (flagString.length > 92) throw new Error('Flag string way too long!');
      extraFlags = flagString.substring(46, 92).padEnd(46, ' ');
      flagString = flagString.substring(0, 46);
    }
    flagString = flagString.padEnd(46, ' ');
    embed(0x277ff, intercalate(flagString.substring(0, 23), flagString.substring(23)));
    if (extraFlags) {
      embed(0x2782f, intercalate(extraFlags.substring(0, 23), extraFlags.substring(23)));
    }
  }
  if (hasGraphics) {
    // 7e is the SP char denoting a Sprite Pack was applied
    embed(0x27883, 0x7e);
  }
  embed(0x27885, intercalate(crcString.substring(0, 4), crcString.substring(4)));

  // embed(0x25ea8, `v.${hash}   ${seed}`);
  if (predetermined?.fromArchipelago) {
    embed(0x25715, 'ARCHIPELAGO');
  } else {
    embed(0x25716, 'RANDOMIZER');
  }
  if (version.STATUS === 'unstable') embed(0x2573c, 'BETA');
  // NOTE: it would be possible to add the hash/seed/etc to the title
  // page as well, but we'd need to replace the unused letters in bank
  // $1d with the missing numbers (J, Q, W, X), as well as the two
  // weird squares at $5b and $5c that don't appear to be used.  Together
  // with using the letter 'O' as 0, that's sufficient to cram in all the
  // numbers and display arbitrary hex digits.

  return crc;
}

function updateTablesPreCommit(rom: Rom, flags: FlagSet) {
  const config = flags.config;
  // Change some enemy scaling from the default, if flags ask for it.
  if (config.enemies.initialEnemyDamageScalingFactor < 1) {
    rom.scaling.setPhpFormula(s => 16 + 6 * s);
  }
  rom.scaling.setExpScalingFactor(config.enemies.expScalingFactor);

  // Update the coin drop buckets (goes with enemy stat recomputations
  // in postshuffle.s)
  if (!config.glitches.shopGlitch) {
    // bigger gold drops if no shop glitch, particularly at the start
    // - starts out fibonacci, then goes linear at 600
    rom.coinDrops.values = [
        0,   5,  10,  15,  25,  40,  65,  105,
      170, 275, 445, 600, 700, 800, 900, 1000,
    ];
  } else {
    // this table is basically meaningless b/c shop glitch
    rom.coinDrops.values = [
        0,   1,   2,   4,   8,  16,  30,  50,
      100, 200, 300, 400, 500, 600, 700, 800,
    ];
  }

  if (config.items.balancedArmorDefense) {
    // Update shield and armor defense values.
    // Some of the "middle" shields are 2 points weaker than the corresponding
    // armors.  If we instead average the shield/armor values and bump +1 for
    // the carapace level, we get a pretty decent progression: 3, 6, 9, 13, 18,
    // which is +3, +3, +3, +4, +5.
    rom.items.CarapaceShield.defense = rom.items.TannedHide.defense = 3;
    rom.items.PlatinumShield.defense = rom.items.BronzeArmor.defense = 9;
    rom.items.MirroredShield.defense = rom.items.PlatinumArmor.defense = 13;
    // For the high-end armors, we want to balance out the top three a bit
    // better.  Sacred shield already has lower defense (16) than the previous
    // one, as does battle armor (20), so we leave them be.  Psychos are
    // demoted from 32 to 20, and the no-extra-power armors get the 32.
    rom.items.PsychoArmor.defense = rom.items.PsychoShield.defense = 20;
    rom.items.CeramicSuit.defense = rom.items.BattleShield.defense = 32;
  }
  for (const [itemId, def] of config.items.armorDefense) {
    if (itemId >= 0x0d && itemId <= 0x14) {
      rom.items.shieldDefense[itemId - 0x0c] = def;
    } else if (itemId >= 0x15 && itemId <= 0x1c) {
      rom.items.armorDefense[itemId - 0x14] = def;
    }
  }
}

const rescaleShops = (rom: Rom, random?: Random) => {
  // Populate rescaled prices into the various rom locations.
  // Specifically, we read the available item IDs out of the
  // shop tables and then compute new prices from there.
  // If `random` is passed then the base price to buy each
  // item at any given shop will be adjusted to anywhere from
  // 50% to 150% of the base price.  The pawn shop price is
  // always 50% of the base price.

  for (const shop of rom.shops) {
    if (shop.type === ShopType.PAWN) continue;
    for (let i = 0, len = shop.prices.length; i < len; i++) {
      if (shop.contents[i] < 0x80) {
        shop.prices[i] = random ? random.nextNormal(1, 0.3, 0.5, 1.5) : 1;
      } else if (shop.type !== ShopType.INN) {
        shop.prices[i] = 0;
      } else {
        // just set the one price
        shop.prices[i] = random ? random.nextNormal(1, 0.5, 0.375, 1.625) : 1;
      }
    }
  }
  // Also fill the scaling tables.
  const diff = seq(48 /*asm.expand('ScalingLevels')*/, x => x);
  rom.shops.rescale = true;
  // Tool shops scale as 2 ** (Diff / 10), store in 8ths
  rom.shops.toolShopScaling = diff.map(d => Math.round(8 * (2 ** (d / 10))));
  // Armor shops scale as 2 ** ((47 - Diff) / 12), store in 8ths
  rom.shops.armorShopScaling =
      diff.map(d => Math.round(8 * (2 ** ((47 - d) / 12))));

  // Set the item base prices.
  for (let i = 0x0d; i < 0x27; i++) {
    rom.items[i].basePrice = BASE_PRICES[i];
  }
 
 // TODO - separate flag for rescaling monsters???
};

// Map of base prices.  (Tools are positive, armors are ones-complement.)
const BASE_PRICES: {[itemId: number]: number} = {
  // Armors
  0x0d: 4,    // carapace shield
  0x0e: 16,   // bronze shield
  0x0f: 50,   // platinum shield
  0x10: 325,  // mirrored shield
  0x11: 1000, // ceramic shield
  0x12: 2000, // sacred shield
  0x13: 4000, // battle shield
  0x15: 6,    // tanned hide
  0x16: 20,   // leather armor
  0x17: 75,   // bronze armor
  0x18: 250,  // platinum armor
  0x19: 1000, // soldier suit
  0x1a: 4800, // ceramic suit
  // Tools
  0x1d: 25,   // medical herb
  0x1e: 30,   // antidote
  0x1f: 45,   // lysis plant
  0x20: 40,   // fruit of lime
  0x21: 36,   // fruit of power
  0x22: 200,  // magic ring
  0x23: 150,  // fruit of repun
  0x24: 65,   // warp boots
  0x26: 300,  // opel statue
  // 0x31: 50, // alarm flute
};

/////////
/////////
/////////

// const identifyKeyItemsForDifficultyBuffs = (rom: Rom) => {
//   // // Tag key items for difficulty buffs
//   // for (const get of rom.itemGets) {
//   //   const item = ITEMS.get(get.itemId);
//   //   if (!item || !item.key) continue;
//   //   get.key = true;
//   // }
//   // // console.log(report);
//   for (let i = 0; i < 0x49; i++) {
//     // NOTE - special handling for alarm flute until we pre-patch
//     const unique = (rom.prg[0x20ff0 + i] & 0x40) || i === 0x31;
//     const bit = 1 << (i & 7);
//     const addr = 0x1e110 + (i >>> 3);
//     rom.prg[addr] = rom.prg[addr] & ~bit | (unique ? bit : 0);
//   }
// };

// When dealing with constraints, it's basically ksat
//  - we have a list of requirements that are ANDed together
//  - each is a list of predicates that are ORed together
//  - each predicate has a continuation for when it's picked
//  - need a way to thin the crowd, efficiently check compat, etc
// Predicate is a four-element array [pat0,pat1,pal2,pal3]
// Rather than a continuation we could go through all the slots again

// class Constraints {
//   constructor() {
//     // Array of pattern table options.  Null indicates that it can be anything.
//     //
//     this.patterns = [[null, null]];
//     this.palettes = [[null, null]];
//     this.flyers = 0;
//   }

//   requireTreasureChest() {
//     this.requireOrderedSlot(0, TREASURE_CHEST_BANKS);
//   }

//   requireOrderedSlot(slot, set) {

//     if (!this.ordered) {

//     }
// // TODO
//     this.pat0 = intersect(this.pat0, set);

//   }

// }

// const intersect = (left, right) => {
//   if (!right) throw new Error('right must be nontrivial');
//   if (!left) return right;
//   const out = new Set();
//   for (const x of left) {
//     if (right.has(x)) out.add(x);
//   }
//   return out;
// }


// useful for debug even if not currently used
const [] = [hex];
