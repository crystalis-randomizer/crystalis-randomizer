import {Random} from '../../random';
import {DrawnHouse, ProceduralDoorSpec} from './types';

/**
 * Procedurally draws a pixel-accurate Crystalis town house from scratch using the
 * `$84` town tileset grammar:
 *   - Supports red shingle (`$a3/$a4`), green shingle (`$e0/$35`), and 4-wide gabled (`$e3..$e7/$22..$29`) styles.
 *   - Places clean unshadowed (`$05/$08/$0a`) or shadowed (`$16/$0f/$10`) left edges based on neighbor depth.
 *   - Places shop/inn signs (`$36..$3b`) directly above doors (`$3e`/`$b1`), spaced arched windows (`$0d`),
 *     aligned chimneys (`$03`/`$e2` + `$58/$04`), and consistent stone foundation (`$1d/$1e/$1f`) or distressed edges.
 *   - Optional `ruined` mode (Zombie Town) replaces intact roof/window/door accents with `$9a/$9b/$9c/$dd`.
 */
export function drawProceduralHouse(opts: {
  style: 'red' | 'green' | 'gabled';
  w: number;
  roofRows?: number;
  doors: ProceduralDoorSpec[];
  leftShadowed?: boolean;
  stoneFoundation?: boolean;
  distressed?: boolean;
  chimney?: boolean;
  ruined?: boolean;
  random: Random;
}): DrawnHouse {
  const {
    style,
    doors,
    leftShadowed = false,
    stoneFoundation = false,
    distressed = false,
    ruined = false,
    random,
  } = opts;

  if (style === 'gabled') {
    // 4-wide x 8-tall gabled side-roof house (like vanilla Leaf SW / Portoa SE inn).
    // Row 5 NEVER uses $1a shadow on the left eave because the angled roof already casts shadow!
    const spec = doors[0];
    const sign = spec?.signTile ?? 0x06;
    const w = 4;
    const h = 8;
    const rows: number[][] = [
      [  -1, 0xe3, 0xe5,   -1],
      [0xe4, 0xe7, 0xe6, 0xe5],
      [0x28, 0x29, 0x27, 0x27],
      [0x26, 0x22, 0x23, 0x27],
      [0x22, 0x24, 0x25, 0x23],
      [0x05, sign, 0x06, distressed ? 0x17 : 0x07],
      [leftShadowed ? 0x0f : 0x08, spec ? 0x3e : (ruined ? 0x9b : 0x0d), ruined ? 0x9c : 0x0d, 0x09],
      [leftShadowed ? 0x10 : 0x0a, spec ? 0xb1 : (ruined ? 0xdd : 0x0b), 0x12, distressed ? 0x18 : 0x0c],
    ];
    const tiles = new Int16Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) tiles[y * w + x] = rows[y][x];
    }
    return {
      w, h, tiles,
      doors: spec ? [{x: 1, y: h - 1, spec}] : [],
      shadowStartRow: 2,
      hasWalkBehindRoof: true,
    };
  }

  // Standard red or green shingle house: w in [5..8], 1 crest row + roofRows slope rows + 3 wall rows
  const w = Math.max(5, Math.min(8, opts.w));
  const roofRows = opts.roofRows ?? (w >= 7 ? 3 : 2);
  const h = 1 + roofRows + 3;
  const tiles = new Int16Array(w * h).fill(-1);
  const set = (x: number, y: number, t: number) => { tiles[y * w + x] = t; };

  // 1. Roof crest (row 0) & slope (rows 1..roofRows)
  const useChimney = (opts.chimney ?? (style === 'red' && (!ruined || random.next() < 0.65))) &&
    style === 'red' && w >= 5;
  const chimX = useChimney ? w - 2 : -1;
  const crestTile = style === 'green' ? 0xe0 : (random.next() < 0.5 ? 0xe1 : 0xa3);
  const slopeTile = style === 'green' ? 0x35 : 0xa4;

  for (let x = 0; x < w; x++) {
    set(x, 0, crestTile);
    for (let ry = 1; ry <= roofRows; ry++) {
      set(x, ry, ruined && random.next() < 0.25 ? 0x9a : slopeTile);
    }
  }
  if (useChimney && chimX >= 1 && chimX + 1 < w) {
    set(chimX, 0, crestTile === 0xe1 ? 0xe2 : 0x03);
    set(chimX, 1, 0x58);
    set(chimX + 1, 1, 0x04);
  }

  // 2. Choose door x-position(s) cleanly inside [1 .. w-2]
  const placedDoors: Array<{x: number; y: number; spec: ProceduralDoorSpec}> = [];
  const doorAt = new Map<number, ProceduralDoorSpec>();
  let boardedDoorX = -1;
  if (doors.length === 0 && ruined) {
    boardedDoorX = random.pick(w === 5 ? [1, 3] : [1, 2, w - 2]);
  } else if (doors.length === 1) {
    const cands = w === 5
      ? [1, 3]
      : [1, 2, w - 3, w - 2].filter(x => x >= 1 && x <= w - 2);
    const dx = random.pick(cands);
    doorAt.set(dx, doors[0]);
    placedDoors.push({x: dx, y: h - 1, spec: doors[0]});
  } else if (doors.length >= 2) {
    // Support symmetric doors [1, w-2] OR paired doors on one side of the window [1, 3] / [w-4, w-2]
    // (like vanilla Shyron's double-door shop house)!
    const layouts: Array<[number, number]> = w >= 7
      ? [[1, w - 2], [w - 4, w - 2], [1, 3]]
      : [[1, Math.min(w - 2, 3)]];
    const [dx1, dx2] = random.pick(layouts);
    doorAt.set(dx1, doors[0]);
    doorAt.set(dx2, doors[1]);
    placedDoors.push({x: dx1, y: h - 1, spec: doors[0]});
    placedDoors.push({x: dx2, y: h - 1, spec: doors[1]});
  }

  // 3. Facade rows (eaveY, midY, botY)
  const eaveY = h - 3;
  const midY = h - 2;
  const botY = h - 1;
  const winTile = ruined ? 0x9c : 0x0d;

  const hasDoorOrBoarded = (x: number) => doorAt.has(x) || x === boardedDoorX;

  // Plan spaced window ($0d/$9c) vs blank plaster ($21) placements across contiguous interior wall runs
  const windowPlan = new Map<number, number>();
  const interiorCols: number[] = [];
  for (let x = 1; x < w - 1; x++) {
    if (!hasDoorOrBoarded(x) && !hasDoorOrBoarded(x - 1) && !hasDoorOrBoarded(x + 1)) {
      interiorCols.push(x);
    }
  }
  let runStart = 0;
  while (runStart < interiorCols.length) {
    let runEnd = runStart;
    while (runEnd + 1 < interiorCols.length && interiorCols[runEnd + 1] === interiorCols[runEnd] + 1) {
      runEnd++;
    }
    const len = runEnd - runStart + 1;
    if (len === 1) {
      windowPlan.set(interiorCols[runStart], winTile);
    } else if (len === 2) {
      const pattern = random.pick([[winTile, 0x21], [0x21, winTile], [winTile, winTile]]);
      windowPlan.set(interiorCols[runStart], pattern[0]);
      windowPlan.set(interiorCols[runStart + 1], pattern[1]);
    } else if (len === 3) {
      const pattern = random.next() < 0.7 ? [winTile, 0x21, winTile] : [0x21, winTile, 0x21];
      for (let i = 0; i < 3; i++) windowPlan.set(interiorCols[runStart + i], pattern[i]);
    } else {
      const startWithWindow = random.next() < 0.7;
      for (let i = 0; i < len; i++) {
        const isWin = startWithWindow ? (i % 2 === 0) : (i % 2 === 1);
        windowPlan.set(interiorCols[runStart + i], isWin ? winTile : 0x21);
      }
    }
    runStart = runEnd + 1;
  }

  for (let x = 0; x < w; x++) {
    const isLeft = x === 0;
    const isRight = x === w - 1;
    const dHere = doorAt.get(x);
    const bHere = x === boardedDoorX;
    const dLeft = hasDoorOrBoarded(x - 1);
    const dRight = hasDoorOrBoarded(x + 1);

    // Top facade row
    if (isLeft) {
      set(x, eaveY, leftShadowed ? 0x16 : 0x05);
    } else if (isRight) {
      set(x, eaveY, distressed || ruined ? 0x15 : 0x07);
    } else if (dHere?.signTile) {
      set(x, eaveY, dHere.signTile);
    } else {
      set(x, eaveY, 0x06);
    }

    // Middle facade row (ruined towns use broken door top $9b even on enterable doors!)
    if (isLeft) {
      set(x, midY, leftShadowed ? 0x0f : 0x08);
    } else if (isRight) {
      set(x, midY, dLeft ? 0x55 : 0x09);
    } else if (dHere) {
      set(x, midY, ruined ? 0x9b : 0x3e);
    } else if (bHere) {
      set(x, midY, 0x9b);
    } else if (dLeft && dRight) {
      set(x, midY, 0x21);
    } else if (dLeft) {
      set(x, midY, 0x14);
    } else if (dRight) {
      set(x, midY, 0x13);
    } else {
      set(x, midY, windowPlan.get(x) ?? winTile);
    }

    // Bottom facade row (consistent stone-brick $1d/$1e/$1f/$20 OR plaster $0a/$0b/$0c/$11/$12/$56)
    if (stoneFoundation) {
      if (isLeft) {
        set(x, botY, leftShadowed ? 0x20 : 0x1d);
      } else if (isRight) {
        set(x, botY, 0x1f);
      } else if (dHere) {
        set(x, botY, ruined ? 0xdd : 0xb1);
      } else if (bHere) {
        set(x, botY, 0xdd);
      } else {
        set(x, botY, 0x1e);
      }
    } else {
      if (isLeft) {
        set(x, botY, leftShadowed ? 0x10 : (distressed || ruined ? 0x19 : 0x0a));
      } else if (isRight) {
        set(x, botY, dLeft ? 0x56 : (distressed || ruined ? 0x18 : 0x0c));
      } else if (dHere) {
        set(x, botY, ruined ? 0xdd : 0xb1);
      } else if (bHere) {
        set(x, botY, 0xdd);
      } else if (dLeft && dRight) {
        set(x, botY, 0x0b);
      } else if (dLeft) {
        set(x, botY, 0x12);
      } else if (dRight) {
        set(x, botY, 0x11);
      } else {
        set(x, botY, 0x0b);
      }
    }
  }

  return {
    w, h, tiles,
    doors: placedDoors,
    shadowStartRow: 1,
    hasWalkBehindRoof: true,
  };
}

/**
 * Draws the exact 3x6 wooden shed (ALWAYS attached flush to the right side of a house!),
 * including the complete $e8/$e9 chimney, sloped roof, and $b0 shed door.
 */
export function drawProceduralShed(spec: ProceduralDoorSpec): DrawnHouse {
  const w = 3;
  const h = 6;
  const rows: number[][] = [
    [  -1, 0xe8,   -1],
    [0xeb, 0xe9,   -1],
    [0xed, 0xea, 0xec],
    [0x2b, 0x2c, 0x2a],
    [0x30, 0x31, 0x2d],
    [0x2f, 0xb0, 0x2e],
  ];
  const tiles = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) tiles[y * w + x] = rows[y][x];
  }
  return {
    w, h, tiles,
    doors: [{x: 1, y: 5, spec}],
    shadowStartRow: 3, // shadow starts 1 row below the eaves, never row 2!
    hasWalkBehindRoof: false,
    isShed: true,
  };
}

/** Verified seamless 7x5 curved pond stamp (every tile matches its 4-neighbor shore mask). */
export const CLEAN_LAKE_STAMP: readonly (readonly number[])[] = [
  [  -1, 0x80, 0x81, 0x81, 0x82,   -1,   -1],
  [0x80, 0x88, 0x88, 0x88, 0x88, 0x82,   -1],
  [0x86, 0x88, 0x88, 0x88, 0x88, 0x87,   -1],
  [0x83, 0x84, 0x88, 0x88, 0x88, 0x87,   -1],
  [  -1,   -1, 0x83, 0x84, 0x84, 0x85,   -1],
];

export const CLEAN_RINGED_WELL: readonly (readonly number[])[] = [
  [  -1, 0xb4, 0xb4, 0xb4,   -1],
  [0xb4, 0xb4, 0xb2, 0xb4, 0xb4],
  [0xb4, 0xb2, 0x3c, 0xb6, 0xb4],
  [0xb4, 0xb4, 0xb2, 0xb4, 0xb4],
  [  -1, 0xb4, 0xb4, 0xb4,   -1],
];

export const CLEAN_GARDEN_SMALL: readonly (readonly number[])[] = [
  [0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d],
  [0x3d, 0xfe, 0xde, 0xfe, 0xfe, 0x3d],
  [0x3d, 0xfe, 0xb2, 0xde, 0xfe, 0x3d],
  [0x3d, 0x3d, 0xb2, 0xb2, 0x3d, 0x3d],
];

/** Builds a smooth convex rectangular meadow stamp ($c4..$cc) with rounded corners. */
export function makeMeadowStamp(w: number, h: number): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < h; y++) {
    const row: number[] = [];
    for (let x = 0; x < w; x++) {
      if (y === 0 && x === 0) row.push(0xc4);
      else if (y === 0 && x === w - 1) row.push(0xc6);
      else if (y === 0) row.push(0xc5);
      else if (y === h - 1 && x === 0) row.push(0xc7);
      else if (y === h - 1 && x === w - 1) row.push(0xc9);
      else if (y === h - 1) row.push(0xc8);
      else if (x === 0) row.push(0xca);
      else if (x === w - 1) row.push(0xcb);
      else row.push(0xcc);
    }
    rows.push(row);
  }
  return rows;
}

export const MEADOW_STAMPS: readonly (readonly (readonly number[])[])[] = [
  makeMeadowStamp(3, 3),
  makeMeadowStamp(4, 3),
  makeMeadowStamp(5, 3),
  makeMeadowStamp(4, 4),
  makeMeadowStamp(5, 4),
];

/** Roof crest & chimney tiles that should keep 1-2 rows of plain $b2 grass directly above them. */
export const ROOF_OR_CHIMNEY_TILES = new Set([
  0xa3, 0xe0, 0xe1, 0xe2, 0x03, 0xe3, 0xe4, 0xe5, 0xe8, 0xe9, 0xeb, 0x5a,
]);

export function stampScenicTiles(
  grid: Uint8Array,
  blocked: Uint8Array,
  W: number,
  px: number,
  py: number,
  rows: readonly (readonly number[])[],
): void {
  const SOLID = new Set([0x3c, 0x3d, 0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88]);
  for (let dy = 0; dy < rows.length; dy++) {
    for (let dx = 0; dx < rows[dy].length; dx++) {
      const t = rows[dy][dx];
      if (t < 0) continue;
      const idx = (py + dy) * W + (px + dx);
      grid[idx] = t;
      blocked[idx] = SOLID.has(t) ? 1 : 0;
    }
  }
}

/** Verifies 4-neighbor walkable connectivity among all key nodes (gates & doors). */
export function verifyTownConnectivity(
  grid: Uint8Array,
  blocked: Uint8Array,
  W: number,
  H: number,
  keyNodes: ReadonlyArray<{x: number; y: number}>,
  isWalkable: (t: number) => boolean,
): boolean {
  if (keyNodes.length < 2) return true;
  const start = keyNodes[0];
  const vis = new Uint8Array(W * H);
  const q: number[] = [start.y * W + start.x];
  vis[start.y * W + start.x] = 1;
  for (let qi = 0; qi < q.length; qi++) {
    const cur = q[qi];
    const cx = cur % W;
    const cy = Math.floor(cur / W);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const ni = ny * W + nx;
      if (vis[ni] || blocked[ni] || !isWalkable(grid[ni])) continue;
      vis[ni] = 1;
      q.push(ni);
    }
  }
  for (const node of keyNodes) {
    if (!vis[node.y * W + node.x]) return false;
  }
  return true;
}
