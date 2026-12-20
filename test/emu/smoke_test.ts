import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('Headless jsnesx harness', () => {
  it('boots a randomized ROM to gameplay and warps without CPU faults', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    expect(emu.rom.length).toBeGreaterThan(655376);
    emu.bootToGameplay();
    expect(emu.mainLoopMode).toBe(1);
    expect(emu.gameMode).toBe(8);

    // Warp to Leaf Village ($02) and step 60 frames.
    emu.warp(0x02, 0);
    expect(emu.location).toBe(0x02);
    emu.step(60);
    expect(emu.fault).toBeNull();

    // Savestate restore works cleanly.
    emu.resetToBase();
    expect(emu.mainLoopMode).toBe(1);
    expect(emu.gameMode).toBe(8);
  });

  it('boots a randomized ROM with NPC Shuffle (expanded 256KB CHR) cleanly', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      towns: {shuffleNpcs: true},
    }));
    const emu = await CrystalisHarness.create({flags, seed: 1});
    // 16-byte header + 512KB PRG + 256KB CHR = 786448 bytes + trailing v2 watermark
    expect(emu.rom.length).toBeGreaterThan(786448);
    emu.bootToGameplay();
    expect(emu.mainLoopMode).toBe(1);
    expect(emu.gameMode).toBe(8);

    // Warp to Leaf Village ($02) and step 60 frames with shuffled NPCs & placeholders.
    emu.warp(0x02, 0);
    expect(emu.location).toBe(0x02);
    emu.step(60);
    expect(emu.fault).toBeNull();
  });
});
