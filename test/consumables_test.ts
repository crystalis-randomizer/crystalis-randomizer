import {describe, expect, test} from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import {Config, ConfigGenerator} from '../src/js/config';
import {FlagSet} from '../src/js/flagset';

const ROOT = path.resolve(import.meta.dir, '..');
const VANILLA_ROM = new Uint8Array(fs.readFileSync(path.join(ROOT, 'Crystalis.nes')));

function isConsumableItemId(itemId: number): boolean {
  return (itemId >= 0x1d && itemId <= 0x24) || itemId === 0x26;
}

describe('Placement.consumables and allow_lost_opel', () => {
  test('VANILLA leaves all consumable checks untouched while shuffling key items', async () => {
    const patch = await import(path.join(ROOT, 'target/debug/js/patch.js'));
    const g = ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      maps: {addEastCave: false},
      placement: {
        consumables: Config.Randomization.VANILLA,
        mimics: Config.Randomization.VANILLA,
      },
    });
    const log: {spoiler?: any} = {};
    await patch.shuffle(VANILLA_ROM.slice(), 12345, FlagSet.fromConfig(g), undefined, log);
    const rom = (globalThis as any).rom;
    const graph = (globalThis as any).graph;
    // No consumable items should even enter the shuffle pool.
    for (const [, info] of graph.itemInfos) {
      expect(Boolean(info.consumable)).toBe(false);
    }
    // Every slot whose vanilla itemGet maps to a consumable should still hold its vanilla itemGet.
    for (let slot = 0; slot < 0x70; slot++) {
      const vanillaItem = rom.itemGets[slot]?.itemId;
      if (vanillaItem != null && isConsumableItemId(vanillaItem)) {
        expect(rom.slots[slot]).toBe(slot);
      }
    }
    // Unique key items should still have been shuffled (not all identity).
    let movedUnique = 0;
    for (let slot = 0; slot < 0x49; slot++) {
      if (!isConsumableItemId(slot) && rom.slots[slot] !== slot) movedUnique++;
    }
    expect(movedUnique).toBeGreaterThan(10);
  });

  test('SHUFFLE preserves exact consumable counts and shuffles them', async () => {
    const patch = await import(path.join(ROOT, 'target/debug/js/patch.js'));
    const g = ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      placement: {
        consumables: Config.Randomization.SHUFFLE,
        mimics: Config.Randomization.VANILLA,
      },
    });
    await patch.shuffle(VANILLA_ROM.slice(), 12345, FlagSet.fromConfig(g));
    const rom = (globalThis as any).rom;
    const graph = (globalThis as any).graph;

    // Count consumables in vanilla slots vs shuffled slots (over the slots in graph).
    const before = new Map<number, number>();
    const after = new Map<number, number>();
    let moved = 0;
    for (const [slotId] of graph.slotInfos) {
      const s = slotId & 0xff;
      const origItem = rom.itemGets[s].itemId;
      const newItem = rom.itemGets[rom.slots[s]].itemId;
      if (isConsumableItemId(origItem)) {
        before.set(origItem, (before.get(origItem) || 0) + 1);
      }
      if (isConsumableItemId(newItem)) {
        after.set(newItem, (after.get(newItem) || 0) + 1);
      }
      if (rom.slots[s] !== s && isConsumableItemId(newItem)) moved++;
    }
    expect(after).toEqual(before);
    expect(moved).toBeGreaterThan(10);
  });

  test('RANDOM redraws consumables from weighted distribution while keeping uniques intact and protecting Opels', async () => {
    const patch = await import(path.join(ROOT, 'target/debug/js/patch.js'));
    const g = ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      placement: {
        consumables: Config.Randomization.RANDOM,
        mimics: Config.Randomization.VANILLA,
        allowLostOpel: false,
      },
    });
    const log: {spoiler?: any} = {};
    await patch.shuffle(VANILLA_ROM.slice(), 54321, FlagSet.fromConfig(g), undefined, log);
    const rom = (globalThis as any).rom;
    const graph = (globalThis as any).graph;

    const before = new Map<number, number>();
    const after = new Map<number, number>();
    let totalBefore = 0;
    let totalAfter = 0;
    const uniqueCounts = new Map<number, number>();

    for (const [slotId, slotInfo] of graph.slotInfos) {
      const s = slotId & 0xff;
      const origItem = rom.itemGets[s].itemId;
      const newItem = rom.itemGets[rom.slots[s]].itemId;
      if (isConsumableItemId(origItem)) {
        before.set(origItem, (before.get(origItem) || 0) + 1);
        totalBefore++;
      }
      if (isConsumableItemId(newItem)) {
        after.set(newItem, (after.get(newItem) || 0) + 1);
        totalAfter++;
        if (newItem === 0x26) {
          // Opel Statue must NOT be placed in a lossy slot when allowLostOpel=false.
          expect(slotInfo.lossy).toBe(false);
        }
      } else {
        uniqueCounts.set(newItem, (uniqueCounts.get(newItem) || 0) + 1);
      }
    }

    expect(totalAfter).toBe(totalBefore);
    // Counts should differ from exact vanilla distribution.
    let anyDiff = false;
    for (const [k, v] of before) {
      if (after.get(k) !== v) anyDiff = true;
    }
    expect(anyDiff).toBe(true);
    // Every non-consumable (unique) item appears at most once.
    for (const [, count] of uniqueCounts) {
      expect(count).toBe(1);
    }
  });

  test('mimic_count controls exact mimic count for SHUFFLE (0, 5, 15) and biases RANDOM', async () => {
    const patch = await import(path.join(ROOT, 'target/debug/js/patch.js'));
    const countMimics = (rom: any) => {
      let n = 0;
      for (const loc of rom.locations) {
        if (!loc.used) continue;
        for (const spawn of loc.spawns) {
          if (spawn.isChest() && rom.slots[spawn.id] >= 0x70) n++;
        }
      }
      return n;
    };

    for (const target of [0, 5, 15]) {
      const g = ConfigGenerator.fromJson({
        presets: [Config.Preset.STANDARD],
        placement: {
          mimics: Config.Randomization.SHUFFLE,
          mimicCount: target,
        },
      });
      await patch.shuffle(VANILLA_ROM.slice(), 2000 + target, FlagSet.fromConfig(g));
      const rom = (globalThis as any).rom;
      expect(countMimics(rom)).toBe(target);
    }

    // RANDOM with mimicCount = 0 should yield 0 mimics.
    const gZero = ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      placement: {
        mimics: Config.Randomization.RANDOM,
        mimicCount: 0,
      },
    });
    await patch.shuffle(VANILLA_ROM.slice(), 3000, FlagSet.fromConfig(gZero));
    expect(countMimics((globalThis as any).rom)).toBe(0);
  });
});
