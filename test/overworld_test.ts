import {describe, expect, it} from 'bun:test';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import {compressMapData, moveScreensIntoExpandedRom} from '../src/js/pass/compressmapdata';
import {shuffleMazes} from '../src/js/pass/shufflemazes';
import {writeLocationsFromMeta} from '../src/js/pass/writelocationsfrommeta';
import * as patch from '../src/js/patch';
import {Random} from '../src/js/random';
import {Rom} from '../src/js/rom';

const ROM_PATH = 'Crystalis.nes';

// Overworld edge compatibility: matching characters on shared horizontal/vertical edges.
// Note: 'n' (narrow pass) connects to 'n' (valleyBridge <-> exitN/exitS/outsideWindmill).
function edgesMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return true;
  if (a === b) return true;
  // Wildcard '*' (e.g., exitW_southwest / slopeAbovePortoa) matches open/cliff edges.
  if (a === '*' || b === '*') return true;
  return false;
}

describe.skipIf(!existsSync(ROM_PATH))('OverworldShuffle (maps.overworldMaps)', () => {
  it('shuffles all 11 overworld maps across 5 seeds with valid layouts and full reachability', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
    });
    const flags = FlagSet.fromConfig(gen).filterRandom(new Random(7));

    const dumpDir = process.env.DUMP_MAPS
      ? (process.env.DUMP_MAPS === '1' || process.env.DUMP_MAPS === 'true'
        ? 'target/map-dumps'
        : process.env.DUMP_MAPS)
      : '';
    const dumpScale = Number(process.env.DUMP_MAPS_SCALE || 2);

    for (let seed = 1; seed <= 5; seed++) {
      const log: {spoiler?: any; rom?: Rom} = {};
      const [shuffled] = await patch.shuffle(orig.slice(), seed, flags, undefined, log);
      // 16B header + 512KB PRG + 128KB CHR = 655376, plus trailing v2 watermark.
      expect(shuffled.length).toBeGreaterThan(655376);
      expect(log.spoiler).toBeDefined();
      if (log.rom) {
        // Verify CordelPlainWest ($14) and CordelPlainEast ($15) have the exact same
        // hidden chest coordinates so flying across the river never hides the chest.
        const eastChests = log.rom.locations.CordelPlainEast.spawns.filter(s => s.used && s.isChest());
        const westChests = log.rom.locations.CordelPlainWest.spawns.filter(s => s.used && s.isChest());
        expect(eastChests.length).toBeGreaterThan(0);
        expect(westChests.length).toBe(eastChests.length);
        for (const ec of eastChests) {
          const wc = westChests.find(s => s.id === ec.id);
          expect(wc).toBeDefined();
          expect(wc!.screen).toBe(ec.screen);
          expect(wc!.tile).toBe(ec.tile);
        }
      }
      if (dumpDir && log.rom && seed <= 2) {
        const {dumpAreaMapsZip} = await import('../src/js/tools/dump_maps');
        mkdirSync(dumpDir, {recursive: true});
        const zip = dumpAreaMapsZip(log.rom, {scale: dumpScale});
        writeFileSync(`${dumpDir}/overworld-seed${seed}-scale${dumpScale}.zip`, zip);
      }
    }
  }, 30000);

  it('produces edge-compatible screen grids and symmetric seamless pairs across 5 seeds', () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const vanillaRom = new Rom(orig.slice());
    const gen = ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
    });
    const overworldIds = [
      0x03, 0x14, 0x15, 0x20, 0x21, 0x28, 0x29, 0x40, 0x41,
      0x42, 0x47, 0x60, 0x78, 0x7c, 0x90, 0x96, 0x98,
    ];

    for (let seed = 7; seed <= 11; seed++) {
      const flags = FlagSet.fromConfig(gen).filterRandom(new Random(seed));
      const rom = new Rom(patch.expandRom(orig.slice(), false));
      // Mirror deterministic(): remove vanilla Portoa slope trigger 0x8d from WaterfallValleyNorth.
      rom.locations.WaterfallValleyNorth.spawns =
          rom.locations.WaterfallValleyNorth.spawns.filter(
              s => !(s.isTrigger() && s.id === 0x8d));
      compressMapData(rom);
      moveScreensIntoExpandedRom(rom);
      shuffleMazes(rom, flags, new Random(seed));
      writeLocationsFromMeta(rom);

      let changedCount = 0;

      for (const id of overworldIds) {
        const loc = rom.locations[id];
        const vLoc = vanillaRom.locations[id];
        const m = loc.meta;

        // Check whether screens changed from vanilla.
        let diff = false;
        for (let y = 0; y < loc.height && !diff; y++) {
          for (let x = 0; x < loc.width && !diff; x++) {
            if (loc.screens[y][x] !== vLoc.screens[y][x]) diff = true;
          }
        }
        if (diff) changedCount++;

        // Verify every adjacent screen pair has matching edge characters.
        for (let y = 0; y < m.height; y++) {
          for (let x = 0; x < m.width; x++) {
            const cur = m.get((y << 4) | x);
            const e = cur.data.edges;
            if (!e) continue;
            if (x + 1 < m.width) {
              const right = m.get((y << 4) | (x + 1));
              const re = right.data.edges;
              if (re && !edgesMatch(e[3], re[1])) {
                throw new Error(`seed ${seed} ${loc.name} H-edge mismatch at (${x},${y}) ${cur.name}[${e}] -> (${x + 1},${y}) ${right.name}[${re}]`);
              }
            }
            if (y + 1 < m.height) {
              const down = m.get(((y + 1) << 4) | x);
              const de = down.data.edges;
              if (de && !edgesMatch(e[2], de[0])) {
                throw new Error(`seed ${seed} ${loc.name} V-edge mismatch at (${x},${y}) ${cur.name}[${e}] -> (${x},${y + 1}) ${down.name}[${de}]`);
              }
            }
          }
        }
      }
      // Majority of overworld + mountain + sea locations should differ from vanilla on each seed.
      expect(changedCount).toBeGreaterThanOrEqual(13);

      // Verify Mt. Hydra's Flight floating island ALWAYS has a chest, and no mountain chest
      // is placed on a cave-door screen (mountainPathW_cave / mountainPathE_cave) or edge exit.
      const hydra = rom.locations.MtHydra;
      const hydraMeta = hydra.meta;
      let islandPos: number | undefined;
      for (const p of hydraMeta.allPos()) {
        if (hydraMeta.get(p) === rom.metascreens.mountainFloatingIsland) islandPos = p;
      }
      expect(islandPos).toBeDefined();
      const hydraChests = hydra.spawns.filter(s => s.used && s.isChest());
      expect(hydraChests.some(c => c.screen === islandPos)).toBe(true);
      for (const c of hydraChests) {
        const scr = hydraMeta.get(c.screen);
        expect(scr).not.toBe(rom.metascreens.mountainPathW_cave);
        expect(scr).not.toBe(rom.metascreens.mountainPathE_cave);
      }

      // Verify Mt. Sabre West ($20/$21) has at least 1 Rabbit/Speed-climbable short slope
      // (7-8 tiles) alongside its main bridge-over-slope spine, and Mt. Sabre North ($28/$29)
      // has multiple ice slopes (total slope columns >= 2).
      const countShortSlopes = (m: typeof hydraMeta): number => {
        let count = 0;
        for (let y = 0; y + 1 < m.height; y++) {
          for (let x = 0; x < m.width; x++) {
            const top = m.get((y << 4) | x);
            const bot = m.get(((y + 1) << 4) | x);
            if ((top === rom.metascreens.mountainPathE_slopeS ||
                 top === rom.metascreens.mountainPathWE_slopeNS) &&
                bot === rom.metascreens.mountainPathWE_slopeN) {
              count++;
            }
          }
        }
        return count;
      };
      const countSlopeCols = (m: typeof hydraMeta): number => {
        const cols = new Set<number>();
        for (let y = 0; y < m.height; y++) {
          for (let x = 0; x < m.width; x++) {
            const e = m.get((y << 4) | x).data.edges ?? '    ';
            if (e[0] === 's' || e[2] === 's') cols.add(x);
          }
        }
        return cols.size;
      };
      const sabreWestLower = rom.locations[0x20].meta;
      expect(countShortSlopes(sabreWestLower)).toBeGreaterThanOrEqual(1);
      expect(countSlopeCols(sabreWestLower)).toBeGreaterThanOrEqual(2);

      const sabreNorthMain = rom.locations[0x28].meta;
      expect(countSlopeCols(sabreNorthMain)).toBeGreaterThanOrEqual(2);

      // Verify hidden chests in Kirisa Meadow ($47) and Cordel Plain East ($15) sit in
      // the middle of a foliage clump (flowers or tall grass, eff & 0x40, surrounded on
      // all 4 cardinal sides by eff & 0x40).
      for (const locId of [0x15, 0x47]) {
        const loc = rom.locations[locId];
        const eff = loc.meta.tileset.tileset.effects().effects;
        const chests = loc.spawns.filter(s => s.used && s.isChest());
        expect(chests.length).toBeGreaterThan(0);
        for (const c of chests) {
          const raw = rom.screens.getScreen(loc.meta.get(c.screen).sid);
          const tx = c.tile & 0xf;
          const ty = c.tile >>> 4;
          expect(tx).toBeGreaterThanOrEqual(1);
          expect(tx).toBeLessThanOrEqual(14);
          expect(ty).toBeGreaterThanOrEqual(1);
          expect(ty).toBeLessThanOrEqual(13);
          for (const t of [c.tile, c.tile - 1, c.tile + 1, c.tile - 16, c.tile + 16]) {
            expect(eff[raw.tiles[t]] & 0x46).toBe(0x40);
          }
          // Verify the foliage clump is contained within a single screen (both Cordel and Kirisa).
          if (locId === 0x15 || locId === 0x47) {
            const m = loc.meta;
            const isF = (p: number, t: number) =>
              (eff[rom.screens.getScreen(m.get(p).sid).tiles[t]] & 0x46) === 0x40;
            const vis = new Set<number>([(c.screen << 8) | c.tile]);
            const q = [(c.screen << 8) | c.tile];
            const compScreens = new Set<number>();
            while (q.length) {
              const k = q.pop()!;
              const p = k >>> 8;
              const t = k & 0xff;
              compScreens.add(p);
              const sx = p & 0xf, sy = p >>> 4, x = t & 0xf, y = t >>> 4;
              const push = (np: number, nt: number) => {
                const nk = (np << 8) | nt;
                if (!vis.has(nk) && isF(np, nt)) { vis.add(nk); q.push(nk); }
              };
              if (x > 0) push(p, t - 1);
              else if (sx > 0) push((sy << 4) | (sx - 1), (y << 4) | 15);
              if (x < 15) push(p, t + 1);
              else if (sx + 1 < m.width) push((sy << 4) | (sx + 1), (y << 4) | 0);
              if (y > 0) push(p, t - 16);
              else if (sy > 0) push(((sy - 1) << 4) | sx, (14 << 4) | x);
              if (y < 14) push(p, t + 16);
              else if (sy + 1 < m.height) push(((sy + 1) << 4) | sx, x);
            }
            expect(compScreens.size).toBe(1);
          }
        }
      }

      // Verify cornerNE_flowers never leaks into non-flower grass areas (Valley of Wind,
      // Goa Valley, Sahara Meadow) where its BG subpalette renders dark-blue/black.
      for (const locId of [0x03, 0x78, 0x96]) {
        const m = rom.locations[locId].meta;
        for (const p of m.allPos()) {
          expect(m.get(p)).not.toBe(rom.metascreens.cornerNE_flowers);
        }
      }

      // Verify seamless pairs have symmetric seamless exits (and Cordel/Waterfall have identical grids).
      for (const [idA, idB] of [[0x14, 0x15], [0x40, 0x41], [0x20, 0x21]]) {
        const locA = rom.locations[idA];
        const locB = rom.locations[idB];
        expect(locA.width).toBe(locB.width);
        expect(locA.height).toBe(locB.height);
        if (idA !== 0x20) {
          for (let y = 0; y < locA.height; y++) {
            for (let x = 0; x < locA.width; x++) {
              expect(locA.screens[y][x]).toBe(locB.screens[y][x]);
            }
          }
        }
        const seamA = locA.exits.filter(e => e.isSeamless() && e.dest === idB);
        const seamB = locB.exits.filter(e => e.isSeamless() && e.dest === idA);
        expect(seamA.length).toBeGreaterThan(0);
        expect(seamB.length).toBeGreaterThan(0);
      }
    }
  }, 20000);

  it('works cleanly combined with shuffleAreaConnections, shuffleHouses, and shuffleNpcs', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const gen = ConfigGenerator.fromJson({
      maps: {
        overworldMaps: true,
        townMaps: true,
        shuffleAreaConnections: 1,
        shuffleHouseEntrances: 1,
      },
      towns: {
        shuffleNpcs: true,
      },
    });
    const flags = FlagSet.fromConfig(gen).filterRandom(new Random(7));
    const [shuffled] = await patch.shuffle(orig.slice(), 1, flags);
    // 256KB CHR expansion when shuffleNpcs is enabled -> 786448 bytes + trailing v2 watermark
    expect(shuffled.length).toBeGreaterThan(786448);
  }, 20000);

  it('preserves shed-to-shed matching in TownShuffle and floats sheds to random towns with house shuffle', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    const townIds = [0x02, 0x18, 0x1b, 0x1c, 0x50, 0x65, 0x71, 0x72, 0x8c, 0x8e, 0x93];

    const checkSheds = (rom: Rom) => {
      const shedTowns: number[] = [];
      let totalShedDoors = 0;
      for (const tid of townIds) {
        const loc = rom.locations[tid];
        for (const [pos, type, dest] of loc.meta.exits()) {
          if (!type.startsWith('door') && type !== 'fortress' && type !== 'cave') continue;
          const ex = loc.meta.get(pos).data.exits?.find(e => e.type === type);
          const dTile = ex?.exits?.[0] ?? 0;
          const raw = rom.screens.getScreen(loc.meta.get(pos).sid);
          const isShedTile = raw.tiles[dTile] === 0xb0;
          const destLoc = rom.locations[dest[0] >>> 8];
          const isShedDest = destLoc?.data.houseType === 'shed';
          if (isShedTile !== isShedDest) {
            throw new Error(`Mismatch in ${loc.name} ($${tid.toString(16)}) pos=$${pos.toString(16)} type=${type}: tile=$${raw.tiles[dTile].toString(16)} dest=${destLoc?.name} (houseType=${destLoc?.data.houseType})`);
          }
          expect(isShedTile).toBe(isShedDest);
          if (isShedTile) {
            totalShedDoors++;
            shedTowns.push(tid);
          }
        }
      }
      expect(totalShedDoors).toBe(3);
      return shedTowns;
    };

    // 1. Town shuffle WITHOUT house entrance shuffle: sheds stay in Leaf/Joel/Swan
    //    and every $b0 door leads to its shed interior (non-$b0 never leads to a shed).
    const townOnlyGen = ConfigGenerator.fromJson({maps: {townMaps: true}});
    const townOnlyFlags = FlagSet.fromConfig(townOnlyGen).filterRandom(new Random(7));
    for (const seed of [1, 2, 3]) {
      const log: {rom?: Rom} = {};
      await patch.shuffle(orig.slice(), seed, townOnlyFlags, undefined, log);
      const shedTowns = checkSheds(log.rom!).sort((a, b) => a - b);
      expect(shedTowns).toEqual([0x02, 0x71, 0x72]); // Leaf, Joel, Swan
    }

    // 2. Town shuffle WITH house entrance shuffle: sheds stay in their own pool
    //    ($b0 <-> shed interior) AND float across random shed-capable towns.
    const bothGen = ConfigGenerator.fromJson({maps: {townMaps: true, shuffleHouseEntrances: 1}});
    const bothFlags = FlagSet.fromConfig(bothGen).filterRandom(new Random(7));
    const nonVanillaShedTowns = new Set<number>();
    for (const seed of [1, 2, 3, 4, 5]) {
      const log: {rom?: Rom} = {};
      await patch.shuffle(orig.slice(), seed, bothFlags, undefined, log);
      const shedTowns = checkSheds(log.rom!);
      expect(new Set(shedTowns).size).toBe(3); // 3 distinct towns
      for (const tid of shedTowns) {
        if (tid !== 0x02 && tid !== 0x71 && tid !== 0x72) nonVanillaShedTowns.add(tid);
      }
    }
    expect(nonVanillaShedTowns.size).toBeGreaterThan(0);
  }, 30000);
});
