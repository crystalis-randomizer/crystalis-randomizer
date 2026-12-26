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
});
