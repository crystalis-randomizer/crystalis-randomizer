import {describe, it, expect} from 'bun:test';
import {parseAPCrysJSON} from '../../src/js/appatch';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('Archipelago (_ARCHIPELAGO) headless emulation', () => {
  it('boots an AP ROM, receives an item from BizHawkClient RAM, and applies a Paralysis trap cleanly', async () => {
    const [, , predetermined] = parseAPCrysJSON(
      JSON.stringify({
        flag_string: '@Standard',
        seed: '1',
        lime_hint: 'Sword of Wind',
        shuffle_data: {},
      }),
      '{"format": 1}',
    );
    expect(predetermined.fromArchipelago).toBe(true);

    const emu = await CrystalisHarness.create({
      flags: '@Standard',
      seed: 1,
      predetermined,
    });
    emu.bootToGameplay();
    expect(emu.fault).toBeNull();
    // Wait for status message box closing animation to return to GameMode 8.
    for (let i = 0; i < 10 && emu.gameMode !== 8; i++) {
      emu.step(10, [BTN.A]);
      emu.step(10);
    }
    expect(emu.gameMode).toBe(8);

    // Cold boot should have cleared AP comm RAM ($657a..$657c).
    expect(emu.read(0x657b)).toBe(0);
    expect(emu.read(0x657c)).toBe(0);

    // 1. Simulate BizHawkClient granting Sword of Wind (item $00).
    emu.write(0x657a, 0x00); // metadata
    emu.write(0x657c, 0x00); // Sword of Wind
    emu.write(0x657b, 0x01); // pending
    emu.step(20);
    // Dismiss the "You got Sword of Wind!" message box so GrantItemInRegisterA returns.
    for (let i = 0; i < 10 && emu.read(0x657b) !== 0; i++) {
      emu.step(10, [BTN.A]); // press A
      emu.step(10);
    }
    expect(emu.fault).toBeNull();
    expect(emu.read(0x657b)).toBe(0); // cleared after grant returns
    // Item flag $200 (Sword of Wind) should be set; slot flag $100 should NOT be set.
    expect(emu.getFlag(0x200)).toBe(true);
    expect(emu.getFlag(0x100)).toBe(false);
    // Wait for status message box closing animation to return to GameMode 8.
    for (let i = 0; i < 10 && emu.gameMode !== 8; i++) {
      emu.step(10, [BTN.A]);
      emu.step(10);
    }
    expect(emu.gameMode).toBe(8);

    // 2. Simulate BizHawkClient sending a Paralysis status trap ($ff, metadata=1).
    // Exercises rewritten bank-$3c defend.s jump (ApplyParalysisStatus) and RemoveObjectY guard.
    emu.write(0x657a, 0x01); // Paralysis
    emu.write(0x657c, 0xff); // status trap
    emu.write(0x657b, 0x01); // pending
    emu.step(10);
    expect(emu.fault).toBeNull();
    expect(emu.read(0x657b)).toBe(0);
    // PlayerStatus ($0710) should now have STATUS_PARALYZED ($01) set!
    expect(emu.read(0x0710) & 0x0f).toBe(0x01);
  });
});
