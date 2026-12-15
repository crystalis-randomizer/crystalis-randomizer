import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {CrystalisHarness, HAS_EMU_DEPS, BTN} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

async function attemptGhettoFlight(ghettoFlightMode: number) {
  const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
    presets: [Config.Preset.STANDARD],
    glitches: {ghettoFlight: ghettoFlightMode},
  }));
  const emu = await CrystalisHarness.create({
    flags,
    seed: 1,
    videoName: ghettoFlightMode === Config.GlitchMode.FORBID
        ? 'ghetto_flight_forbid'
        : 'ghetto_flight_allow',
  });
  emu.bootToGameplay();

  // Calm Angry Sea and warp to Portoa beach ($60, entrance 1).
  emu.setFlag(0x283);
  emu.warp(0x60, 1);
  emu.step(20);

  // Equip Rabbit Boots ($12 in $0716), no magic selected ($0712 = 0).
  emu.write(0x0712, 0x00);
  emu.write(0x0716, 0x12);
  const startMp = emu.read(0x0708);

  // Walk to water's edge and mount dolphin in water.
  emu.step(40, [BTN.DOWN]);
  emu.write(0x00b0, emu.read(0x00b0) + 16);
  emu.write(0x0710, 0x40);
  emu.write(0x0460, 0x34);
  emu.step(30, [BTN.DOWN]);

  // Ride UP onto shore until $35b91 dismounts the dolphin ($0710 & $40 == 0).
  let dismounted = false;
  for (let i = 0; i < 120; i++) {
    emu.step(1, [BTN.UP]);
    if ((emu.read(0x0710) & 0x40) === 0) {
      dismounted = true;
      break;
    }
  }
  const suscOnDismount = emu.read(0x0460);

  // Immediately press A + DOWN on the very next frame to attempt Ghetto Flight.
  emu.step(6, [BTN.A, BTN.DOWN]);
  // Steer DOWN over the ocean for 120 frames.
  emu.step(120, [BTN.DOWN]);
  emu.saveVideo();

  return {
    dismounted,
    suscOnDismount,
    endSusc: emu.read(0x0460),
    endJump: emu.read(0x0620),
    startMp,
    endMp: emu.read(0x0708),
    fault: emu.fault,
  };
}

describeEmu('Ghetto Flight (_DISABLE_GHETTO_FLIGHT)', () => {
  it('allows Ghetto Flight when ghettoFlight = ALLOW', async () => {
    const res = await attemptGhettoFlight(Config.GlitchMode.ALLOW);
    expect(res.fault).toBeNull();
    expect(res.dismounted).toBe(true);
    // Vanilla dismount leaves $0460 = #$34 (water passable).
    expect(res.suscOnDismount).toBe(0x34);
    // Player hovers indefinitely over water at jump=$0f/$10 and drains MP.
    expect(res.endJump).toBeGreaterThanOrEqual(0x0f);
    expect(res.endSusc).toBe(0x34);
    expect(res.endMp).toBeLessThan(res.startMp);
  });

  it('prevents Ghetto Flight when ghettoFlight = FORBID', async () => {
    const res = await attemptGhettoFlight(Config.GlitchMode.FORBID);
    expect(res.fault).toBeNull();
    expect(res.dismounted).toBe(true);
    // Patch resets $0460 to #$32 (water blocked) immediately on dismount.
    expect(res.suscOnDismount).toBe(0x32);
    // Player lands normally on shore; no water hover, no MP drained.
    expect(res.endJump).toBe(0);
    expect(res.endSusc).toBe(0x32);
    expect(res.endMp).toBe(res.startMp);
  });
});
