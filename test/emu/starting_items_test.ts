import * as fs from 'fs';
import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator, ItemName} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {shuffle} from '../../src/js/patch';
import {Rom} from '../../src/js/rom';
import {getBuiltinModules} from '../../src/js/ui/presets';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('Starting Items (items.startingItems)', () => {
  it('grants starting items into inventory + ItemFlagsStart and omits unique duplicates from the pool', async () => {
    const gen = new ConfigGenerator();
    gen.presets = [Config.Preset.STANDARD];
    gen.items = new Config.ItemsGenerator();
    gen.items.addSpeedBoots = true;
    gen.items.startingItems = [
      ItemName.SWORD_OF_WIND,   // $00 -> InvSwords ($6430)
      ItemName.MEDICAL_HERB,    // $1d -> InvConsumables ($6440..$6447)
      ItemName.LEATHER_BOOTS,   // $2f -> InvPassive ($6448..$644f)
      ItemName.REFRESH,         // $41 -> InvMagic ($6458..$645f)
    ];

    const flags = FlagSet.fromConfig(gen);
    const emu = await CrystalisHarness.create({flags, seed: 7});
    emu.bootToGameplay();
    expect(emu.fault).toBeNull();

    // Verify inventory slots ($6430..$645f)
    const invSwords = [0, 1, 2, 3].map(i => emu.read(0x6430 + i));
    const invConsumables = Array.from({length: 8}, (_, i) => emu.read(0x6440 + i));
    const invPassive = Array.from({length: 8}, (_, i) => emu.read(0x6448 + i));
    const invMagic = Array.from({length: 8}, (_, i) => emu.read(0x6458 + i));

    expect(invSwords[0]).toBe(0x00); // Sword of Wind
    expect(invConsumables).toContain(0x1d); // Medical Herb
    expect(invPassive).toContain(0x2f); // Speed Boots (Leather Boots)
    expect(invMagic).toContain(0x41); // Refresh

    // Verify 2xx ItemFlagsStart ($64c0 + (id >> 3), bit (id & 7))
    for (const id of [0x00, 0x1d, 0x2f, 0x41]) {
      const byte = emu.read(0x64c0 + (id >> 3));
      expect((byte & (1 << (id & 7))) !== 0).toBe(true);
    }

    // Verify unique starting items ($00, $2f, $41) do NOT appear as duplicates in any shuffled check!
    const romBytes = new Uint8Array(fs.readFileSync('Crystalis.nes'));
    const log: {rom?: Rom} = {};
    await shuffle(romBytes, 7, flags, undefined, log);
    const parsedRom = log.rom!;
    const uniqueStarting = new Set([0x00, 0x2f, 0x41]);
    for (let slotIdx = 0; slotIdx < parsedRom.slots.length; slotIdx++) {
      const itemGetId = parsedRom.slots[slotIdx];
      if (itemGetId == null || itemGetId >= 0x70) continue; // skip mimics/unused
      const itemGet = parsedRom.itemGets[itemGetId];
      if (!itemGet) continue;
      expect(uniqueStarting.has(itemGet.itemId)).toBe(false);
    }
  });

  it('includes a built-in "Start with Speed Boots" module', () => {
    const mod = getBuiltinModules().find(m => m.id === 'mod-start-speed-boots');
    expect(mod).toBeDefined();
    const g = mod!.makeGenerator();
    expect(g.items?.addSpeedBoots).toBe(true);
    expect(g.items?.startingItems).toEqual([ItemName.LEATHER_BOOTS]);
  });
});
