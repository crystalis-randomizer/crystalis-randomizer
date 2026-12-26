import {describe, it, expect} from 'bun:test';
import {BTN, CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

function findSymbolPrg(emu: CrystalisHarness, name: string): number {
  for (const c of emu.linkChunks) {
    if (c.overlaps || c.offset == null) continue;
    if (c.name === name) return c.offset;
    if (c.labelIndex?.has(name)) return c.offset + c.labelIndex.get(name);
  }
  return -1;
}

describeEmu('Expanded 32x16x32 Speed & Direction Engine + Palette Cache', () => {
  it('fires 32-direction Sabera 2 fireballs with low lag, active palette cache, and zero CPU faults', async () => {
    const emu = await CrystalisHarness.create({flags: 'Dn', seed: 1});
    emu.bootToGameplay();
    emu.giveItem(0x01); // Sword of Fire
    emu.giveItem(0x06); // Flame Bracelet
    emu.equipSword(2, 2);
    emu.write(0x03c0, 0xf0);
    emu.write(0x03c1, 0xf0);
    emu.write(0x0708, 0xf0);
    emu.write(0x0709, 0xf0);

    // $ac = GoaFortress_Tornel (Sabera 2)
    emu.warp(0xac, 0);
    emu.step(15);
    for (let i = 0; i < 400; i++) {
      emu.write(0x03c0, 0xf0);
      emu.write(0x03c1, 0xf0);
      const p = emu.getPlayerPos();
      const sab = emu.getObjects().find(o => (o.action & 0x7f) === 0x66);
      const btns: number[] = [];
      if (sab && p.y > sab.y + 48) btns.push(BTN.UP);
      if (i % 15 === 0) btns.push(BTN.A);
      emu.step(1, btns);
      if (emu.getObjects().length >= 5) break;
    }

    const mainLoopPrg = findSymbolPrg(emu, 'MainLoop');
    const origLog = emu.nes.debug.logCpu;
    let mainLoopTicks = 0;
    emu.nes.debug.logCpu = (op: number, pc: number) => {
      if (pc >= 0x8000) {
        const b = emu.nes.mmap.prgRomBank(pc);
        const prg = b != null ? emu.nes.mmap.prgRomAddress(b, pc) : -1;
        if (prg === mainLoopPrg && emu.read(0x09) !== 0) mainLoopTicks++;
      }
      origLog(op, pc);
    };

    const fireballDirs = new Set<number>();
    const frames = 300;
    let droppedFrames = 0;
    let prevTicks = 0;
    for (let f = 0; f < frames; f++) {
      emu.write(0x03c0, 0xf0);
      emu.write(0x03c1, 0xf0);
      emu.write(0x0708, 0xf0);
      const sabera = emu.getObjects().find(o => (o.action & 0x7f) === 0x66);
      if (sabera) {
        emu.write(0x03c0 + sabera.slot, 0x70);
        emu.write(0x0500 + sabera.slot, 0x0f);
      }
      for (const o of emu.getObjects()) {
        if (o.slot >= 15 && (o.action & 0x7f) === 0x10) {
          fireballDirs.add(emu.read(0x0360 + o.slot) & 0x1f);
        }
      }
      const btns: number[] = [];
      if ((f % 80) < 40) btns.push(BTN.LEFT); else btns.push(BTN.RIGHT);
      if ((f % 55) < 45) btns.push(BTN.B);
      emu.step(1, btns);
      if (mainLoopTicks === prevTicks) droppedFrames++;
      else prevTicks = mainLoopTicks;
    }

    emu.nes.debug.logCpu = origLog;
    expect(emu.fault).toBeNull();
    // Palette cache ($61ea == $5a) must be active
    expect(emu.read(0x61ea)).toBe(0x5a);
    // Sabera 2 should stay alive and emit >= 9 distinct 32-dir angles (including values >= 16).
    expect(fireballDirs.size).toBeGreaterThanOrEqual(9);
    expect([...fireballDirs].some(d => d >= 16)).toBe(true);
    // Lag should stay well below vanilla (~29% dropped frames -> < 15%).
    expect(droppedFrames).toBeLessThan(Math.floor(frames * 0.15));
  }, 20000);

  it('runs Mado 2 in 32-dir mode with nerfed speed when nerfMado2 is enabled', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    emu.bootToGameplay();
    // $b9 = GoaFortress_Mado2 (Mado 2 boss room)
    emu.warp(0xb9, 0);
    emu.step(60);
    expect(emu.fault).toBeNull();
    const mado = emu.getObjects().find(o => (o.action & 0x7f) === 0x67);
    expect(mado).toBeDefined();
    // Must be 32-dir ($80) + high speed bank ($01) and nerfed speed 5.50 ($15 -> low nibble $05)
    expect(emu.read(0x61a0 + mado!.slot) & 0x81).toBe(0x81);
    expect(emu.read(0x0340 + mado!.slot) & 0x0f).toBe(0x05);
  }, 20000);

  it('clears all stale OAM sprites after death/continue and inventory menu', async () => {
    const emu = await CrystalisHarness.create({flags: 'Dn', seed: 1});
    emu.bootToGameplay();
    // 1. Trigger death (HP=0, GameMode=$03) and wait for Game Over / Continue screen ($40 === 3)
    emu.write(0x03c1, 0);
    emu.write(0x41, 0x03);
    for (let i = 0; i < 400 && emu.read(0x40) !== 3; i++) emu.step(1);
    expect(emu.read(0x40)).toBe(3);
    // Plant stale sprites high in OAM ($02a0..$02dc) simulating Game Over menu sprites
    for (let o = 0xa0; o < 0xe0; o += 4) emu.write(0x0200 + o, 0x60);
    // Continue / re-enter gameplay
    emu.bootToGameplay();
    emu.step(10);
    expect(emu.fault).toBeNull();
    let oamEnd = emu.read(0x61ec);
    expect(oamEnd).toBeGreaterThan(0);
    for (let o = oamEnd; o < 0x100; o += 4) {
      expect(emu.read(0x0200 + o)).toBe(0xf0);
    }

    // 2. Open inventory menu (Start), plant stale OAM sprites, close menu, verify clean OAM
    emu.step(2, [BTN.START]);
    emu.step(30);
    for (let o = 0xa0; o < 0xe0; o += 4) emu.write(0x0200 + o, 0x55);
    emu.step(2, [BTN.START]);
    emu.step(30);
    expect(emu.fault).toBeNull();
    oamEnd = emu.read(0x61ec);
    for (let o = oamEnd; o < 0x100; o += 4) {
      expect(emu.read(0x0200 + o)).toBe(0xf0);
    }
  }, 20000);

  it('survives Oasis Cave wandering with Thunder Sword + Warrior Ring (all speeds & Thunder-3)', async () => {
    const emu = await CrystalisHarness.create({flags: 'Dn', seed: 1});
    emu.bootToGameplay();
    emu.giveItem(0x03); // Sword of Thunder
    emu.giveItem(0x08); // Storm Bracelet
    emu.giveItem(0x16); // Warrior Ring
    emu.equipSword(4, 4);
    emu.write(0x0716, 0x16);
    emu.warp(0x91, 0);
    emu.step(20);
    for (let f = 0; f < 600; f++) {
      emu.write(0x03c0, 0xf0);
      emu.write(0x03c1, 0xf0);
      emu.write(0x0708, 0xf0);
      const btns: number[] = [];
      const dir = Math.floor(f / 60) % 4;
      if (dir === 0) btns.push(BTN.UP);
      else if (dir === 1) btns.push(BTN.RIGHT);
      else if (dir === 2) btns.push(BTN.DOWN);
      else btns.push(BTN.LEFT);
      if (f % 100 < 50) {
        if (f % 6 < 2) btns.push(BTN.B);
      } else if (f % 50 < 40) {
        btns.push(BTN.B);
      }
      emu.step(1, btns);
    }
    expect(emu.fault).toBeNull();
  }, 20000);

  it('knocks enemies away in the exact attack direction (both damage and tink recoil)', async () => {
    const emu = await CrystalisHarness.create({flags: 'Dn', seed: 1});
    emu.bootToGameplay();
    // Equip Fire Sword + Flame Bracelet + MP and warp to Valley of Wind ($03)
    emu.giveItem(0x01);
    emu.giveItem(0x06);
    emu.equipSword(2, 2);
    emu.write(0x0708, 0xf0);
    emu.write(0x0709, 0xf0);
    emu.warp(0x03, 0);
    // Stay in Valley of Wind ($03): walk 20 frames right into open grass
    emu.step(20, [BTN.RIGHT]);
    emu.step(10);
    const enemy = emu.getObjects().find(
      o => o.slot >= 0x0d && o.hp > 0 && (o.action & 0x80) === 0 && (emu.read(0x03a0 + o.slot) & 0xf0) !== 0,
    );
    expect(enemy).toBeDefined();
    const slot = enemy!.slot;
    // Charge level-1 Fire shot while facing UP (wide-open corridor!), then release!
    emu.step(2, [BTN.UP]);
    emu.step(25, [BTN.B]);
    const p = emu.getPlayerPos();
    const startX = p.x;
    const startY = p.y - 24;
    // Place enemy directly above player, mark on-screen, make immune -> tink recoil
    emu.write(0x0070 + slot, startX & 0xff);
    emu.write(0x0090 + slot, startX >> 8);
    emu.write(0x00b0 + slot, startY & 0xff);
    emu.write(0x00d0 + slot, startY >> 8);
    emu.write(0x0380 + slot, emu.read(0x0380 + slot) & 0x7f);
    emu.write(0x0500 + slot, 0x0f);
    emu.step(2, [BTN.B]);
    // Release B so the level-1 Fire shot flies UP into the enemy!
    let sawKbDir = -1;
    for (let i = 0; i < 20; i++) {
      if (sawKbDir < 0) {
        emu.write(0x0070 + slot, startX & 0xff);
        emu.write(0x0090 + slot, startX >> 8);
        emu.write(0x00b0 + slot, startY & 0xff);
        emu.write(0x00d0 + slot, startY >> 8);
      }
      emu.step(1);
      if ((emu.read(0x0340 + slot) & 0xf0) !== 0 && sawKbDir < 0) {
        sawKbDir = emu.read(0x0360 + slot) >> 5;
      }
    }
    expect(emu.fault).toBeNull();
    expect(sawKbDir).toBe(0); // Up = 0!
    const afterY = emu.read(0x00b0 + slot) | (emu.read(0x00d0 + slot) << 8);
    // Enemy must be knocked further UP (away from player), NOT down/sideways!
    expect(afterY).toBeLessThan(startY - 12);
    // Also verify spawn.s monster rescaling ran (ObjectDef & 1 === ObjectMaxHPHi, CurrentHP <= MaxHP)
    for (const o of emu.getObjects()) {
      if (o.slot < 0x0d || o.hp === 0) continue;
      const curHp = (emu.read(0x03c0 + o.slot) + 1) + ((emu.read(0x0400 + o.slot) & 1) << 8);
      const maxHp = (emu.read(0x6a22 - 0x0d + o.slot) + 1) + (emu.read(0x6a34 - 0x0d + o.slot) << 8);
      expect(curHp).toBeLessThanOrEqual(maxHp);
    }
  }, 20000);
});
