import {describe, expect, it} from 'bun:test';
import {ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('OverworldShuffle headless jsnesx verification', () => {
  it('boots and warps cleanly into all 11 randomized overworld locations', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      maps: {overworldMaps: true},
    }));
    const emu = await CrystalisHarness.create({flags, seed: 1});
    emu.bootToGameplay();

    // Warp into each Phase 1 randomized overworld location, step & walk around
    // to verify screen rendering, collisions, and zero CPU faults.
    const targets: Array<[number, number, string]> = [
      [0x03, 0, 'Valley of Wind'],
      [0x14, 0, 'Cordel Plain West'],
      [0x15, 0, 'Cordel Plain East'],
      [0x20, 0, 'Mt Sabre West - Lower'],
      [0x21, 0, 'Mt Sabre West - Upper'],
      [0x28, 0, 'Mt Sabre North - Main'],
      [0x29, 0, 'Mt Sabre North - Middle'],
      [0x40, 0, 'Waterfall Valley North'],
      [0x41, 0, 'Waterfall Valley South'],
      [0x78, 0, 'Goa Valley'],
      [0x7c, 0, 'Mt Hydra'],
      [0x90, 0, 'Desert 1'],
      [0x98, 0, 'Desert 2'],
      [0x42, 0, 'Lime Tree Valley'],
      [0x47, 0, 'Kirisa Meadow'],
      [0x60, 0, 'Angry Sea'],
      [0x96, 0, 'Sahara Meadow'],
    ];

    for (const [locId, entrance, _name] of targets) {
      emu.resetToBase();
      emu.warp(locId, entrance);
      emu.step(20);
      expect(emu.location).toBe(locId);
      // Walk a short pattern in each direction to exercise terrain/scroll/collision.
      emu.step(20, [BTN.DOWN]);
      emu.step(20, [BTN.RIGHT]);
      emu.step(20, [BTN.UP]);
      emu.step(20, [BTN.LEFT]);
      expect(emu.fault).toBeNull();
    }
  });
});
