import type { Module } from 'js65';
import { Rom } from '../rom';

/**
 * 32 smooth speeds (in pixels/frame) from 0.25 to 8.00 in exact 0.25 increments:
 *   speed(s) = (s + 1) * 0.25
 * Every distinct vanilla speed (0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0,
 * 5.0, 6.5, 7.0, 8.0) is represented with 100% exactness.
 *   - Speeds $00..$0f (0.25..4.00) live in PRG bank $3a ($a000..$bfff).
 *   - Speeds $10..$1f (4.25..8.00) live in PRG bank $3b ($a000..$bfff).
 */
export const EXPANDED_SPEEDS: readonly number[] = Array.from(
  { length: 32 },
  (_, s) => (s + 1) * 0.25,
);

/** Maps each vanilla 4-bit speed index ($00..$0f) to its exact 5-bit EXPANDED_SPEEDS index ($00..$1f). */
export const VANILLA_TO_EXPANDED_SPEED: readonly number[] = [
  0x01, // 0: 0.50
  0x02, // 1: 0.75
  0x03, // 2: 1.00
  0x04, // 3: 1.25
  0x05, // 4: 1.50
  0x06, // 5: 1.75
  0x07, // 6: 2.00
  0x09, // 7: 2.50
  0x13, // 8: 5.00
  0x19, // 9: 6.50
  0x1f, // a: 8.00
  0x1b, // b: 7.00 (16-dir)
  0x06, // c: 1.75 (16-dir)
  0x09, // d: 2.50 (16-dir)
  0x0b, // e: 3.00 (16-dir)
  0x07, // f: 2.00 (16-dir)
];

/**
 * Direction resolution tag packed into bits 6..5 of ObjectData's speed byte at load time.
 * Bit 7 ($80) is RESERVED for rescalemonsters.ts's monster-rescale flag read by spawn.s!
 * Bit 4 ($10) carries speed bit 4 (0 = bank $3a [0.25..4.00], 1 = bank $3b [4.25..8.00]).
 * LoadObjectSpeedAndDirMode shifts bits 6..5 left into bits 7..6 of ObjectDirMode ($61a0,x):
 *   $00 = 8-dir, $20 -> $40 = 16-dir, $40 -> $80 = 32-dir.
 */
export const DIR_MODE_8  = 0x00;
export const DIR_MODE_16 = 0x20;
export const DIR_MODE_32 = 0x40;

/**
 * ObjectData IDs upgraded to native 32-direction aiming/motion:
 *   $88 = Mado 1, $93 = Mado 2, $fc = Mado Shuriken,
 *   $c6 = Sabera 1 fireballs, $c9 = Sabera 2 fireballs.
 */
export const OBJECTS_32_DIR = new Set<number>([0x88, 0x93, 0xc6, 0xc9, 0xfc]);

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
 * Generates:
 *   1. 16,384-byte page-aligned 32-dir x 16-frame x 32-speed lookup tables across
 *      even/odd PRG banks $3a (speeds 0..15: 0.25..4.00) and $3b (speeds 16..31: 4.25..8.00):
 *        - $a000..$afff: dy for 16 speeds x 16 half-circle dirs x 16 frames
 *        - $b000..$bfff: dx for 16 speeds x 16 half-circle dirs x 16 frames
 *      Directions 16..31 use half-circle negation (-dy, -dx) in speed.s.
 *   2. 1,024-byte page-aligned 32x32 Atan2_32 table at 1a:$8700..$8aff (matching
 *      VectorBetweenObjectsXY's exact $8000..$83ff indexing) for 32-dir aiming.
 */
export function buildExpandedSpeedTables(rom: Rom): Module {
  const a = rom.assembler();

  for (const [bankIdx, segName, yLabel, xLabel] of [
    [0, '3a:a', 'ExpandedSpeedTableY_Lo', 'ExpandedSpeedTableX_Lo'],
    [1, '3b',   'ExpandedSpeedTableY_Hi', 'ExpandedSpeedTableX_Hi'],
  ] as const) {
    a.segment(segName);
    const dyBytes = new Uint8Array(16 * 16 * 16);
    const dxBytes = new Uint8Array(16 * 16 * 16);

    for (let s = 0; s < 16; s++) {
      const spd = EXPANDED_SPEEDS[bankIdx * 16 + s];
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

    a.org(0xa000, yLabel);
    a.byte(...dyBytes);
    a.org(0xb000, xLabel);
    a.byte(...dxBytes);
  }

  // 1 KB 32x32 Atan2_32 lookup table at 1a:$8700..$8aff for VectorBetweenObjectsXY.
  // Indexing matches vanilla 1a:$8000..$83ff: offset = (dyIdx << 5) | dxIdx,
  // where dx = dxIdx - 16, dy = dyIdx - 16, and angle 0 = Up, 8 = Right, 16 = Down, 24 = Left.
  const atan32 = new Uint8Array(1024);
  for (let dyIdx = 0; dyIdx < 32; dyIdx++) {
    const dy = dyIdx - 16;
    for (let dxIdx = 0; dxIdx < 32; dxIdx++) {
      const dx = dxIdx - 16;
      const angle = (dx === 0 && dy === 0)
        ? 0
        : Math.round((Math.atan2(dx, -dy) / (2 * Math.PI)) * 32) & 31;
      atan32[(dyIdx << 5) | dxIdx] = angle;
    }
  }
  a.segment('1a');
  a.org(0x8700, 'Atan2_32_Table');
  a.byte(...atan32);

  const mod = a.module();
  for (const c of mod.chunks ?? []) c.overwrite = 'allow';
  return mod;
}

/**
 * Remaps all ObjectData speed bytes from vanilla ($00..$0f) to `dirMode | newSpeed`
 * (where `newSpeed` is 5-bit $00..$1f and `dirMode` is in bits 7..6) so
 * LoadOneObjectData can unpack ObjectDirMode ($61a0,x) and ObjectSpeed ($0340,x).
 *
 * When `nerfMado2` is enabled, Mado 2 ($93) also gets a smoother speed nerf
 * from 7.00 px/fr ($1b) to 5.50 px/fr ($15).
 */
export function remapObjectSpeedsForExpanded(rom: Rom, nerfMado2 = false): void {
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
    const rescaleBit = rawSpd & 0x80;
    const oldSpd = rawSpd & 0x0f;
    let newSpd = VANILLA_TO_EXPANDED_SPEED[oldSpd] ?? oldSpd;
    if (nerfMado2 && obj.id === 0x93) {
      newSpd = 0x15; // 5.50 px/fr instead of vanilla 7.00 px/fr ($1b)
    }
    const dirMode = OBJECTS_32_DIR.has(obj.id)
      ? DIR_MODE_32
      : oldSpd >= 0x0b
        ? DIR_MODE_16
        : DIR_MODE_8;
    obj.data[2] = rescaleBit | dirMode | newSpd;
  }
}

export class Speeds {
  constructor(readonly rom: Rom) {}
}
