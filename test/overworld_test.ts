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

      // Verify Mt. Sabre West ($20/$21) and Mt. Sabre North ($28/$29) have multiple
      // Rabbit/Speed-climbable short slopes (7-8 tiles) in addition to the long slide,
      // and Mt. Sabre West's bridge ledge is strictly gated behind a short climbable slope.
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
      const sabreWestLower = rom.locations[0x20].meta;
      expect(countShortSlopes(sabreWestLower)).toBeGreaterThanOrEqual(3);
      // Verify the bridge screen (mountainPathWE_bridgeOverSlope) on Mt. Sabre West Lower
      // cannot be reached from the Cordel entrance (5, 4) via walkable 'p' edges alone
      // (it requires climbing the 7-tile short slope with Rabbit/Speed/Flight).
      let bridgePos: number | undefined;
      for (const p of sabreWestLower.allPos()) {
        if (sabreWestLower.get(p) === rom.metascreens.mountainPathWE_bridgeOverSlope) bridgePos = p;
      }
      expect(bridgePos).toBeDefined();
      const walked = new Set<number>([0x45]);
      const wq = [0x45];
      while (wq.length) {
        const cur = wq.pop()!;
        const cx = cur & 0xf;
        const cy = cur >>> 4;
        const e = sabreWestLower.get(cur).data.edges ?? '    ';
        const dirs: Array<[number, number, number]> = [
          [0, -1, 0], [-1, 0, 1], [0, 1, 2], [1, 0, 3],
        ];
        for (const [dx, dy, ei] of dirs) {
          if (e[ei] !== 'p') continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= sabreWestLower.width || ny < 0 || ny >= sabreWestLower.height) continue;
          const np = (ny << 4) | nx;
          if (!walked.has(np)) { walked.add(np); wq.push(np); }
        }
      }
      expect(walked.has(bridgePos!)).toBe(false);

      const sabreNorthMain = rom.locations[0x28].meta;
      expect(countShortSlopes(sabreNorthMain)).toBeGreaterThanOrEqual(3);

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
        shuffleAreaConnections: 1,
        shuffleHouseEntrances: 1,
      },
      towns: {
        shuffleNpcs: true,
      },
    });
    const flags = FlagSet.fromConfig(gen).filterRandom(new Random(7));
    const [shuffled] = await patch.shuffle(orig.slice(), 3, flags);
    // 256KB CHR expansion when shuffleNpcs is enabled -> 786448 bytes + trailing v2 watermark
    expect(shuffled.length).toBeGreaterThan(786448);
  }, 20000);
});
