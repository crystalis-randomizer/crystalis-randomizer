// Development tool: dump pseudo-screenshot area atlases as a ZIP of PNGs.
//
// Programmatic API:
//   import {dumpAreaMapsZip, renderAreaMaps} from './tools/dump_maps';
//   const zipBytes = dumpAreaMapsZip(romOrBytes, {scale: 2});
//
// CLI usage:
//   bun src/js/tools/dump_maps.ts Crystalis.nes maps.zip [--scale=2] [--seed=1] [--overworld] [--dungeons]
//
// Intentionally NOT imported by the main web/CLI bundles so it adds 0 bytes to production builds.

import {deflateSync} from 'zlib';
import {Rom} from '../rom';
import {Area, Areas} from '../rom/area';
import {Location, Spawn} from '../rom/location';
import {Monster} from '../rom/monster';

// Standard NES RGB palette (0xRRGGBB) matching src/js/view/maps.js
const NES_COLORS = [
  0x525252, 0x0000B4, 0x0000A0, 0x3D00B1, 0x690074, 0x5B0000, 0x5F0000, 0x401800,
  0x102F00, 0x084A08, 0x006700, 0x004212, 0x00286D, 0x000000, 0x000000, 0x000000,
  0xE7D5C4, 0x0040FF, 0x220EDC, 0x6B47FF, 0x9F00D7, 0xD70A68, 0xBC1900, 0xB15400,
  0x5B6A00, 0x038C00, 0x00AB00, 0x00882C, 0x0072A4, 0x000000, 0x000000, 0x000000,
  0xF8F8F8, 0x3CABFF, 0x8179FF, 0xC55BFF, 0xF248FF, 0xFF49DF, 0xFF6D47, 0xF7B400,
  0xFFE000, 0x75E300, 0x2BF403, 0x2EB878, 0x18E2E5, 0x787878, 0x000000, 0x000000,
  0xFFFFFF, 0xBEF2FF, 0xB8B8F8, 0xD8B8F8, 0xFFB6FF, 0xFFC3FF, 0xFFD1C7, 0xFFDA9A,
  0xF8ED88, 0xDDFF83, 0xB8F8B8, 0xACF8F5, 0xB0FFFF, 0xF8D8F8, 0x000000, 0x000000,
];

export interface DumpMapsOptions {
  /** Power-of-two scale-down factor (1, 2, 4, 8, ...). Default: 2. */
  scale?: number;
  /** Optional filter of region slugs to render (defaults to all regions). */
  regions?: readonly string[];
  /** Include default spawns (enemies, NPCs, chests, mimics). Default: true. */
  includeSpawns?: boolean;
  /** Include shop/inn interiors (inn, armor, tool, pawn). Default: false. */
  includeShops?: boolean;
}

const SKIPPED_SHOP_TYPES = new Set(['inn', 'armor', 'tool', 'pawn']);

export interface RenderedAreaMap {
  /** Slug filename (without .png), e.g. '01-valley-of-wind'. */
  slug: string;
  /** Human-readable region title. */
  title: string;
  width: number;
  height: number;
  /** Encoded PNG bytes. */
  png: Uint8Array;
}

interface RegionDef {
  slug: string;
  title: string;
  areas: readonly Area[];
}

// Logical atlas regions: each collects an overworld (or major dungeon) with its
// neighboring towns and caves.
const ATLAS_REGIONS: readonly RegionDef[] = [
  {
    slug: '01-valley-of-wind',
    title: 'Valley of Wind',
    areas: [
      Areas.Mezame, Areas.Leaf, Areas.ValleyOfWind, Areas.Windmill,
      Areas.WindmillCave, Areas.ZebuCave, Areas.EastCave, Areas.SealedCave,
    ],
  },
  {
    slug: '02-mt-sabre-west',
    title: 'Mt. Sabre West',
    areas: [Areas.MtSabreWest],
  },
  {
    slug: '03-cordel-plains',
    title: 'Cordel Plains',
    areas: [
      Areas.CordelPlain, Areas.Brynmaer, Areas.StomHouse,
      Areas.Swamp, Areas.Oak, Areas.Amazones,
    ],
  },
  {
    slug: '04-mt-sabre-north',
    title: 'Mt. Sabre North',
    areas: [Areas.MtSabreNorth, Areas.Nadare],
  },
  {
    slug: '05-waterfall-valley',
    title: 'Waterfall Valley',
    areas: [
      Areas.WaterfallValley, Areas.WaterfallCave, Areas.LimeTreeValley,
      Areas.LimeTreeLake, Areas.KirisaPlantCave, Areas.KirisaMeadow,
      Areas.FogLampCave,
    ],
  },
  {
    slug: '06-portoa-and-sea',
    title: 'Portoa & Angry Sea',
    areas: [
      Areas.Portoa, Areas.PortoaPalace, Areas.FishermanHouse,
      Areas.UndergroundChannel, Areas.AngrySea, Areas.Lighthouse,
      Areas.Joel, Areas.JoelPassage, Areas.ZombieTown,
      Areas.Swan, Areas.SwanGate,
    ],
  },
  {
    slug: '07-evil-spirit-island',
    title: 'Evil Spirit Island',
    areas: [
      Areas.EvilSpiritIslandEntrance, Areas.EvilSpiritIsland,
      Areas.SaberaFortress,
    ],
  },
  {
    slug: '08-goa-valley',
    title: 'Goa Valley',
    areas: [Areas.GoaValley, Areas.Goa],
  },
  {
    slug: '09-mt-hydra',
    title: 'Mt. Hydra & Shyron',
    areas: [Areas.MtHydra, Areas.Shyron, Areas.ShyronTemple, Areas.Styx],
  },
  {
    slug: '10-goa-fortress',
    title: 'Goa Fortress',
    areas: [Areas.GoaFortress, Areas.FortressBasement],
  },
  {
    slug: '11-desert-1',
    title: 'Desert 1 & Oasis',
    areas: [
      Areas.Desert1, Areas.OasisEntrance, Areas.OasisCave,
      Areas.DesertCave1, Areas.Sahara, Areas.SaharaMeadow,
    ],
  },
  {
    slug: '12-desert-2',
    title: 'Desert 2, Pyramid & Crypt',
    areas: [Areas.Desert2, Areas.DesertCave2, Areas.Pyramid, Areas.Crypt],
  },
  {
    slug: '13-tower',
    title: 'Tower',
    areas: [Areas.Tower],
  },
];

// --- Minimal RGBA image buffer ---

class RgbaImage {
  readonly data: Uint8Array;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8Array(width * height * 4);
  }

  fill(r: number, g: number, b: number, a = 255): this {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = a;
    }
    return this;
  }

  setPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    if (a === 255) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = 255;
    } else if (a > 0) {
      const inv = 255 - a;
      this.data[i] = (r * a + this.data[i] * inv) / 255;
      this.data[i + 1] = (g * a + this.data[i + 1] * inv) / 255;
      this.data[i + 2] = (b * a + this.data[i + 2] * inv) / 255;
      this.data[i + 3] = 255;
    }
  }

  setRgb(x: number, y: number, rgb: number): void {
    this.setPixel(x, y, (rgb >>> 16) & 0xff, (rgb >>> 8) & 0xff, rgb & 0xff, 255);
  }

  fillRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, r, g, b, a);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
    for (let px = x; px < x + w; px++) {
      this.setPixel(px, y, r, g, b, a);
      this.setPixel(px, y + h - 1, r, g, b, a);
    }
    for (let py = y; py < y + h; py++) {
      this.setPixel(x, py, r, g, b, a);
      this.setPixel(x + w - 1, py, r, g, b, a);
    }
  }

  blit(src: RgbaImage, dx: number, dy: number): void {
    for (let sy = 0; sy < src.height; sy++) {
      const ty = dy + sy;
      if (ty < 0 || ty >= this.height) continue;
      for (let sx = 0; sx < src.width; sx++) {
        const tx = dx + sx;
        if (tx < 0 || tx >= this.width) continue;
        const si = (sy * src.width + sx) * 4;
        const di = (ty * this.width + tx) * 4;
        this.data[di] = src.data[si];
        this.data[di + 1] = src.data[si + 1];
        this.data[di + 2] = src.data[si + 2];
        this.data[di + 3] = src.data[si + 3];
      }
    }
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, thickness = 1): void {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    let dx = Math.abs(x1 - x0);
    let dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    const rad = Math.floor(thickness / 2);
    while (true) {
      if (thickness <= 1) {
        this.setPixel(x0, y0, r, g, b);
      } else {
        this.fillRect(x0 - rad, y0 - rad, thickness, thickness, r, g, b);
      }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  }

  drawDot(cx: number, cy: number, radius: number, r: number, g: number, b: number): void {
    cx = Math.round(cx);
    cy = Math.round(cy);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) {
          this.setPixel(cx + dx, cy + dy, r, g, b);
        }
      }
    }
  }

  downsample(scale: number): RgbaImage {
    if (scale === 1) return this;
    const nw = Math.max(1, Math.floor(this.width / scale));
    const nh = Math.max(1, Math.floor(this.height / scale));
    const out = new RgbaImage(nw, nh);
    const area = scale * scale;
    for (let oy = 0; oy < nh; oy++) {
      const sy0 = oy * scale;
      for (let ox = 0; ox < nw; ox++) {
        const sx0 = ox * scale;
        let rr = 0, gg = 0, bb = 0;
        for (let dy = 0; dy < scale; dy++) {
          const row = (sy0 + dy) * this.width + sx0;
          for (let dx = 0; dx < scale; dx++) {
            const idx = (row + dx) * 4;
            rr += this.data[idx];
            gg += this.data[idx + 1];
            bb += this.data[idx + 2];
          }
        }
        const di = (oy * nw + ox) * 4;
        out.data[di] = Math.round(rr / area);
        out.data[di + 1] = Math.round(gg / area);
        out.data[di + 2] = Math.round(bb / area);
        out.data[di + 3] = 255;
      }
    }
    return out;
  }
}

// --- Compact 5x7 ASCII bitmap font (32..126) for crisp red labels & titles ---

const FONT_5X7: Record<string, readonly number[]> = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  ':': [0x00, 0x04, 0x00, 0x00, 0x00, 0x04, 0x00],
  '>': [0x10, 0x08, 0x04, 0x02, 0x04, 0x08, 0x10],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  ',': [0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  'A': [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'B': [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  'C': [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  'D': [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  'E': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  'F': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  'H': [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  'M': [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

function drawBitmapText(
  img: RgbaImage,
  x: number,
  y: number,
  text: string,
  r: number,
  g: number,
  b: number,
  bg = true,
): void {
  const upper = text.toUpperCase();
  const w = upper.length * 6 + 2;
  if (bg) {
    img.fillRect(x - 2, y - 1, w + 2, 9, 10, 10, 14, 200);
  }
  let cx = x;
  for (const ch of upper) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (bits & (1 << (4 - col))) {
          // 1px dark shadow for legibility
          img.setPixel(cx + col + 1, y + row + 1, 0, 0, 0, 220);
          img.setPixel(cx + col, y + row, r, g, b, 255);
        }
      }
    }
    cx += 6;
  }
}

// --- Zero-dependency PNG encoder (RGBA8) & ZIP writer (Store) ---

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

export function encodePng(img: RgbaImage): Uint8Array {
  const {width, height, data} = img;
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 4);
    raw[rowOff] = 0; // filter type: None
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), rowOff + 1);
  }
  const compressed = new Uint8Array(deflateSync(raw));
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width, false);
  ihdrDv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function buildZip(entries: readonly {name: string; data: Uint8Array}[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true); // version needed
    ldv.setUint16(6, 0, true); // flags
    ldv.setUint16(8, 0, true); // method: store (PNG is already compressed)
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, entry.data);
    centralParts.push(cdh);
    offset += lfh.length + size;
  }

  const cdSize = centralParts.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const p of centralParts) { out.set(p, pos); pos += p.length; }
  out.set(eocd, pos);
  return out;
}

// --- NES Location + Spawn Rendering ---

function fromTileY(yt: number): number {
  return (yt >> 4) * 240 + (yt & 0xf) * 16;
}

function signed8(x: number): number {
  return x < 0x80 ? x : x - 0x100;
}

function drawPatternTile(
  rom: Rom,
  img: RgbaImage,
  x: number,
  y: number,
  patternId: number,
  paletteColors: readonly number[],
  flip = 0,
): void {
  const patObj = rom.patterns.get(patternId);
  if (!patObj) return;
  const pat = patObj.flip(flip);
  for (let r = 0; r < 8; r++) {
    let hi = pat.pixels[8 | r] << 1;
    let lo = pat.pixels[r];
    for (let c = 7; c >= 0; c--) {
      const z = (hi & 2) | (lo & 1);
      hi >>>= 1;
      lo >>>= 1;
      if (z) {
        const colIdx = paletteColors[z] & 0x3f;
        img.setRgb(x + c, y + r, NES_COLORS[colIdx]);
      }
    }
  }
}

function drawMetasprite(
  rom: Rom,
  img: RgbaImage,
  x: number,
  y: number,
  metaspriteId: number,
  palettes: readonly (readonly number[])[],
  patternPage: number,
): void {
  let ms = rom.metasprites[metaspriteId];
  if (!ms) return;
  let mirrored = false;
  if (ms.mirrored != null) {
    ms = rom.metasprites[ms.mirrored];
    mirrored = true;
  }
  if (!ms || !ms.used || !ms.sprites?.length) return;
  for (const sprite of ms.sprites[0]) {
    let [dx, dy, attr, tile] = sprite;
    if (dx === 0x80) break;
    dx = signed8(dx);
    dy = signed8(dy);
    const pattern = (patternPage << 6) | (tile & 0x3f);
    if (mirrored) {
      dx = -8 - dx;
      attr ^= 0x40;
    }
    const pal = palettes[attr & 3];
    if (pal) {
      drawPatternTile(rom, img, x + dx, y + dy, pattern, pal, attr);
    }
  }
}

function renderLocationUnit(
  rom: Rom,
  locs: readonly Location[],
  scale: number,
  includeSpawns: boolean,
): RgbaImage {
  const primary = locs[0];
  const w = primary.width;
  const h = primary.height;
  const full = new RgbaImage(w * 256, h * 240);

  const tileset = rom.tilesets[primary.tileset];
  const tilePals = [...primary.tilePalettes, 0x7f].map(p => rom.palettes[p]?.colors ?? [0x0f, 0x0f, 0x0f, 0x0f]);
  const tilePats = [...primary.tilePatterns];
  if (primary.animation && rom.tileAnimations[primary.animation]?.pages?.length) {
    tilePats[1] = rom.tileAnimations[primary.animation].pages[0];
  }

  // Fill background with palette 0 color 0
  const bgRgb = NES_COLORS[tilePals[0][0] & 0x3f];
  full.fill((bgRgb >>> 16) & 0xff, (bgRgb >>> 8) & 0xff, bgRgb & 0xff, 255);

  // Collect AlwaysTrue-flagged screens across merged locations so open caves render open.
  const openScreens = new Set<number>();
  for (const loc of locs) {
    for (const f of loc.flags) {
      if (f.flag === rom.flags.AlwaysTrue.id) openScreens.add(f.screen);
    }
  }

  // Render map metatiles
  for (let sy = 0; sy < h; sy++) {
    for (let sx = 0; sx < w; sx++) {
      const sid = primary.screens[sy]?.[sx];
      if (sid == null) continue;
      const screen = rom.screens[sid];
      if (!screen) continue;
      const flagged = openScreens.has((sy << 4) | sx);
      const x0 = sx * 256;
      const y0 = sy * 240;
      for (let ty = 0; ty < 15; ty++) {
        for (let tx = 0; tx < 16; tx++) {
          let mt = screen.tiles[(ty << 4) | tx];
          if (mt < 0x20 && flagged) mt = tileset.alternates[mt];
          const pal = tilePals[tileset.attrs[mt] & 3];
          for (let r = 0; r < 2; r++) {
            for (let c = 0; c < 2; c++) {
              const tile = tileset.tiles[(r << 1) | c][mt];
              const patId = (tilePats[tile & 0x80 ? 1 : 0] << 6) | (tile & 0x7f);
              drawPatternTile(rom, full, x0 + (tx << 4) + (c << 3), y0 + (ty << 4) + (r << 3), patId, pal);
            }
          }
        }
      }
    }
  }

  // Render default spawns across all merged locations (enemies, NPCs, chests, mimics)
  if (includeSpawns) {
    for (const loc of locs) {
      const spritePats = loc.spritePatterns ?? [0, 0];
      const spritePals = [0, 1, ...(loc.spritePalettes ?? [0, 0])].map(
        p => rom.palettes[(p + 0xb0) & 0xff]?.colors ?? [0x0f, 0x16, 0x27, 0x30],
      );
      for (const spawn of loc.spawns) {
        if (!spawn.used) continue;
        drawSpawn(rom, full, spawn, spritePals, spritePats);
      }
    }
  }

  return full.downsample(scale);
}

function drawSpawn(
  rom: Rom,
  img: RgbaImage,
  spawn: Spawn,
  spritePals: readonly (readonly number[])[],
  spritePats: readonly number[],
): void {
  const pat = spritePats[spawn.patternBank ? 1 : 0];
  const y = fromTileY(spawn.yt) + 0x0c;
  const x = ((spawn.xt & 0x7f) << 4) + (spawn.data[2] & 0x40 ? 8 : 0) + 8;

  if (spawn.isMonster()) {
    const obj = rom.objects[spawn.monsterId];
    if (!obj) return;
    let msId = obj.metasprite;
    if (obj instanceof Monster) {
      if (obj.action === 0x29) msId = 0x68;
      else if (obj.action === 0x2a || obj.action === 0x5e) msId = 2 | obj.data[31];
    }
    drawMetasprite(rom, img, x, y, msId, spritePals, pat);
  } else if (spawn.isNpc()) {
    const npc = rom.npcs[spawn.id];
    if (!npc?.data) return;
    const msId = 2 | npc.data[3];
    drawMetasprite(rom, img, x, y, msId, spritePals, pat);
  } else if (spawn.isBoss()) {
    const bossObj = rom.objects[spawn.id];
    if (bossObj) drawMetasprite(rom, img, x, y, bossObj.metasprite, spritePals, pat);
  } else if (spawn.isChest()) {
    // Treasure chest (or mimic)
    drawMetasprite(rom, img, x, y, 0xaa, spritePals, pat);
    // Subtle magenta marker on mimics (chest ID >= 0x70)
    if (spawn.id >= 0x70) {
      img.strokeRect(x - 8, y - 12, 16, 16, 255, 64, 220, 255);
    }
  } else if (spawn.isGeneric()) {
    const obj = rom.objects[spawn.id];
    if (obj) drawMetasprite(rom, img, x, y, obj.metasprite, spritePals, pat);
  }
}

// --- Region Atlas Layout (Seamless Merging, Edge Stitching, Inset Packing, Red Lines/Labels) ---

interface MapUnit {
  /** Representative location ID (primary). */
  id: number;
  /** All location IDs merged into this unit (e.g. seamless pair). */
  locIds: number[];
  locs: Location[];
  name: string;
  /** Full-resolution pixel size. */
  pxW: number;
  pxH: number;
  /** Output (scaled) pixel size. */
  outW: number;
  outH: number;
  /** Placed output coordinates (filled during layout). */
  ox: number;
  oy: number;
  /** True if stitched directly to another unit via edge exit. */
  stitched: boolean;
  img: RgbaImage;
}

interface ExitInfo {
  unitId: number;
  /** Full-res pixel center of exit tile in unit space. */
  px: number;
  py: number;
  edgeDir: 'N' | 'S' | 'W' | 'E' | null;
  destLocId: number;
  destEntrance: number;
}

function exitEdgeDir(loc: Location, xt: number, yt: number): 'N' | 'S' | 'W' | 'E' | null {
  const maxXt = loc.width * 16 - 1;
  const maxY = (loc.height - 1) * 16 + 14; // yt is (sy<<4)|ty with ty in 0..14
  if (xt === 0) return 'W';
  if (xt >= maxXt) return 'E';
  if (yt === 0) return 'N';
  if (yt >= maxY) return 'S';
  return null;
}

function entrancePixel(loc: Location, entranceIdx: number): [number, number] | null {
  const ent = loc.entrances[entranceIdx];
  if (!ent || !ent.used) return null;
  const x = (ent.data[1] << 8) | ent.data[0];
  const y = ent.data[3] * 240 + ent.data[2];
  return [x, y];
}

function boxesOverlap(
  ax: number, ay: number, aw: number, ah: number,
  bx: number, by: number, bw: number, bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function renderRegionAtlas(
  rom: Rom,
  region: RegionDef,
  regionLocs: Location[],
  locToRegion: Map<number, RegionDef>,
  scale: number,
  includeSpawns: boolean,
): RenderedAreaMap {
  // 1. Merge seamless pairs within this region into single MapUnits.
  const regionLocSet = new Set(regionLocs.map(l => l.id));
  const locToUnit = new Map<number, MapUnit>();
  const units: MapUnit[] = [];
  const visited = new Set<number>();

  // Sort larger maps first so main overworld/hub leads each cluster.
  const sortedLocs = [...regionLocs].sort(
    (a, b) => (b.width * b.height) - (a.width * a.height) || a.id - b.id,
  );

  for (const loc of sortedLocs) {
    if (visited.has(loc.id)) continue;
    const group: Location[] = [loc];
    visited.add(loc.id);
    // Find seamless partners with identical dimensions in this region.
    for (const ex of loc.exits) {
      if (!ex.isSeamless()) continue;
      if (!regionLocSet.has(ex.dest) || visited.has(ex.dest)) continue;
      const partner = rom.locations[ex.dest];
      if (partner && partner.width === loc.width && partner.height === loc.height) {
        group.push(partner);
        visited.add(partner.id);
      }
    }
    const img = renderLocationUnit(rom, group, scale, includeSpawns);
    const name = group.length > 1
      ? group[0].name.replace(/\s*(West|East|North|South|Main|Middle)$/, '')
      : group[0].name;
    const unit: MapUnit = {
      id: loc.id,
      locIds: group.map(l => l.id),
      locs: group,
      name,
      pxW: loc.width * 256,
      pxH: loc.height * 240,
      outW: img.width,
      outH: img.height,
      ox: 0,
      oy: 0,
      stitched: false,
      img,
    };
    units.push(unit);
    for (const g of group) locToUnit.set(g.id, unit);
  }

  // 2. Collect non-seamless exits for each unit, collapsing multi-tile doorways
  //    that share the same (unitId, destLocId, destEntrance) into one midpoint.
  const exits: ExitInfo[] = [];
  for (const unit of units) {
    const grouped = new Map<string, {
      sumX: number; sumY: number; count: number;
      edgeDir: 'N' | 'S' | 'W' | 'E' | null;
      destLocId: number; destEntrance: number;
    }>();
    for (const loc of unit.locs) {
      for (const ex of loc.exits) {
        if (ex.isSeamless()) continue;
        const dest = rom.locations[ex.dest];
        if (!dest?.used || !locToRegion.has(ex.dest)) continue;
        const px = ex.xt * 16 + 8;
        const py = fromTileY(ex.yt) + 8;
        const key = `${ex.dest}:${ex.entrance}`;
        const g = grouped.get(key);
        const dir = exitEdgeDir(loc, ex.xt, ex.yt);
        if (g) {
          g.sumX += px;
          g.sumY += py;
          g.count++;
          if (!g.edgeDir && dir) g.edgeDir = dir;
        } else {
          grouped.set(key, {
            sumX: px, sumY: py, count: 1, edgeDir: dir,
            destLocId: ex.dest, destEntrance: ex.entrance,
          });
        }
      }
    }
    for (const g of grouped.values()) {
      exits.push({
        unitId: unit.id,
        px: Math.round(g.sumX / g.count),
        py: Math.round(g.sumY / g.count),
        edgeDir: g.edgeDir,
        destLocId: g.destLocId,
        destEntrance: g.destEntrance,
      });
    }
  }

  // 3. Build edge-stitched clusters via BFS over same-region edge exits.
  const placedInCluster = new Set<number>();
  const clusters: MapUnit[][] = [];

  for (const root of units) {
    if (placedInCluster.has(root.id)) continue;
    root.ox = 0;
    root.oy = 0;
    const cluster: MapUnit[] = [root];
    placedInCluster.add(root.id);
    const queue: MapUnit[] = [root];

    while (queue.length) {
      const cur = queue.shift()!;
      for (const ex of exits) {
        if (ex.unitId !== cur.id || !ex.edgeDir) continue;
        const target = locToUnit.get(ex.destLocId);
        if (!target || target.id === cur.id || placedInCluster.has(target.id)) continue;
        const destLoc = rom.locations[ex.destLocId];
        const entPx = entrancePixel(destLoc, ex.destEntrance);
        if (!entPx) continue;

        let nx = 0, ny = 0;
        const exOutX = Math.round(ex.px / scale);
        const exOutY = Math.round(ex.py / scale);
        const entOutX = Math.round(entPx[0] / scale);
        const entOutY = Math.round(entPx[1] / scale);

        if (ex.edgeDir === 'E') {
          nx = cur.ox + cur.outW;
          ny = cur.oy + exOutY - entOutY;
        } else if (ex.edgeDir === 'W') {
          nx = cur.ox - target.outW;
          ny = cur.oy + exOutY - entOutY;
        } else if (ex.edgeDir === 'S') {
          nx = cur.ox + exOutX - entOutX;
          ny = cur.oy + cur.outH;
        } else {
          nx = cur.ox + exOutX - entOutX;
          ny = cur.oy - target.outH;
        }

        // Guard against overlapping already-placed units in this cluster.
        const overlaps = cluster.some(u =>
          boxesOverlap(nx, ny, target.outW, target.outH, u.ox, u.oy, u.outW, u.outH)
        );
        if (overlaps) continue;

        target.ox = nx;
        target.oy = ny;
        target.stitched = true;
        cluster.push(target);
        placedInCluster.add(target.id);
        queue.push(target);
      }
    }
    clusters.push(cluster);
  }

  // 4. Normalize each cluster to (0, 0) and place insets near their connecting exits
  //    to minimize red-line lengths while preventing overlaps.
  const clusterBoxes = clusters.map((cluster, idx) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const u of cluster) {
      minX = Math.min(minX, u.ox);
      minY = Math.min(minY, u.oy);
      maxX = Math.max(maxX, u.ox + u.outW);
      maxY = Math.max(maxY, u.oy + u.outH);
    }
    for (const u of cluster) {
      u.ox -= minX;
      u.oy -= minY;
    }
    const w = maxX - minX;
    const h = maxY - minY;
    const titleW = cluster.length === 1 ? cluster[0].name.length * 6 + 10 : w;
    return {
      idx,
      cluster,
      w,
      h,
      effW: Math.max(w, titleW),
      ox: 0,
      oy: 0,
      placed: false,
    };
  });

  // Sort clusters by area descending (main overworld cluster first).
  clusterBoxes.sort((a, b) => (b.w * b.h) - (a.w * a.h));
  const unitToClusterBox = new Map<number, typeof clusterBoxes[number]>();
  for (const box of clusterBoxes) {
    for (const u of box.cluster) unitToClusterBox.set(u.id, box);
  }

  // Build inter-cluster connection list with local endpoint offsets.
  interface ClusterLink {
    a: typeof clusterBoxes[number];
    ax: number;
    ay: number;
    b: typeof clusterBoxes[number];
    bx: number;
    by: number;
  }
  const links: ClusterLink[] = [];
  for (const ex of exits) {
    const srcUnit = locToUnit.get(ex.unitId);
    const dstUnit = locToUnit.get(ex.destLocId);
    if (!srcUnit || !dstUnit) continue;
    const boxA = unitToClusterBox.get(srcUnit.id);
    const boxB = unitToClusterBox.get(dstUnit.id);
    if (!boxA || !boxB || boxA === boxB) continue;
    const entPx = entrancePixel(rom.locations[ex.destLocId], ex.destEntrance);
    if (!entPx) continue;
    links.push({
      a: boxA,
      ax: srcUnit.ox + Math.round(ex.px / scale),
      ay: srcUnit.oy + Math.round(ex.py / scale),
      b: boxB,
      bx: dstUnit.ox + Math.round(entPx[0] / scale),
      by: dstUnit.oy + Math.round(entPx[1] / scale),
    });
  }

  const GAP = 26;
  const LABEL_TOP = 16;
  const PAD_LEFT = 110;
  const PAD_TOP = 32;
  const PAD_RIGHT = 130;
  const PAD_BOTTOM = 36;

  // Place primary cluster at (0, 0).
  const primaryBox = clusterBoxes[0];
  primaryBox.ox = 0;
  primaryBox.oy = 0;
  primaryBox.placed = true;
  const placedBoxes = [primaryBox];

  const collidesPlaced = (x: number, y: number, w: number, h: number): boolean => {
    for (const p of placedBoxes) {
      if (boxesOverlap(
        x - GAP / 2, y - LABEL_TOP - GAP / 2, w + GAP, h + LABEL_TOP + GAP,
        p.ox - GAP / 2, p.oy - LABEL_TOP - GAP / 2, p.effW + GAP, p.h + LABEL_TOP + GAP,
      )) {
        return true;
      }
    }
    return false;
  };

  while (placedBoxes.length < clusterBoxes.length) {
    // Pick unplaced box with the most links to already-placed boxes (tie-break: largest area).
    let nextBox: typeof clusterBoxes[number] | null = null;
    let bestConn = -1;
    let bestArea = -1;
    for (const box of clusterBoxes) {
      if (box.placed) continue;
      let conn = 0;
      for (const l of links) {
        if ((l.a === box && l.b.placed) || (l.b === box && l.a.placed)) conn++;
      }
      const area = box.w * box.h;
      if (conn > bestConn || (conn === bestConn && area > bestArea)) {
        bestConn = conn;
        bestArea = area;
        nextBox = box;
      }
    }
    if (!nextBox) break;

    // Collect all links between nextBox and already-placed boxes.
    const activeAnchors: Array<{px: number; py: number; lx: number; ly: number; parent: typeof clusterBoxes[number]}> = [];
    for (const l of links) {
      if (l.a === nextBox && l.b.placed) {
        activeAnchors.push({px: l.b.ox + l.bx, py: l.b.oy + l.by, lx: l.ax, ly: l.ay, parent: l.b});
      } else if (l.b === nextBox && l.a.placed) {
        activeAnchors.push({px: l.a.ox + l.ax, py: l.a.oy + l.ay, lx: l.bx, ly: l.by, parent: l.a});
      }
    }

    // Compute ideal top-left coordinate minimizing sum of line lengths.
    let idealX = 0;
    let idealY = primaryBox.h + GAP + LABEL_TOP;
    if (activeAnchors.length) {
      idealX = Math.round(activeAnchors.reduce((s, a) => s + (a.px - a.lx), 0) / activeAnchors.length);
      idealY = Math.round(activeAnchors.reduce((s, a) => s + (a.py - a.ly), 0) / activeAnchors.length);
    }

    const scoreCandidate = (cx: number, cy: number): number => {
      let dist = 0;
      for (const a of activeAnchors) {
        dist += Math.hypot((cx + a.lx) - a.px, (cy + a.ly) - a.py);
      }
      if (!activeAnchors.length) {
        dist = Math.hypot(cx, cy - (primaryBox.h + GAP + LABEL_TOP));
      }
      return dist;
    };

    // Generate candidate positions: tightly hugging all 4 sides of connected parent(s)
    // plus a spiral search around (idealX, idealY).
    const candidates: Array<[number, number]> = [];
    const parents = activeAnchors.length
      ? [...new Set(activeAnchors.map(a => a.parent))]
      : [primaryBox];
    for (const p of parents) {
      // North, South, West, East edges of parent aligned to idealX / idealY
      const nY = p.oy - LABEL_TOP - GAP - nextBox.h;
      const sY = p.oy + p.h + GAP + LABEL_TOP;
      const wX = p.ox - GAP - nextBox.effW;
      const eX = p.ox + p.effW + GAP;
      for (const shift of [0, -40, 40, -90, 90, -150, 150, -220, 220]) {
        candidates.push([idealX + shift, nY]);
        candidates.push([idealX + shift, sY]);
        candidates.push([wX, idealY + shift]);
        candidates.push([eX, idealY + shift]);
      }
    }
    // Spiral fallback around idealX, idealY so we always find a clean non-overlapping spot.
    for (let ring = 1; ring <= 24; ring++) {
      const r = ring * 32;
      for (let a = 0; a < 16; a++) {
        const ang = (a * Math.PI * 2) / 16;
        candidates.push([Math.round(idealX + Math.cos(ang) * r), Math.round(idealY + Math.sin(ang) * r)]);
      }
    }

    let bestX = idealX;
    let bestY = idealY;
    let bestScore = Infinity;
    for (const [cx, cy] of candidates) {
      if (collidesPlaced(cx, cy, nextBox.effW, nextBox.h)) continue;
      const sc = scoreCandidate(cx, cy);
      if (sc < bestScore) {
        bestScore = sc;
        bestX = cx;
        bestY = cy;
      }
    }

    nextBox.ox = bestX;
    nextBox.oy = bestY;
    nextBox.placed = true;
    placedBoxes.push(nextBox);
  }

  // Normalize global coordinates to positive canvas margins.
  let minGX = Infinity, minGY = Infinity;
  for (const box of clusterBoxes) {
    minGX = Math.min(minGX, box.ox);
    minGY = Math.min(minGY, box.oy - LABEL_TOP);
  }
  const shiftX = PAD_LEFT - minGX;
  const shiftY = PAD_TOP - minGY;

  let totalW = 0, totalH = 0;
  for (const box of clusterBoxes) {
    box.ox += shiftX;
    box.oy += shiftY;
    for (const u of box.cluster) {
      u.ox += box.ox;
      u.oy += box.oy;
      const labelRight = u.ox + u.name.length * 6 + 12;
      totalW = Math.max(totalW, u.ox + u.outW + PAD_RIGHT, labelRight + 16);
      totalH = Math.max(totalH, u.oy + u.outH + PAD_BOTTOM);
    }
  }

  const canvas = new RgbaImage(Math.max(128, totalW), Math.max(128, totalH));
  canvas.fill(20, 22, 28, 255);

  // Region banner at top-left
  drawBitmapText(canvas, 8, 6, `${region.title} (1:${scale})`, 240, 240, 255, false);

  // 5. Blit all map units + subtle borders and inset titles.
  for (const u of units) {
    canvas.blit(u.img, u.ox, u.oy);
    canvas.strokeRect(u.ox - 1, u.oy - 1, u.outW + 2, u.outH + 2, 70, 76, 92, 255);
    drawBitmapText(canvas, u.ox + 2, u.oy - 10, u.name, 220, 225, 240, true);
  }

  // 6. Draw solid red lines between same-region non-stitched exits, and red text
  //    for exits leading to other regions.
  const drawnPairs = new Set<string>();
  const drawnCrossLabels = new Set<string>();

  for (const ex of exits) {
    const srcUnit = locToUnit.get(ex.unitId);
    if (!srcUnit) continue;
    const sx = srcUnit.ox + Math.round(ex.px / scale);
    const sy = srcUnit.oy + Math.round(ex.py / scale);
    const destUnit = locToUnit.get(ex.destLocId);

    if (destUnit) {
      // Same-region connection!
      const destLoc = rom.locations[ex.destLocId];
      const entPx = entrancePixel(destLoc, ex.destEntrance);
      if (!entPx) continue;
      const dx = destUnit.ox + Math.round(entPx[0] / scale);
      const dy = destUnit.oy + Math.round(entPx[1] / scale);

      // Skip red line if the two exits are already directly edge-stitched together.
      if (Math.hypot(dx - sx, dy - sy) <= Math.max(6, Math.ceil(24 / scale))) continue;

      const k1 = `${sx},${sy}->${dx},${dy}`;
      const k2 = `${dx},${dy}->${sx},${sy}`;
      if (drawnPairs.has(k1) || drawnPairs.has(k2)) continue;
      drawnPairs.add(k1);

      canvas.drawLine(sx, sy, dx, dy, 235, 32, 32, 1);
      canvas.drawDot(sx, sy, 2, 255, 48, 48);
      canvas.drawDot(dx, dy, 2, 255, 48, 48);
    } else {
      // Cross-region exit -> red dot + red text label!
      const destLoc = rom.locations[ex.destLocId];
      const destRegion = locToRegion.get(ex.destLocId);
      const label = `-> ${destLoc?.name ?? destRegion?.title ?? `$${ex.destLocId.toString(16)}`}`;
      const lk = `${Math.floor(sx / 12)}:${Math.floor(sy / 10)}:${label}`;
      if (drawnCrossLabels.has(lk)) continue;
      drawnCrossLabels.add(lk);

      canvas.drawDot(sx, sy, 2, 255, 40, 40);
      // Offset label slightly outside edge exits so it doesn't obscure tiles.
      let lx = sx + 4;
      let ly = sy - 4;
      if (ex.edgeDir === 'W') lx = Math.max(4, sx - label.length * 6 - 4);
      else if (ex.edgeDir === 'N') ly = Math.max(16, sy - 11);
      else if (ex.edgeDir === 'S') ly = Math.min(canvas.height - 10, sy + 5);
      drawBitmapText(canvas, lx, ly, label, 255, 64, 64, true);
    }
  }

  return {
    slug: region.slug,
    title: region.title,
    width: canvas.width,
    height: canvas.height,
    png: encodePng(canvas),
  };
}

/**
 * Renders all area map atlases from a Rom object (or raw .nes bytes).
 */
export function renderAreaMaps(
  romOrBytes: Rom | Uint8Array,
  options: DumpMapsOptions = {},
): RenderedAreaMap[] {
  const scale = options.scale ?? 2;
  if (!Number.isInteger(scale) || scale < 1 || (scale & (scale - 1)) !== 0) {
    throw new Error(`scale must be a positive power of two (got ${scale})`);
  }
  const includeSpawns = options.includeSpawns ?? true;
  const includeShops = options.includeShops ?? false;
  const rom = romOrBytes instanceof Rom ? romOrBytes : new Rom(romOrBytes);

  // Map every used location to its RegionDef.
  const areaToRegion = new Map<Area, RegionDef>();
  for (const reg of ATLAS_REGIONS) {
    for (const a of reg.areas) areaToRegion.set(a, reg);
  }
  const regionLocsMap = new Map<RegionDef, Location[]>();
  const locToRegion = new Map<number, RegionDef>();
  const fallbackRegions = new Map<string, RegionDef>();

  for (const loc of rom.locations) {
    if (!loc?.used || !loc.width || !loc.height) continue;
    if (!includeShops && loc.data.houseType && SKIPPED_SHOP_TYPES.has(loc.data.houseType)) continue;
    let reg = areaToRegion.get(loc.data.area);
    if (!reg) {
      const slug = `99-${loc.data.area.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      reg = fallbackRegions.get(slug);
      if (!reg) {
        reg = {slug, title: loc.data.area.name, areas: [loc.data.area]};
        fallbackRegions.set(slug, reg);
      }
    }
    locToRegion.set(loc.id, reg);
    let list = regionLocsMap.get(reg);
    if (!list) {
      list = [];
      regionLocsMap.set(reg, list);
    }
    list.push(loc);
  }

  const filter = options.regions ? new Set(options.regions) : null;
  const results: RenderedAreaMap[] = [];
  for (const [reg, locs] of regionLocsMap) {
    if (filter && !filter.has(reg.slug)) continue;
    results.push(renderRegionAtlas(rom, reg, locs, locToRegion, scale, includeSpawns));
  }
  results.sort((a, b) => a.slug.localeCompare(b.slug));
  return results;
}

/**
 * Generates a ZIP archive (Uint8Array) containing one PNG atlas per area.
 */
export function dumpAreaMapsZip(
  romOrBytes: Rom | Uint8Array,
  options: DumpMapsOptions = {},
): Uint8Array {
  const maps = renderAreaMaps(romOrBytes, options);
  return buildZip(maps.map(m => ({name: `${m.slug}.png`, data: m.png})));
}

// --- CLI Entry Point ---

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 2 || args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: bun src/js/tools/dump_maps.ts <rom.nes> <out.zip> [--scale=2] [--seed=N] [--overworld] [--dungeons]',
    );
    process.exit(args.length < 2 ? 1 : 0);
  }
  const {readFileSync, writeFileSync} = await import('fs');
  const romPath = args[0];
  const outPath = args[1];
  let scale = 2;
  let seed: number | undefined;
  let overworld = false;
  let dungeons = false;
  for (const arg of args.slice(2)) {
    if (arg.startsWith('--scale=')) scale = Number(arg.slice('--scale='.length));
    else if (arg.startsWith('--seed=')) seed = Number(arg.slice('--seed='.length));
    else if (arg === '--overworld') overworld = true;
    else if (arg === '--dungeons') dungeons = true;
  }

  const bytes = new Uint8Array(readFileSync(romPath));
  let rom: Rom;
  if (seed != null || overworld || dungeons) {
    const patch = await import('../patch');
    const {ConfigGenerator} = await import('../config');
    const {FlagSet} = await import('../flagset');
    const {Random} = await import('../random');
    const {compressMapData, moveScreensIntoExpandedRom} = await import('../pass/compressmapdata');
    const {shuffleMazes} = await import('../pass/shufflemazes');
    const {writeLocationsFromMeta} = await import('../pass/writelocationsfrommeta');
    const s = seed ?? 1;
    rom = new Rom(patch.expandRom(bytes.slice(), false));
    rom.locations.WaterfallValleyNorth.spawns =
      rom.locations.WaterfallValleyNorth.spawns.filter(
        sp => !(sp.isTrigger() && sp.id === 0x8d),
      );
    compressMapData(rom);
    moveScreensIntoExpandedRom(rom);
    const flags = FlagSet.fromConfig(ConfigGenerator.fromJson({
      maps: {overworldMaps: overworld, dungeonMaps: dungeons},
    })).filterRandom(new Random(s));
    shuffleMazes(rom, flags, new Random(s));
    writeLocationsFromMeta(rom);
  } else {
    rom = new Rom(bytes);
  }

  const maps = renderAreaMaps(rom, {scale});
  const zip = buildZip(maps.map(m => ({name: `${m.slug}.png`, data: m.png})));
  writeFileSync(outPath, zip);
  console.log(`Wrote ${outPath} (${maps.length} area PNGs, ${(zip.length / 1024).toFixed(1)} KB)`);
  for (const m of maps) {
    console.log(`  ${m.slug}.png: ${m.width}x${m.height} (${(m.png.length / 1024).toFixed(1)} KB)`);
  }
}

if (import.meta.main) {
  main();
}
