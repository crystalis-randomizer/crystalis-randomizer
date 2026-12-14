import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

describeEmu('Crowd Control (_CROWD_CONTROL) headless emulation', () => {
  it('boots a CC ROM, clears CC flags on cold boot, and handles Level Up & Level Down cleanly', async () => {
    const gen = ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      crowdControl: true,
    });
    const emu = await CrystalisHarness.create({
      flags: FlagSet.fromConfig(gen),
      seed: 1,
    });
    emu.bootToGameplay();
    expect(emu.fault).toBeNull();
    for (let i = 0; i < 10 && emu.gameMode !== 8; i++) {
      emu.step(10, [BTN.A]);
      emu.step(10);
    }
    expect(emu.gameMode).toBe(8);

    // Cold boot should have cleared CC comm RAM ($6220..$6221).
    expect(emu.read(0x6220)).toBe(0);
    expect(emu.read(0x6221)).toBe(0);

    const startLevel = emu.read(0x0421);
    expect(startLevel).toBe(1);

    // Trigger Crowd Control Level Up (bit 2 = $04).
    emu.write(0x6221, 0x04);
    emu.write(0x6220, 0x01);
    emu.step(30);
    for (let i = 0; i < 10 && emu.gameMode !== 8; i++) {
      emu.step(10, [BTN.A]);
      emu.step(10);
    }
    expect(emu.fault).toBeNull();
    expect(emu.read(0x6220)).toBe(0);
    expect(emu.read(0x0421)).toBe(2);

    // Trigger Crowd Control Level Down (bit 3 = $08).
    emu.write(0x6221, 0x08);
    emu.write(0x6220, 0x01);
    emu.step(30);
    for (let i = 0; i < 10 && emu.gameMode !== 8; i++) {
      emu.step(10, [BTN.A]);
      emu.step(10);
    }
    expect(emu.fault).toBeNull();
    expect(emu.read(0x6220)).toBe(0);
    expect(emu.read(0x0421)).toBe(1);
  });
});
