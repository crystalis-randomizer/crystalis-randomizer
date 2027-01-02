import * as fs from 'fs';
import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator, ItemName} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {shuffle} from '../../src/js/patch';
import {Rom} from '../../src/js/rom';
import {getBuiltinModules} from '../../src/js/ui/presets';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('OATS & Multi-Item Thunder Warp', () => {
  it('compiles and boots OATS (ALL_SWORDS + RANDOM_PER_ITEM) with 4 distinct sword warps', async () => {
    const gen = new ConfigGenerator();
    gen.presets = [Config.Preset.STANDARD];
    gen.triggers = new Config.TriggersGenerator();
    gen.triggers.thunderSwordWarp = Config.Triggers.ThunderSwordWarp.RANDOM_PER_ITEM;
    gen.triggers.thunderSwordWarpItem = Config.Triggers.ThunderSwordWarpItem.ALL_SWORDS;

    const flags = FlagSet.fromConfig(gen);
    const romBytes = new Uint8Array(fs.readFileSync('Crystalis.nes'));
    const log: {rom?: Rom} = {};
    await shuffle(romBytes, 42, flags, undefined, log);
    const rom = log.rom!;

    // All 4 swords trigger thunder-sword warp action (1).
    for (const id of [0x00, 0x01, 0x02, 0x03]) {
      expect(rom.itemGets[id].acquisitionAction.action).toBe(1);
    }
    // 4 distinct town destinations in multiThunderWarps.
    expect(rom.townWarp.multiThunderWarps.length).toBe(4);
    const itemIds = rom.townWarp.multiThunderWarps.map(([id]) => id);
    const destLocs = new Set(rom.townWarp.multiThunderWarps.map(([, loc]) => loc));
    expect(itemIds).toEqual([0x00, 0x01, 0x02, 0x03]);
    expect(destLocs.size).toBe(4);

    // Boots cleanly in jsnesx without faults.
    const emu = await CrystalisHarness.create({flags, seed: 42});
    emu.bootToGameplay();
    expect(emu.fault).toBeNull();
  });

  it('supports CUSTOM warp items and restores Sword of Thunder action when excluded', async () => {
    const gen = new ConfigGenerator();
    gen.presets = [Config.Preset.STANDARD];
    gen.triggers = new Config.TriggersGenerator();
    gen.triggers.thunderSwordWarp = Config.Triggers.ThunderSwordWarp.RANDOM;
    gen.triggers.thunderSwordWarpItem = Config.Triggers.ThunderSwordWarpItem.CUSTOM;
    gen.triggers.thunderSwordWarpItems = [ItemName.SWORD_OF_WIND, ItemName.FLIGHT];

    const flags = FlagSet.fromConfig(gen);
    const romBytes = new Uint8Array(fs.readFileSync('Crystalis.nes'));
    const log: {rom?: Rom} = {};
    await shuffle(romBytes, 99, flags, undefined, log);
    const rom = log.rom!;

    expect(rom.itemGets[0x00].acquisitionAction.action).toBe(1); // Sword of Wind
    expect(rom.itemGets[0x48].acquisitionAction.action).toBe(1); // Flight
    expect(rom.itemGets[0x03].acquisitionAction.action).toBe(0x16); // Sword of Thunder restored
    expect(rom.townWarp.multiThunderWarps.length).toBe(0);
  });

  it('includes a built-in OATS module', () => {
    const mod = getBuiltinModules().find(m => m.id === 'mod-oats');
    expect(mod).toBeDefined();
    const g = mod!.makeGenerator();
    expect(g.triggers?.thunderSwordWarp).toBe(Config.Triggers.ThunderSwordWarp.RANDOM_PER_ITEM);
    expect(g.triggers?.thunderSwordWarpItem).toBe(Config.Triggers.ThunderSwordWarpItem.ALL_SWORDS);
  });
});
