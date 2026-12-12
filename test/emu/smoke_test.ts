import {describe, it, expect} from 'bun:test';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('Headless jsnesx harness', () => {
  it('boots a randomized ROM to gameplay and warps without CPU faults', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    expect(emu.rom.length).toBe(655376);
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
});
