import * as fs from 'fs';
import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator, ItemName} from '../src/js/config';
import {EnumType} from '../src/js/config/runtime';
import {FlagSet} from '../src/js/flagset';
import {Graph} from '../src/js/logic/graph';
import {shuffle} from '../src/js/patch';
import {Rom} from '../src/js/rom';

const HAS_ROM = fs.existsSync('Crystalis.nes');
const describeRom = HAS_ROM ? describe : describe.skip;

describe('Sphere-depth config schema', () => {
  it('resolves placement.bury and placement.early map keys as EnumType(ItemName)', () => {
    const fields = Config.Placement.descriptor.fieldsByCanonicalizedName;
    const buryField = fields.get('bury')!;
    const earlyField = fields.get('early')!;
    expect((buryField.type as any).keyType).toBeInstanceOf(EnumType);
    expect((earlyField.type as any).keyType).toBeInstanceOf(EnumType);
    expect(((buryField.type as any).keyType as EnumType).values.length).toBeGreaterThan(50);
  });
});

describeRom('Sphere-depth placement (placement.bury & placement.early)', () => {
  const romBytes = HAS_ROM ? new Uint8Array(fs.readFileSync('Crystalis.nes')) : new Uint8Array();

  async function runShuffleAndAnalyze(
    bury: Array<[ItemName, number]>,
    early: Array<[ItemName, number]>,
    seed: number,
  ) {
    const gen = new ConfigGenerator();
    gen.presets = [Config.Preset.STANDARD];
    gen.placement = new Config.PlacementGenerator();
    if (bury.length) gen.placement.bury = new Map(bury);
    if (early.length) gen.placement.early = new Map(early);
    const flags = FlagSet.fromConfig(gen);
    const log: {rom?: Rom} = {};
    await shuffle(romBytes, seed, flags, undefined, log);
    const rom = log.rom!;
    const graph = (globalThis as any).graph as Graph;
    expect(graph).toBeDefined();

    // Build indexFill from the final placed ROM slots and analyze spheres.
    const indexFill = new Map<any, any>();
    for (let slotNum = 0; slotNum < rom.slots.length; slotNum++) {
      const itemGetId = rom.slots[slotNum];
      if (itemGetId == null || itemGetId >= 0x70) continue;
      const itemGet = rom.itemGets[itemGetId];
      if (!itemGet) continue;
      const slotId = (0x100 | slotNum) as any;
      const itemId = (0x200 | itemGet.itemId) as any;
      if (!graph.slots.hasValue(slotId) || !graph.items.hasValue(itemId)) continue;
      const si = graph.slots.index(slotId);
      const ii = graph.items.index(itemId);
      if (si != null && ii != null) indexFill.set(si, ii);
    }
    const {slotSpheres} = graph.analyzeSpheresDetailed(si => indexFill.get(si));
    const itemToSphere = new Map<number, number>();
    for (let slotNum = 0; slotNum < rom.slots.length; slotNum++) {
      const itemGetId = rom.slots[slotNum];
      if (itemGetId == null || itemGetId >= 0x70) continue;
      const itemGet = rom.itemGets[itemGetId];
      if (!itemGet) continue;
      const sp = slotSpheres.get((0x100 | slotNum) as any);
      if (sp != null && !itemToSphere.has(itemGet.itemId)) {
        itemToSphere.set(itemGet.itemId, sp);
      }
    }
    return itemToSphere;
  }

  it('buries progression items to at least their target sphere', async () => {
    for (const seed of [1, 2, 3]) {
      const spheres = await runShuffleAndAnalyze([[ItemName.FLIGHT, 4]], [], seed);
      expect(spheres.get(ItemName.FLIGHT)!).toBeGreaterThanOrEqual(4);
    }
  });

  it('places early progression items at or before their target sphere', async () => {
    for (const seed of [1, 2, 3]) {
      const spheres = await runShuffleAndAnalyze([], [[ItemName.SWORD_OF_WATER, 1]], seed);
      expect(spheres.get(ItemName.SWORD_OF_WATER)!).toBeLessThanOrEqual(1);
    }
  });

  it('places non-progression early and buried items in matching spheres', async () => {
    for (const seed of [1, 2, 3]) {
      const spheres = await runShuffleAndAnalyze(
        [[ItemName.IRON_NECKLACE, 3]],
        [[ItemName.SHIELD_RING, 1]],
        seed,
      );
      expect(spheres.get(ItemName.SHIELD_RING)!).toBeLessThanOrEqual(1);
      expect(spheres.get(ItemName.IRON_NECKLACE)!).toBeGreaterThanOrEqual(3);
    }
  });
});
