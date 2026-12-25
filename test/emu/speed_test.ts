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

describeEmu('Expanded 32x16x16 Speed & Direction Engine', () => {
  it('fires 32-direction Sabera 2 fireballs with low lag and zero CPU faults', async () => {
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
    // Sabera 2 should stay alive and emit >12 distinct 32-dir angles (including values >= 16).
    expect(fireballDirs.size).toBeGreaterThan(12);
    expect([...fireballDirs].some(d => d >= 16)).toBe(true);
    // Lag should stay well below vanilla (~29% dropped frames -> < 15%).
    expect(droppedFrames).toBeLessThan(Math.floor(frames * 0.15));
  }, 20000);
});
