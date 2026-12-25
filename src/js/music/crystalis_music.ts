/**
 * Crystalis custom music track selector and js65 assembly generator.
 *
 * Adapted from CrystalisMusicRandoLib (CrystalisImporter.cs) by therealquantam.
 * Uses js65 relocatable chunks instead of manual bank bin-packing.
 */

import { Random } from '../random';
import { FtmBinary } from './ftm_binary';
import { FtModule, MusicSong } from './library';

export const NUM_SONGS = 0x4f;
export const NUM_BUILTIN_SONGS = 0x20;
export const BOSS_MUSIC_COUNT = 7;
export const PRIMARY_SQUARE_CHAN = 0;

export const BUILTIN_SONG_NAMES: ReadonlyArray<string | null> = [
  'Silence',
  'Fields',
  null,
  'Poison Swamp',
  'Desert',
  null,
  'Ocean Waves',
  'Underground Rivers',
  'Fortress',
  'One Hope',
  'The End Day',
  'Title Screen',
  'Emperor Draygon',
  'Shyron',
  'Fortune Telling',
  'Portoa Royalty',
  null,
  'Earth Cave',
  'Boss Battle',
  'Power Increase',
  'Final Confrontation',
  'Tower in the Sky',
  'Town',
  'Ice Cave',
  'Inner Mountains',
  'Pyramids',
  'Ending Part 3',
  'Mesia',
  'Ending Part 2',
  'Ending Part 1',
  'Ominous Introduction',
  'Activation',
  'Town 2',
  'Town 3',
  'Town 4',
  'Town 5',
  null, // $24 reserved: randomizer uses $a4 to stop music for stats screen
  'Boss 2',
  'Boss 3',
];

export const USES_SONG_INDICES: Readonly<Record<string, readonly number[]>> = {
  Overworld: [0x01, 0x04],
  Dungeon: [0x03, 0x07, 0x08, 0x11, 0x15, 0x17, 0x18, 0x19],
  Sea: [0x06],
  Draygon: [0x0c],
  Mesia: [0x1b],
  Town: [0x0d, 0x16, 0x20, 0x21, 0x22, 0x23],
  Boss: [0x14, 0x12, 0x25, 0x26],
  Credits: [0x1c],
};

export const VALID_USES: ReadonlySet<string> = new Set(Object.keys(USES_SONG_INDICES));

export interface RegionInfo {
  readonly name: string;
  readonly usage: string;
  readonly locationIds: readonly number[];
}

function expandRanges(ranges: ReadonlyArray<readonly number[]>): number[] {
  const out: number[] = [];
  for (const r of ranges) {
    if (r.length === 1) {
      out.push(r[0]);
    } else if (r.length === 2) {
      for (let i = r[0]; i < r[1]; i++) out.push(i);
    } else {
      out.push(...r);
    }
  }
  return out;
}

/**
 * Coherent region groupings for area music assignment.
 * Shyron ($8c + its shops $f2..$f7) is included as a single unified Town region
 * so its shops remain recognizable as Shyron by ear even when randomized.
 */
export const REGION_INFOS: readonly RegionInfo[] = [
  {name: 'Leaf', usage: 'Town', locationIds: expandRanges([[0x01, 0x03], [0xc0, 0xc6]])},
  {name: 'Valley of Wind', usage: 'Dungeon', locationIds: expandRanges([[0x04, 0x0b], [0x0c], [0x0e]])},
  {name: 'Mt Sabre West', usage: 'Dungeon', locationIds: expandRanges([[0x11], [0x20, 0x28]])},
  {name: 'Brynmaer', usage: 'Town', locationIds: expandRanges([[0x18], [0xc6, 0xcc]])},
  {name: 'Mt Sabre North', usage: 'Dungeon', locationIds: expandRanges([[0x28, 0x35], [0x38], [0x39]])},
  {name: 'Swamp', usage: 'Dungeon', locationIds: [0x1a]},
  {name: 'Amazones', usage: 'Town', locationIds: expandRanges([[0x1b], [0xd1, 0xd5], [0xe2]])},
  {name: 'Oak', usage: 'Town', locationIds: expandRanges([[0x1c], [0xcd, 0xd1]])},
  {name: 'Nadare', usage: 'Town', locationIds: expandRanges([[0x3c, 0x3f], [0xd5]])},
  {name: 'Kirisa Plant Cave', usage: 'Dungeon', locationIds: expandRanges([[0x44, 0x47]])},
  {name: 'Fog Lamp Cave', usage: 'Dungeon', locationIds: expandRanges([[0x48, 0x50]])},
  {name: 'Portoa', usage: 'Town', locationIds: expandRanges([[0x50, 0x51, 0xd6, 0xd7], [0xd9, 0xdf], [0xe0]])},
  {name: 'Boat House', usage: 'Sea', locationIds: [0x61]},
  {name: 'Zombie', usage: 'Town', locationIds: [0x65, 0xe8, 0xe9]},
  {name: 'Evil Spirit Island', usage: 'Dungeon', locationIds: expandRanges([[0x68, 0x6c]])},
  {name: 'Sabera Palace', usage: 'Dungeon', locationIds: expandRanges([[0x6c, 0x70]])},
  {name: 'Joel', usage: 'Town', locationIds: expandRanges([[0x71], [0x70], [0xe3, 0xe8]])},
  {name: 'Swan', usage: 'Town', locationIds: expandRanges([[0x72, 0x74], [0xeb, 0xf2]])},
  {name: 'Mt Hydra', usage: 'Dungeon', locationIds: expandRanges([[0x7c, 0x89]])},
  {name: 'Styx', usage: 'Dungeon', locationIds: expandRanges([[0x88, 0x8b]])},
  {name: 'Shyron', usage: 'Town', locationIds: expandRanges([[0x8c], [0xf2, 0xf8]])},
  {name: 'Goa', usage: 'Town', locationIds: expandRanges([[0x8e], [0xbb, 0xc0]])},
  {name: 'Desert', usage: 'Overworld', locationIds: expandRanges([[0x90], [0x92], [0x95, 0x99]])},
  {name: 'Goa Fortress 1&2', usage: 'Dungeon', locationIds: expandRanges([[0xa8, 0xad]])},
  {name: 'Goa Fortress 3&4', usage: 'Dungeon', locationIds: expandRanges([[0xad, 0xbb]])},
  {name: 'Oasis', usage: 'Dungeon', locationIds: [0x8f, 0x91, 0xb8]},
  {name: 'Sahara', usage: 'Town', locationIds: expandRanges([[0x93, 0x95], [0xf8, 0xfc]])},
  {name: 'Pyramid', usage: 'Dungeon', locationIds: expandRanges([[0x9c, 0xa0]])},
  {name: 'Crypt', usage: 'Dungeon', locationIds: expandRanges([[0xa0, 0xa7]])},
  {name: 'Tower', usage: 'Dungeon', locationIds: expandRanges([[0x58, 0x5e]])},
];

export function getBuiltinSongs(): MusicSong[] {
  const out: MusicSong[] = [];
  for (const [usage, idcs] of Object.entries(USES_SONG_INDICES)) {
    for (const idx of idcs) {
      if (idx >= NUM_BUILTIN_SONGS) continue;
      const name = BUILTIN_SONG_NAMES[idx];
      if (!name) continue;
      out.push({
        engine: 'native',
        number: idx,
        title: `Crystalis - ${idx.toString(16)}. ${name}`,
        author: 'Yoko Osaka',
        tags: new Set(),
        enabled: true,
        uses: new Set([usage]),
        primarySquareChan: 0,
        streamingSafe: true,
        module: null,
      });
    }
  }
  return out;
}

export interface CrystalisMusicPlan {
  readonly songMap: Map<number, MusicSong>;
  readonly regionSongs: Map<number, number>; // regionIdx -> songIdx
  readonly bossSongs: number[]; // length BOSS_MUSIC_COUNT
  readonly log: string;
}

export interface SelectMusicOptions {
  includeDiverse?: boolean;
  includeUnsafe?: boolean;
  /**
   * When true (default), reassigns each REGION_INFOS region and boss independently
   * across slots in its usage category. When false, performs pure track-for-track
   * replacement (maps keep their vanilla BGM slot assignments).
   */
  shuffleRegions?: boolean;
}

export function selectCrystalisSongs(
  allSongs: readonly MusicSong[],
  random: Random,
  opts: SelectMusicOptions = {},
): CrystalisMusicPlan {
  const includeDiverse = opts.includeDiverse ?? false;
  const includeUnsafe = opts.includeUnsafe ?? false;
  const shuffleRegions = opts.shuffleRegions ?? true;

  // Filter pool
  const pool = allSongs.filter(s =>
    s.enabled &&
    (includeUnsafe || s.streamingSafe) &&
    (includeDiverse || !s.tags.has('diverse')),
  );

  // Split by usage
  const byUsage = new Map<string, MusicSong[]>();
  for (const usage of Object.keys(USES_SONG_INDICES)) byUsage.set(usage, []);
  for (const song of pool) {
    for (const u of song.uses) {
      byUsage.get(u)?.push(song);
    }
  }

  // Select songs per usage
  const songMap = new Map<number, MusicSong>();
  for (const [usage, slotIdcs] of Object.entries(USES_SONG_INDICES)) {
    const candidates = byUsage.get(usage) ?? [];
    if (candidates.length === 0) continue;
    const needed = slotIdcs.length;
    const reps = Math.max(1, Math.ceil(needed / candidates.length));
    const bag: MusicSong[] = [];
    for (let r = 0; r < reps; r++) bag.push(...candidates);
    random.shuffle(bag);
    const chosen = bag.slice(0, needed);

    // Pin built-in tracks to their original indices so loop/continue behavior works
    for (const s of chosen) {
      if (s.engine === 'native') songMap.set(s.number, s);
    }
    let slotPtr = 0;
    for (const s of chosen) {
      if (s.engine === 'native') continue;
      while (slotPtr < slotIdcs.length && songMap.has(slotIdcs[slotPtr])) slotPtr++;
      if (slotPtr < slotIdcs.length) {
        songMap.set(slotIdcs[slotPtr++], s);
      }
    }
  }

  // Assign regions to song indices in their usage bucket (skipped when shuffleRegions is false)
  const regionSongs = new Map<number, number>();
  if (shuffleRegions) {
    const regionsByUsage = new Map<string, number[]>();
    for (const usage of Object.keys(USES_SONG_INDICES)) regionsByUsage.set(usage, []);
    for (let rIdx = 0; rIdx < REGION_INFOS.length; rIdx++) {
      regionsByUsage.get(REGION_INFOS[rIdx].usage)?.push(rIdx);
    }
    for (const [usage, rIdcs] of regionsByUsage.entries()) {
      if (rIdcs.length === 0) continue;
      // Only pick from slots that actually got a song assigned
      const availSlots = USES_SONG_INDICES[usage].filter(idx => songMap.has(idx));
      if (availSlots.length === 0) continue;
      const reps = Math.max(1, Math.ceil(rIdcs.length / availSlots.length));
      const bag: number[] = [];
      for (let r = 0; r < reps; r++) bag.push(...availSlots);
      random.shuffle(bag);
      for (let i = 0; i < rIdcs.length; i++) {
        regionSongs.set(rIdcs[i], bag[i]);
      }
    }
  }

  // Assign boss songs (skip slot 0 = Final Confrontation, matching CrystalisImporter.cs)
  const bossSlots = USES_SONG_INDICES.Boss.slice(1).filter(idx => songMap.has(idx));
  const bossSongs: number[] = [];
  if (shuffleRegions && bossSlots.length > 0) {
    const reps = Math.max(1, Math.ceil(BOSS_MUSIC_COUNT / bossSlots.length));
    const bag: number[] = [];
    for (let r = 0; r < reps; r++) bag.push(...bossSlots);
    random.shuffle(bag);
    bossSongs.push(...bag.slice(0, BOSS_MUSIC_COUNT));
  } else {
    for (let i = 0; i < BOSS_MUSIC_COUNT; i++) bossSongs.push(0x12);
  }

  // Build readable log
  const logLines: string[] = ['Selected Songs:'];
  const sortedSlots = [...songMap.keys()].sort((a, b) => a - b);
  for (const idx of sortedSlots) {
    const s = songMap.get(idx)!;
    const auth = s.author ? ` (${s.author})` : '';
    const slotName = BUILTIN_SONG_NAMES[idx] ?? `Slot $${idx.toString(16)}`;
    logLines.push(`- $${idx.toString(16).padStart(2, '0')} (${slotName}): ${s.title}${auth}`);
  }
  if (regionSongs.size > 0) {
    logLines.push('', 'Selected Region Songs:');
    for (let rIdx = 0; rIdx < REGION_INFOS.length; rIdx++) {
      const sIdx = regionSongs.get(rIdx);
      if (sIdx != null) {
        logLines.push(`- ${REGION_INFOS[rIdx].name}: ${songMap.get(sIdx)?.title ?? `$${sIdx.toString(16)}`}`);
      }
    }
  }

  return {
    songMap,
    regionSongs,
    bossSongs,
    log: logLines.join('\n'),
  };
}

/**
 * Emits all custom FTM modules and Crystalis music tables as relocatable js65 assembly.
 *
 * `nativeSongAddrs` supplies the vanilla 16-bit addresses ($8c0c..$bff0) for built-in songs 0..31.
 * `baseAreaMusic` is the 256-byte default location -> song index table (from Rom.locations).
 */
export function emitCrystalisMusicAsm(
  plan: CrystalisMusicPlan,
  baseAreaMusic: Uint8Array,
  nativeSongAddrs: readonly number[],
  freeSegments: readonly string[],
): string {
  // Collect unique custom modules and songs referencing each
  const modLabels = new Map<FtModule, string>();
  const modSongs = new Map<FtModule, MusicSong[]>();
  let modCounter = 0;

  for (const song of plan.songMap.values()) {
    if (!song.module) continue;
    if (!modLabels.has(song.module)) {
      modLabels.set(song.module, `FtMod_${modCounter++}`);
      modSongs.set(song.module, []);
    }
    modSongs.get(song.module)!.push(song);
  }

  const parts: string[] = [];

  // 1. Emit each unique custom FT module as a .reloc chunk for js65 bin-packing + relocation
  for (const [mod, label] of modLabels.entries()) {
    const ftm = new FtmBinary(mod.data, mod.startAddr, 5);
    const swapped = new Set<number>();
    for (const s of modSongs.get(mod)!) {
      if (s.primarySquareChan !== PRIMARY_SQUARE_CHAN && !swapped.has(s.number)) {
        ftm.swapSquareChans(s.number);
        swapped.add(s.number);
      }
    }
    parts.push(ftm.emitJs65(label, freeSegments));
  }

  // 2. Emit FtSongMap ($4f * 2 bytes) and FtSongModAddrTbl ($4f * 2 bytes)
  const songMapLines: string[] = ['FtSongMap:'];
  const modAddrLines: string[] = ['FtSongModAddrTbl:'];
  for (let i = 0; i < NUM_SONGS; i++) {
    const song = plan.songMap.get(i);
    if (!song) {
      if (i < NUM_BUILTIN_SONGS && (nativeSongAddrs[i] ?? 0) !== 0) {
        // Keep unshuffled built-in song (e.g. Title, Power Increase, Ending, etc.)
        songMapLines.push(`  .byte $19, $${i.toString(16).padStart(2, '0')}`);
        modAddrLines.push(`  .word $${(nativeSongAddrs[i] ?? 0).toString(16).padStart(4, '0')}`);
      } else {
        songMapLines.push(`  .byte $00, $ff`);
        modAddrLines.push(`  .word $0000`);
      }
    } else if (song.engine === 'native' || !song.module) {
      songMapLines.push(`  .byte $19, $${song.number.toString(16).padStart(2, '0')}`);
      modAddrLines.push(`  .word $${(nativeSongAddrs[song.number] ?? 0).toString(16).padStart(4, '0')}`);
    } else {
      const label = modLabels.get(song.module)!;
      // Bank byte is inverted ($ff - bank === bank ^ $ff) so bit 7 = 1 signals FT engine vs native bank $19
      songMapLines.push(`  .byte $ff - (^${label}), $${song.number.toString(16).padStart(2, '0')}`);
      modAddrLines.push(`  .word ${label}`);
    }
  }

  // 3. Area music table ($100 bytes)
  const areaTable = baseAreaMusic.slice(0, 0x100);
  for (const [rIdx, sIdx] of plan.regionSongs.entries()) {
    for (const locId of REGION_INFOS[rIdx].locationIds) {
      if (locId >= 0 && locId < 0x100) areaTable[locId] = sIdx & 0xff;
    }
  }
  const areaLines: string[] = ['FtAreaMusicTable:'];
  for (let i = 0; i < 0x100; i += 16) {
    const row = Array.from(areaTable.subarray(i, i + 16), b => `$${b.toString(16).padStart(2, '0')}`);
    areaLines.push(`  .byte ${row.join(', ')}`);
  }

  // 4. Boss music table (32 bytes, 7 populated)
  const bossBytes = new Uint8Array(32);
  bossBytes.fill(0x12);
  for (let i = 0; i < Math.min(plan.bossSongs.length, BOSS_MUSIC_COUNT); i++) {
    bossBytes[i] = plan.bossSongs[i] & 0xff;
  }
  const bossLines: string[] = [
    'FtBossMusicTable:',
    `  .byte ${Array.from(bossBytes.subarray(0, 16), b => `$${b.toString(16).padStart(2, '0')}`).join(', ')}`,
    `  .byte ${Array.from(bossBytes.subarray(16, 32), b => `$${b.toString(16).padStart(2, '0')}`).join(', ')}`,
  ];

  parts.push(
    `.segment "19"`,
    `.org $a020`,
    songMapLines.join('\n'),
    `.org $a0c0`,
    modAddrLines.join('\n'),
    `.org $a160`,
    areaLines.join('\n'),
    `.org $a260`,
    bossLines.join('\n'),
    '',
  );

  return parts.join('\n');
}
