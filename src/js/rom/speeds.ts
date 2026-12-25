import type { Module } from 'js65';
import { Rom } from '../rom';

/**
 * 16 smooth speeds (in pixels/frame) covering every distinct vanilla speed
 * (0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 5.0, 6.5, 7.0, 8.0) plus
 * 0.25, 3.5, and 4.0 in monotonically increasing order.
 */
export const EXPANDED_SPEEDS: readonly number[] = [
  0.25, // $00 (new)
  0.50, // $01 (vanilla $00)
  0.75, // $02 (vanilla $01)
  1.00, // $03 (vanilla $02)
  1.25, // $04 (vanilla $03)
  1.50, // $05 (vanilla $04)
  1.75, // $06 (vanilla $05, $0c)
  2.00, // $07 (vanilla $06, $0f - player normal)
  2.50, // $08 (vanilla $07, $0d - player Speed Boots)
  3.00, // $09 (vanilla $0e)
  3.50, // $0a (new)
  4.00, // $0b (new)
  5.00, // $0c (vanilla $08 - knockback)
  6.50, // $0d (vanilla $09 - Crystalis / Thunder 3 / footballs)
  7.00, // $0e (vanilla $0b - Mado 2)
  8.00, // $0f (vanilla $0a - sword shots)
];

/** Maps each vanilla 4-bit speed index ($00..$0f) to its exact EXPANDED_SPEEDS index. */
export const VANILLA_TO_EXPANDED_SPEED: readonly number[] = [
  0x01, // 0: 0.50
  0x02, // 1: 0.75
  0x03, // 2: 1.00
  0x04, // 3: 1.25
  0x05, // 4: 1.50
  0x06, // 5: 1.75
  0x07, // 6: 2.00
  0x08, // 7: 2.50
  0x0c, // 8: 5.00
  0x0d, // 9: 6.50
  0x0f, // a: 8.00
  0x0e, // b: 7.00 (16-dir)
  0x06, // c: 1.75 (16-dir)
  0x08, // d: 2.50 (16-dir)
  0x09, // e: 3.00 (16-dir)
  0x07, // f: 2.00 (16-dir)
];

/**
 * Direction resolution tag packed into bits 7..6 of ObjectData's speed byte at load time.
 * $00 = 8-dir (matches zero-initialized WRAM default for player/NPCs/swords),
 * $40 = 16-dir, $80 = 32-dir (bit 7 set -> fast `bmi` path in ComputeDisplacementVector).
 */
export const DIR_MODE_8  = 0x00;
export const DIR_MODE_16 = 0x40;
export const DIR_MODE_32 = 0x80;

/**
 * ObjectData IDs upgraded to native 32-direction aiming/motion:
 *   $c6 = Sabera 1 fireballs, $c9 = Sabera 2 fireballs.
 */
export const OBJECTS_32_DIR = new Set<number>([0xc6, 0xc9]);

/**
 * Computes exact 16-frame Bresenham-dithered signed integer steps for velocity `v` (px/frame).
 * Guarantees cumulative error < 0.5 px at every frame and sum(steps) === round(16 * v).
 */
function dither16(v: number): number[] {
  const out: number[] = [];
  let prev = 0;
  for (let f = 1; f <= 16; f++) {
    const cur = Math.round(v * f);
    out.push((cur - prev) & 0xff);
    prev = cur;
  }
  return out;
}

/**
 * Generates the exact 8,192-byte page-aligned 32-dir x 16-frame x 16-speed lookup
 * tables in PRG bank $39 ($a000..$bfff):
 *   - $a000..$afff: dy for speeds 0..15, half-circle dirs 0..15, frames 0..15
 *   - $b000..$bfff: dx for speeds 0..15, half-circle dirs 0..15, frames 0..15
 * Directions 16..31 use half-circle negation (-dy, -dx) in speed.s.
 */
export function buildExpandedSpeedTables(rom: Rom): Module {
  const a = rom.assembler();
  a.segment('39');

  const dyBytes = new Uint8Array(16 * 16 * 16);
  const dxBytes = new Uint8Array(16 * 16 * 16);

  for (let s = 0; s < 16; s++) {
    const spd = EXPANDED_SPEEDS[s];
    for (let d = 0; d < 16; d++) {
      const theta = (d * Math.PI) / 16;
      const dySteps = dither16(-spd * Math.cos(theta));
      const dxSteps = dither16(spd * Math.sin(theta));
      const base = (s << 8) | (d << 4);
      for (let f = 0; f < 16; f++) {
        dyBytes[base + f] = dySteps[f];
        dxBytes[base + f] = dxSteps[f];
      }
    }
  }

  a.org(0xa000, 'ExpandedSpeedTableY');
  a.byte(...dyBytes);
  a.org(0xb000, 'ExpandedSpeedTableX');
  a.byte(...dxBytes);
  const mod = a.module();
  for (const c of mod.chunks ?? []) c.overwrite = 'allow';
  return mod;
}

/**
 * Remaps all ObjectData speed bytes from vanilla ($00..$0f) to `dirMode | newSpeed`
 * so LoadOneObjectData can unpack both ObjectDirMode ($61a0,x) and ObjectSpeed ($0340,x).
 *
 * Note: ObjectData.data is already unpacked into a 32-element array where
 * data[2] corresponds to $0340 (ObjectSpeed).
 */
export function remapObjectSpeedsForExpanded(rom: Rom): void {
  for (const obj of rom.objects) {
    if (!obj || !obj.data || obj.data.length < 14) continue;
    const rawSpd = obj.data[2];
    if (rawSpd === 0) {
      // Only upgrade implicit speed-0 (0.50 px/fr) on active objects with an action script
      if (obj.data[13] !== 0) {
        obj.data[2] = DIR_MODE_8 | VANILLA_TO_EXPANDED_SPEED[0];
      }
      continue;
    }
    const oldSpd = rawSpd & 0x0f;
    const newSpd = VANILLA_TO_EXPANDED_SPEED[oldSpd] ?? oldSpd;
    const dirMode = OBJECTS_32_DIR.has(obj.id)
      ? DIR_MODE_32
      : oldSpd >= 0x0b
        ? DIR_MODE_16
        : DIR_MODE_8;
    obj.data[2] = dirMode | newSpd;
  }
}

export class Speeds {
  constructor(readonly rom: Rom) {}
}
