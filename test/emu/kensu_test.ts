import {describe, it, expect} from 'bun:test';
import {CrystalisHarness, HAS_EMU_DEPS} from './harness';

const describeEmu = HAS_EMU_DEPS ? describe : describe.skip;

const LOC_SWAN_DANCE_HALL = 0xf1;
const LOC_GOA_KENSU = 0xba;
const ITEM_LOVE_PENDANT = 0x3b;
const ITEM_IVORY_STATUE = 0x3d;
const ADDR_ITEM_USE = 0x1c31e;
const ADDR_CHECK_REQ_NPC_SLOT = 0x0643;

function findSymbolPrg(emu: CrystalisHarness, name: string): number {
  let found = -1;
  for (const c of emu.linkChunks) {
    if (c.overlaps || c.offset == null) continue;
    if (c.name === name) found = c.offset;
    if (c.labelIndex?.has(name)) found = c.offset + c.labelIndex.get(name);
  }
  return found;
}

describeEmu('Issue #170: Kensu turn-in interactions', () => {
  it('gives Love Pendant to Kensu in Swan Dance Hall without crashing', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    emu.bootToGameplay();

    const grantPrg = findSymbolPrg(emu, 'GrantItemThenDisappear');
    const disappearPrg = findSymbolPrg(emu, '_3d31f');
    expect(grantPrg).toBeGreaterThanOrEqual(0);
    expect(disappearPrg).toBeGreaterThanOrEqual(0);
    let hitGrant = false;
    let hitDisappear = false;
    const origLog = emu.nes.debug.logCpu;
    emu.nes.debug.logCpu = (op: number, pc: number) => {
      if (pc >= 0x8000) {
        const b = emu.nes.mmap.prgRomBank(pc);
        const prg = b != null ? emu.nes.mmap.prgRomAddress(b, pc) : -1;
        if (prg === ADDR_ITEM_USE) emu.write(ADDR_CHECK_REQ_NPC_SLOT, 0x0e);
        if (prg === grantPrg) hitGrant = true;
        if (hitGrant && prg === disappearPrg) hitDisappear = true;
      }
      origLog(op, pc);
    };

    emu.warp(LOC_SWAN_DANCE_HALL, 0);
    emu.giveItem(ITEM_LOVE_PENDANT);
    emu.write(0x0715, ITEM_LOVE_PENDANT - 0x1c);
    emu.write(0x41, 6); // MainGameModeJump_06_ItemUse
    emu.step(20);
    emu.advanceDialog(600);
    emu.step(20);
    emu.advanceDialog(600);

    expect(hitGrant).toBe(true);
    expect(hitDisappear).toBe(true);
    expect(emu.fault).toBeNull();
    expect(emu.gameMode).toBe(8);
  });

  it('uses Ivory Statue on Slime Kensu in Goa Fortress without crashing', async () => {
    const emu = await CrystalisHarness.create({flags: '@Standard', seed: 1});
    emu.bootToGameplay();

    const ivoryPrg = findSymbolPrg(emu, 'UseIvoryStatue');
    const readCoordsPrg = findSymbolPrg(emu, 'ReadObjectCoordinatesInto_34_37');
    const writeCoordsPrg = findSymbolPrg(emu, 'WriteObjectCoordinatesFrom_34_37');
    expect(ivoryPrg).toBeGreaterThanOrEqual(0);
    expect(readCoordsPrg).toBeGreaterThanOrEqual(0);
    expect(writeCoordsPrg).toBeGreaterThanOrEqual(0);
    let hitIvory = false;
    let hitReadCoords = false;
    let hitWriteCoords = false;
    const origLog = emu.nes.debug.logCpu;
    emu.nes.debug.logCpu = (op: number, pc: number) => {
      if (pc >= 0x8000) {
        const b = emu.nes.mmap.prgRomBank(pc);
        const prg = b != null ? emu.nes.mmap.prgRomAddress(b, pc) : -1;
        if (prg === ADDR_ITEM_USE) emu.write(ADDR_CHECK_REQ_NPC_SLOT, 0x0d);
        if (prg === ivoryPrg) hitIvory = true;
        if (hitIvory && prg === readCoordsPrg) hitReadCoords = true;
        if (hitIvory && prg === writeCoordsPrg) hitWriteCoords = true;
      }
      origLog(op, pc);
    };

    emu.warp(LOC_GOA_KENSU, 0);
    emu.giveItem(ITEM_IVORY_STATUE);
    emu.write(0x0715, ITEM_IVORY_STATUE - 0x1c);
    emu.write(0x41, 6); // MainGameModeJump_06_ItemUse
    emu.step(20);
    emu.advanceDialog(600);
    emu.step(20);
    emu.advanceDialog(600);

    expect(hitIvory).toBe(true);
    expect(hitReadCoords).toBe(true);
    expect(hitWriteCoords).toBe(true);
    expect(emu.fault).toBeNull();
    expect(emu.gameMode).toBe(8);
  });
});
