import {describe, expect, it} from 'bun:test';
import {readFileSync} from 'fs';
import {ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';
import {TowerShuffle} from '../src/js/maze/tower';
import {compressMapData, moveScreensIntoExpandedRom} from '../src/js/pass/compressmapdata';
import {writeLocationsFromMeta} from '../src/js/pass/writelocationsfrommeta';
import * as patch from '../src/js/patch';
import {Random} from '../src/js/random';
import {Rom} from '../src/js/rom';

const ROM_PATH = 'Crystalis.nes';

describe('TowerShuffle (maps.dungeonMaps)', () => {
  it('shuffles Tower 1-3 + Outside Mesia cleanly across 5 seeds with aligned seamless stairs', () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    let anyDiffFromVanilla = false;

    for (const seed of [1, 2, 3, 4, 5]) {
      const rom = new Rom(orig.slice());
      compressMapData(rom);
      moveScreensIntoExpandedRom(rom);
      const random = new Random(seed);
      const $ = rom.locations;
      const shuffler = new TowerShuffle($.Tower1, $.Tower2, $.Tower3, $.TowerOutsideMesia);
      shuffler.shuffle(random);
      shuffler.finish();
      writeLocationsFromMeta(rom);

      const t1 = rom.locations.Tower1;
      const t2 = rom.locations.Tower2;
      const t3 = rom.locations.Tower3;
      const t4 = rom.locations.TowerOutsideMesia;

      // All 4 floors share the exact same 6x4 screen grid.
      for (const loc of [t2, t3, t4]) {
        expect(loc.width).toBe(t1.width);
        expect(loc.height).toBe(t1.height);
        for (let y = 0; y < t1.height; y++) {
          for (let x = 0; x < t1.width; x++) {
            expect(loc.screens[y][x]).toBe(t1.screens[y][x]);
          }
        }
      }

      // Check that at least one seed differs from vanilla Tower 1 entrance (0x31).
      const t1Door = t1.exits.find(e => e.dest === rom.locations.TowerEntrance.id);
      expect(t1Door).toBeDefined();
      if (t1Door!.screen !== 0x31) anyDiffFromVanilla = true;

      // Verify seamless transitions exist between every consecutive Tower floor.
      expect(t1.exits.some(e => e.isSeamless() && e.dest === t2.id)).toBe(true);
      expect(t2.exits.some(e => e.isSeamless() && e.dest === t1.id)).toBe(true);
      expect(t2.exits.some(e => e.isSeamless() && e.dest === t3.id)).toBe(true);
      expect(t3.exits.some(e => e.isSeamless() && e.dest === t2.id)).toBe(true);
      expect(t3.exits.some(e => e.isSeamless() && e.dest === t4.id)).toBe(true);
      expect(t4.exits.some(e => e.isSeamless() && e.dest === t3.id)).toBe(true);

      // Verify triggers $a1/$a2 sit on their respective landing screens (towerRobotDoor_downStair).
      const trig2 = t2.spawns.find(s => s.used && s.isTrigger() && s.id === 0xa1);
      const trig3 = t3.spawns.find(s => s.used && s.isTrigger() && s.id === 0xa2);
      expect(trig2).toBeDefined();
      expect(trig3).toBeDefined();
      expect(t2.meta.get(trig2!.screen)).toBe(rom.metascreens.towerRobotDoor_downStair);
      expect(t3.meta.get(trig3!.screen)).toBe(rom.metascreens.towerRobotDoor_downStair);
    }

    expect(anyDiffFromVanilla).toBe(true);
  });

  it('produces fully solvable ROMs with dungeonMaps + shuffleTowerMesia', async () => {
    const orig = new Uint8Array(readFileSync(ROM_PATH));
    for (const shuffleTowerMesia of [false, true]) {
      const gen = ConfigGenerator.fromJson({
        maps: {
          dungeonMaps: true,
          shuffleTowerMesia,
        },
      });
      const flags = FlagSet.fromConfig(gen).filterRandom(new Random(shuffleTowerMesia ? 2 : 1));
      const [shuffled] = await patch.shuffle(orig.slice(), shuffleTowerMesia ? 2 : 1, flags);
      expect(shuffled.length).toBeGreaterThan(655360);
    }
  }, 30000);
});
