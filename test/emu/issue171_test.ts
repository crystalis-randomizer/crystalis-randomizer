import {describe, it, expect} from 'bun:test';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

const LOC_GOA_KELBESQUE = 0xa9;
const LOC_GOA_SABERA = 0xab;
const SHADOW_METASPRITE = 0x9a;

function popcount4(n: number): number {
  let c = 0;
  for (let i = 0; i < 4; i++) if (n & (1 << i)) c++;
  return c;
}

function findSymbolPrg(emu: CrystalisHarness, name: string): number {
  let found = -1;
  for (const c of emu.linkChunks) {
    if (c.overlaps || c.offset == null) continue;
    if (c.name === name) found = c.offset;
    if (c.labelIndex?.has(name)) found = c.offset + c.labelIndex.get(name);
  }
  return found;
}

describeEmu('Issue #171: Boss weaknesses & Wraith Shadows', () => {
  it('gives Tetrarchs exactly 3 immunities (1 weakness) in-game', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    emu.bootToGameplay();

    // Check Kelbesque 2 in Goa Fortress ($a9)
    emu.warp(LOC_GOA_KELBESQUE, 0);
    emu.step(30);
    const kelbesque = emu.getObjects().find(o => o.hp > 0);
    expect(kelbesque).toBeDefined();
    expect(popcount4(kelbesque!.elements)).toBe(3);

    // Check Sabera 2 in Goa Fortress ($ab)
    emu.warp(LOC_GOA_SABERA, 0);
    emu.step(30);
    const sabera = emu.getObjects().find(o => o.hp > 0);
    expect(sabera).toBeDefined();
    expect(popcount4(sabera!.elements)).toBe(3);
  });

  it('routes Wraith Shadow sword hits to PlayerHitInvisibleShadow and ignores level-1 swings', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    emu.bootToGameplay();

    const hitShadowPrg = findSymbolPrg(emu, 'PlayerHitInvisibleShadow');
    expect(hitShadowPrg).toBeGreaterThanOrEqual(0);
    let hitShadowHandler = false;
    const origLog = emu.nes.debug.logCpu;
    emu.nes.debug.logCpu = (op: number, pc: number) => {
      if (pc >= 0x8000) {
        const b = emu.nes.mmap.prgRomBank(pc);
        const prg = b != null ? emu.nes.mmap.prgRomAddress(b, pc) : -1;
        if (prg === hitShadowPrg) hitShadowHandler = true;
      }
      origLog(op, pc);
    };

    // Warp to Leaf Valley ($03) where normal enemies spawn, and turn the first enemy slot
    // into a Wraith Shadow (metasprite $9a) right in front of the player.
    emu.warp(0x03, 0);
    emu.step(20);
    const enemy =
      emu.getObjects().find(o => o.hp > 0 && (emu.read(0x0380 + o.slot) & 0x80) === 0) ??
      emu.getObjects().find(o => o.hp > 0);
    expect(enemy).toBeDefined();
    const slot = enemy!.slot;

    // Give player Sword of Wind (level 1, no bracelet) and high HP so we don't die.
    emu.giveItem(0x00);
    emu.equipSword(1, 0);
    emu.write(0x03c0, 0x80);
    emu.write(0x03c1, 0x80);

    // Configure enemy as a Wraith Shadow (metasprite $9a, hp=0, def=0, elts=0) within sword reach.
    const p = emu.getPlayerPos();
    emu.write(0x0380 + slot, emu.read(0x0380 + slot) & 0x7f);
    emu.write(0x0300 + slot, SHADOW_METASPRITE);
    emu.write(0x06c0 + slot, SHADOW_METASPRITE);
    emu.write(0x06e0 + slot, SHADOW_METASPRITE);
    emu.write(0x03c0 + slot, 0); // 0 HP (1-hit kill if _RESCALE_DAMAGE runs)
    emu.write(0x0400 + slot, 0); // 0 DEF
    emu.write(0x0500 + slot, 0); // 0 immunities
    emu.write(0x70 + slot, p.x & 0xff);
    emu.write(0x90 + slot, p.x >> 8);
    emu.write(0xb0 + slot, (p.y - 20) & 0xff);
    emu.write(0xd0 + slot, (p.y - 20) >> 8);

    // Face UP and swing level-1 sword (B button).
    const expBefore = emu.playerExp;
    emu.write(0x0360, 0x00); // PlayerDirection = UP
    emu.step(2, [BTN.B]);
    emu.step(15);

    expect(hitShadowHandler).toBe(true);
    // Level-1 swing must NOT kill the Shadow or award XP.
    expect(emu.read(0x0300 + slot)).toBe(SHADOW_METASPRITE);
    expect(emu.playerExp).toBe(expBefore);
  });
});
