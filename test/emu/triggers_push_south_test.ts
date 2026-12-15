import {describe, it, expect} from 'bun:test';
import {Config, ConfigGenerator} from '../../src/js/config';
import {FlagSet} from '../../src/js/flagset';
import {Requirement} from '../../src/js/logic/requirement';
import {Terrains} from '../../src/js/logic/terrain';
import {CrystalisHarness, HAS_EMU_DEPS, BTN} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

function getPlayerY(emu: CrystalisHarness): number {
  return emu.read(0x00b0) | (emu.read(0x00d0) << 8);
}

function getPlayerSpriteY(emu: CrystalisHarness): number {
  return emu.read(0x00b1) | (emu.read(0x00d1) << 8);
}

function dismissDialog(emu: CrystalisHarness): boolean {
  let normalFrames = 0;
  for (let i = 0; i < 600; i++) {
    const gm = emu.read(0x0041);
    if (gm === 0x08) {
      normalFrames++;
      if (normalFrames >= 5) return true;
      emu.step(1);
    } else {
      normalFrames = 0;
      emu.step(1, (i & 3) < 2 ? [BTN.A] : []);
    }
  }
  return false;
}

async function testSabreNorthTrigger(triggersPushSouth: boolean) {
  const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
    presets: [Config.Preset.STANDARD],
    triggers: {triggersPushSouth},
    glitches: {
      triggerSkip: Config.GlitchMode.FORBID,
      rabbitSkip: Config.GlitchMode.FORBID,
    },
  }));
  const emu = await CrystalisHarness.create({
    flags,
    seed: 1,
    videoName: triggersPushSouth ? 'triggers_push_south_true' : 'triggers_push_south_false',
  });
  emu.bootToGameplay();

  // Warp to Mt. Sabre North Main ($28, entrance 0: x=$780, y=$7df), just below
  // the rabbit-check blocking trigger ($86 at x=$770, y=$7a0, action $19).
  // Ensure no Rabbit Boots equipped.
  emu.write(0x0716, 0x00);
  emu.warp(0x28, 0);
  emu.step(20);
  // Step left slightly so we're directly beneath the trigger at x=$770.
  emu.step(16, [BTN.LEFT]);

  // 1) Walk UP from south of the trigger until it fires (GameMode $41 leaves $08).
  let hitFromSouth = false;
  let southPreY = getPlayerY(emu);
  for (let i = 0; i < 160; i++) {
    southPreY = getPlayerY(emu);
    emu.step(1, [BTN.UP]);
    if (emu.read(0x0041) !== 0x08) {
      hitFromSouth = true;
      break;
    }
  }
  const southHitY = getPlayerY(emu);
  const southDismissed = dismissDialog(emu);
  const southAfterY = getPlayerY(emu);

  // 2) Position the player clearly NORTH of the trigger (outside its hitbox)
  // and walk DOWN into it (reverse approach — the exact case that pushes
  // players into the southern mountain when triggersPushSouth is true).
  const northStartY = southHitY - 80;
  emu.write(0x00b0, northStartY & 0xff);
  emu.write(0x00d0, (northStartY >> 8) & 0xff);
  emu.write(0x00b1, northStartY & 0xff);
  emu.write(0x00d1, (northStartY >> 8) & 0xff);
  emu.step(5);

  let hitFromNorth = false;
  let northPreY = getPlayerY(emu);
  for (let i = 0; i < 120; i++) {
    northPreY = getPlayerY(emu);
    emu.step(1, [BTN.DOWN]);
    if (emu.read(0x0041) !== 0x08) {
      hitFromNorth = true;
      break;
    }
  }
  const northHitY = getPlayerY(emu);
  const northDismissed = dismissDialog(emu);
  const northAfterY = getPlayerY(emu);
  const northAfterSpriteY = getPlayerSpriteY(emu);
  emu.saveVideo();

  return {
    fault: emu.fault,
    hitFromSouth,
    southPreY,
    southHitY,
    southDismissed,
    southAfterY,
    hitFromNorth,
    northPreY,
    northHitY,
    northDismissed,
    northAfterY,
    northAfterSpriteY,
  };
}

describe('triggers_push_south logic', () => {
  it('models statues/triggers as south-only when true and impassable when false', () => {
    const req = [[0x123 as any]] as unknown as Requirement.Frozen;

    const southFactory = new Terrains({} as any, true);
    const southTerrain = southFactory.statue(req);
    expect(southTerrain.enter).toBe(Requirement.OPEN);
    expect(southTerrain.exit).toEqual([
      [0xb, req],
      [0x4, Requirement.OPEN],
    ]);

    const blockingFactory = new Terrains({} as any, false);
    const blockingTerrain = blockingFactory.statue(req);
    expect(blockingTerrain.enter).toBe(Requirement.OPEN);
    expect(blockingTerrain.exit).toEqual([
      [0xf, req],
    ]);
  });
});

describeEmu('triggers_push_south ASM (blocking trigger $19)', () => {
  it('restores previous-frame position when triggersPushSouth = false (default)', async () => {
    const res = await testSabreNorthTrigger(false);
    expect(res.fault).toBeNull();
    expect(res.hitFromSouth).toBe(true);
    expect(res.southDismissed).toBe(true);
    // Approaching from south: restored back south (not pushed further north).
    expect(res.southAfterY).toBeGreaterThanOrEqual(res.southHitY);
    expect(res.southAfterY).toBeLessThanOrEqual(res.southPreY + 1);

    // Approaching from north (walking DOWN): restored back NORTH, NOT pushed +8 south!
    expect(res.hitFromNorth).toBe(true);
    expect(res.northDismissed).toBe(true);
    expect(res.northAfterY).toBeLessThan(res.northHitY);
    expect(res.northAfterY).toBe(res.northPreY);
    expect(res.northAfterSpriteY).toBe(res.northAfterY);
  });

  it('pushes +8px south when triggersPushSouth = true (vanilla)', async () => {
    const res = await testSabreNorthTrigger(true);
    expect(res.fault).toBeNull();
    expect(res.hitFromSouth).toBe(true);
    expect(res.southDismissed).toBe(true);
    // Vanilla +8px push south.
    expect(res.southAfterY).toBe(res.southHitY + 8);

    // Approaching from north (walking DOWN): vanilla pushes +8px SOUTH
    // (repeatedly until clearing the trigger on the south side).
    expect(res.hitFromNorth).toBe(true);
    expect(res.northDismissed).toBe(true);
    expect(res.northAfterY).toBeGreaterThanOrEqual(res.northHitY + 8);
  });

  it('steps 1px back onto the exit tile when entering Cordel Plain from Mt. Sabre North onto the Teleport trigger', async () => {
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      presets: [Config.Preset.STANDARD],
      triggers: {triggersPushSouth: false},
      glitches: {
        triggerSkip: Config.GlitchMode.FORBID,
        teleportSkip: Config.GlitchMode.FORBID,
      },
    }));
    const emu = await CrystalisHarness.create({
      flags,
      seed: 1,
      videoName: 'triggers_sabre_to_cordel',
    });
    emu.bootToGameplay();

    // Start at the bottom entrance of Mt. Sabre North ($28, entrance 0) and
    // walk south into Cordel Plain East ($15), landing directly on top of the
    // Teleport blocking trigger ($ba) without Teleport.
    emu.warp(0x28, 0);
    emu.step(10);
    let transitioned = false;
    for (let i = 0; i < 60; i++) {
      emu.step(1, [BTN.DOWN]);
      if (emu.location === 0x15) {
        transitioned = true;
        break;
      }
    }
    expect(transitioned).toBe(true);

    // Wait for fade-in, dismiss the immediate Teleport trigger dialog, and
    // verify the 1px step-back puts the player on the northern exit tile ($2f),
    // sending them right back to Mt. Sabre North ($28) without bypassing the
    // trigger or warping off-screen.
    const settled = dismissDialog(emu);
    emu.saveVideo();

    expect(emu.fault).toBeNull();
    expect(settled).toBe(true);
    expect(emu.location).toBe(0x28);
    const pos = emu.getPlayerPos();
    expect(pos.x).toBe(0x780);
    expect(pos.y).toBe(0x7df);
  });
});
