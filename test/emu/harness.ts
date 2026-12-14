import * as fs from 'fs';
import * as path from 'path';
import {FlagSet} from '../../src/js/flagset';
import type {ShuffleData} from '../../src/js/appatch';

// Resolve sibling jsnesx repo, vanilla ROM, and built patch bundle relative to randomizer root.
const ROOT = path.resolve(import.meta.dir, '../..');
export const DEFAULT_ROM_PATH = path.join(ROOT, 'Crystalis.nes');
export const JSNESX_PATH = path.resolve(ROOT, '../jsnesx/src/nes.js');
const PATCH_BUNDLE_PATH = path.join(ROOT, 'target/debug/js/patch.js');

export const HAS_EMU_DEPS =
    fs.existsSync(DEFAULT_ROM_PATH) &&
    fs.existsSync(JSNESX_PATH) &&
    fs.existsSync(PATCH_BUNDLE_PATH);

export const BTN = {
  A: 0,
  B: 1,
  SELECT: 2,
  START: 3,
  UP: 4,
  DOWN: 5,
  LEFT: 6,
  RIGHT: 7,
} as const;

const ILLEGAL_JAM_OPCODES = new Set([
  0x00, // BRK (never legitimately executed by Crystalis)
  0x02, 0x12, 0x22, 0x32, 0x42, 0x52, 0x62, 0x72, 0x92, 0xb2, 0xd2, 0xf2,
]);

export interface CpuFault {
  reason: string;
  pc: number;
  prgAddr: number | null;
  op: number;
  a: number;
  x: number;
  y: number;
  sp: number;
  frame: number;
  symbol: string;
}

export interface ObjectState {
  slot: number;
  identity: number;
  metasprite: number;
  action: number;
  hp: number;
  maxHp: number;
  elements: number;
  x: number;
  y: number;
}

export interface ShuffleOptions {
  flags?: string | FlagSet;
  seed?: number;
  romPath?: string;
  predetermined?: ShuffleData;
}

export class CrystalisHarness {
  readonly nes: any;
  readonly rom: Uint8Array;
  readonly linkChunks: any[];
  frameCount = 0;
  fault: CpuFault | null = null;
  private baseSavestate: ArrayBuffer | null = null;
  private prevPc = 0;
  private prevPrgAddr: number | null = null;

  private constructor(nes: any, rom: Uint8Array, linkChunks: any[]) {
    this.nes = nes;
    this.rom = rom;
    this.linkChunks = linkChunks;
    this.installWatchdog();
  }

  static async create(opts: ShuffleOptions = {}): Promise<CrystalisHarness> {
    const romPath = opts.romPath ?? DEFAULT_ROM_PATH;
    const orig = new Uint8Array(fs.readFileSync(romPath));
    const rom = orig.slice();
    const flags = opts.flags instanceof FlagSet
        ? opts.flags
        : new FlagSet(opts.flags ?? '@Standard');
    const seed = opts.seed ?? 1;

    const patch = await import(PATCH_BUNDLE_PATH);
    const [shuffled]: [Uint8Array, number] =
        await patch.shuffle(rom, seed, flags, undefined, undefined, undefined, opts.predetermined);
    const linkChunks = (globalThis as any).linkChunks ?? [];

    const {NES} = await import(JSNESX_PATH);
    const nes = new NES({emulateSound: false});
    nes.ppu.renderThisFrame = false;
    nes.loadROM(shuffled);

    return new CrystalisHarness(nes, shuffled, linkChunks);
  }

  private resolveSymbol(prgAddr: number | null): string {
    if (prgAddr == null) return '(ram)';
    for (const c of this.linkChunks) {
      if (c.overlaps || c.offset == null) continue;
      if (prgAddr >= c.offset && prgAddr < c.offset + c.size) {
        const rel = prgAddr - c.offset;
        let label = c.name || '?';
        let bestOff = -1;
        if (c.labelIndex) {
          for (const [k, v] of c.labelIndex) {
            if (v <= rel && v > bestOff) {
              bestOff = v;
              label = k;
            }
          }
        }
        const src = c.sourceMap?.get(rel);
        const loc = src ? ` (${src.file}:${src.line})` : '';
        return `${label}+$${(rel - Math.max(0, bestOff)).toString(16)}${loc}`;
      }
    }
    return `prg:$${prgAddr.toString(16)}`;
  }

  private installWatchdog(): void {
    const self = this;
    this.nes.debug.logCpu = (op: number, pc: number) => {
      if (self.fault) return;
      const badRamPc = pc >= 0x0080 && pc < 0x8000;
      const badOp = ILLEGAL_JAM_OPCODES.has(op);
      if (badRamPc || badOp) {
        const bank = pc >= 0x8000 ? self.nes.mmap.prgRomBank(pc) : null;
        const prgAddr =
            bank != null ? self.nes.mmap.prgRomAddress(bank, pc) : null;
        const reason = badRamPc
            ? `PC executed in RAM at $${pc.toString(16)}`
            : `Executed illegal/BRK opcode $${op.toString(16).padStart(2, '0')} at $${pc.toString(16)}`;
        self.fault = {
          reason: `${reason} (prev PC=$${self.prevPc.toString(16)} ${self.resolveSymbol(self.prevPrgAddr)})`,
          pc,
          prgAddr,
          op,
          a: self.nes.cpu.REG_ACC,
          x: self.nes.cpu.REG_X,
          y: self.nes.cpu.REG_Y,
          sp: self.nes.cpu.REG_SP & 0xff,
          frame: self.frameCount,
          symbol: self.resolveSymbol(prgAddr),
        };
        self.nes.debug.break = true;
        return;
      }
      self.prevPc = pc;
      const bank = pc >= 0x8000 ? self.nes.mmap.prgRomBank(pc) : null;
      self.prevPrgAddr =
          bank != null ? self.nes.mmap.prgRomAddress(bank, pc) : null;
    };
  }

  private checkFault(): void {
    if (!this.fault) return;
    const f = this.fault;
    throw new Error(
        `CPU fault on frame ${f.frame}: ${f.reason} ` +
        `[${f.symbol}, A=$${f.a.toString(16)} X=$${f.x.toString(16)} ` +
        `Y=$${f.y.toString(16)} SP=$${f.sp.toString(16)}]`);
  }

  /** Read CPU bus byte ($0000-$07ff RAM, $6000-$7fff SRAM). */
  read(addr: number): number {
    if (addr < 0x2000) return this.nes.cpu.ram[addr & 0x7ff];
    if (addr >= 0x6000 && addr < 0x8000) {
      return this.nes.mmap.prgRam[addr - 0x6000];
    }
    return this.nes.cpu.load(addr);
  }

  /** Write CPU bus byte ($0000-$07ff RAM, $6000-$7fff SRAM). */
  write(addr: number, val: number): void {
    if (addr < 0x2000) {
      this.nes.cpu.ram[addr & 0x7ff] = val & 0xff;
    } else if (addr >= 0x6000 && addr < 0x8000) {
      this.nes.mmap.prgRam[addr - 0x6000] = val & 0xff;
    } else {
      this.nes.cpu.write(addr, val & 0xff);
    }
  }

  read16(addr: number): number {
    return this.read(addr) | (this.read(addr + 1) << 8);
  }

  get mainLoopMode(): number { return this.read(0x40); }
  get gameMode(): number { return this.read(0x41); }
  get screenMode(): number { return this.read(0x51); }
  get location(): number { return this.read(0x6c); }
  get playerHp(): number { return this.read(0x03c1); }
  get playerExp(): number { return this.read16(0x0704); }

  getFlag(id: number): boolean {
    const addr = 0x6480 + (id >> 3);
    return !!(this.read(addr) & (1 << (id & 7)));
  }

  setFlag(id: number, on: boolean): void {
    const addr = 0x6480 + (id >> 3);
    const bit = 1 << (id & 7);
    const cur = this.read(addr);
    this.write(addr, on ? (cur | bit) : (cur & ~bit));
  }

  setButtons(buttons: readonly number[]): void {
    this.nes.resetControllers();
    for (const b of buttons) this.nes.buttonDown(1, b);
  }

  step(frames = 1, buttons: readonly number[] = []): void {
    this.setButtons(buttons);
    for (let i = 0; i < frames; i++) {
      this.nes.debug.break = false;
      this.nes.frame();
      this.frameCount++;
      this.checkFault();
    }
    this.nes.resetControllers();
  }

  waitUntil(
      pred: () => boolean, maxFrames = 600,
      buttons: readonly number[] = []): boolean {
    this.setButtons(buttons);
    try {
      for (let i = 0; i < maxFrames; i++) {
        if (pred()) return true;
        this.nes.debug.break = false;
        this.nes.frame();
        this.frameCount++;
        this.checkFault();
      }
      return pred();
    } finally {
      this.nes.resetControllers();
    }
  }

  /** Boot past title screen & intro until normal gameplay ($40=1, $41=8). */
  bootToGameplay(maxFrames = 1200): void {
    for (let i = 0; i < maxFrames; i++) {
      if (this.mainLoopMode === 1 && this.gameMode === 8) {
        // Walk down off Mezame's InitialAction trigger square and settle.
        this.step(20, [BTN.DOWN]);
        if (this.gameMode !== 8 || this.screenMode !== 0) {
          this.advanceDialog(600);
        }
        this.baseSavestate = this.nes.writeSavestate();
        return;
      }
      const press = (i % 12) < 3 ? [BTN.START] :
                    (i % 12) >= 6 && (i % 12) < 9 ? [BTN.A] : [];
      this.step(1, press);
    }
    throw new Error(
        `Timed out booting to gameplay ` +
        `(MainLoopMode=$${this.mainLoopMode.toString(16)}, ` +
        `GameMode=$${this.gameMode.toString(16)})`);
  }

  resetToBase(): void {
    if (!this.baseSavestate) throw new Error('Call bootToGameplay() first');
    this.fault = null;
    this.nes.debug.break = false;
    this.nes.restoreSavestate(this.baseSavestate);
    this.nes.resetControllers();
  }

  /** Warp directly to a location & entrance and wait for normal gameplay. */
  warp(locationId: number, entranceId = 0, maxFrames = 300): void {
    this.write(0x6c, locationId);
    this.write(0x6d, entranceId);
    this.write(0x41, 1);
    const ok = this.waitUntil(
        () => this.location === locationId && this.gameMode === 8 &&
              this.screenMode === 0,
        maxFrames);
    if (!ok) {
      throw new Error(
          `Timed out warping to $${locationId.toString(16)}:${entranceId} ` +
          `(loc=$${this.location.toString(16)} mode=$${this.gameMode.toString(16)} ` +
          `scr=$${this.screenMode.toString(16)})`);
    }
    this.step(5);
  }

  /** Mash A/B to advance any active dialog / item-use / trigger sequence. */
  advanceDialog(maxFrames = 600): void {
    for (let i = 0; i < maxFrames; i++) {
      if (this.gameMode === 8 && this.screenMode === 0) {
        this.step(4);
        if (this.gameMode === 8 && this.screenMode === 0) return;
      }
      const btn = (i % 8) < 2 ? [BTN.A] : [];
      this.step(1, btn);
    }
    throw new Error(
        `Timed out advancing dialog ` +
        `(GameMode=$${this.gameMode.toString(16)}, ` +
        `ScreenMode=$${this.screenMode.toString(16)})`);
  }

  getPlayerPos(): {x: number; y: number} {
    return {
      x: this.read(0x70) | (this.read(0x90) << 8),
      y: this.read(0xb0) | (this.read(0xd0) << 8),
    };
  }

  setPlayerPos(x: number, y: number): void {
    this.write(0x70, x & 0xff);
    this.write(0x90, (x >> 8) & 0xff);
    this.write(0xb0, y & 0xff);
    this.write(0xd0, (y >> 8) & 0xff);
  }

  /** Read all active objects in slots $0d..$1f (NPCs, monsters, chests, bosses). */
  getObjects(): ObjectState[] {
    const out: ObjectState[] = [];
    for (let slot = 0x0d; slot < 0x20; slot++) {
      const action = this.read(0x04a0 + slot);
      const ms = this.read(0x0300 + slot);
      const id = this.read(0x0560 + slot);
      if (ms === 0xff || (action === 0 && ms === 0 && id === 0)) continue;
      out.push({
        slot,
        identity: id,
        metasprite: ms,
        action,
        hp: this.read(0x03c0 + slot),
        maxHp: this.read(0x6a20 + slot),
        elements: this.read(0x0500 + slot) & 0x0f,
        x: this.read(0x70 + slot) | (this.read(0x90 + slot) << 8),
        y: this.read(0xb0 + slot) | (this.read(0xd0 + slot) << 8),
      });
    }
    return out;
  }

  /** Place an item into inventory SRAM (using the game's ItemData table). */
  giveItem(itemId: number): void {
    const ptr = (this.nes.rom.rom[0x1db00 + 2 * itemId] |
                 (this.nes.rom.rom[0x1db01 + 2 * itemId] << 8)) + 0x14000;
    const base = 0x6430 + this.nes.rom.rom[ptr];
    const count = this.nes.rom.rom[ptr + 1];
    for (let i = 0; i < count; i++) {
      const cur = this.read(base + i);
      if (cur === itemId) return;
      if (cur === 0xff) {
        this.write(base + i, itemId);
        return;
      }
    }
    throw new Error(`No free inventory slot for item $${itemId.toString(16)}`);
  }

  /** Equip sword (1=Wind, 2=Fire, 3=Water, 4=Thunder, 5=Crystalis) and optional bracelet. */
  equipSword(swordIndex: number, bracelet = 0): void {
    this.write(0x0711, swordIndex);
    this.write(0x0718, bracelet);
  }
}
