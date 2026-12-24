import {
  bottomEdge,
  Connection,
  ConnectionType,
  door,
  leftEdge,
  rightEdge,
  topEdge,
} from '../../rom/metascreendata';
import {Pos} from '../../rom/metalocation';
import {
  CLEAN_LAKE_STAMP,
  drawProceduralHouse,
  ROOF_OR_CHIMNEY_TILES,
  stampScenicTiles,
  verifyTownConnectivity,
} from './house';
import {DrawnHouse, ProceduralDoorSpec, TownBuildParams, TownBuildResult} from './types';

type ForestTopology =
  | 'elder_grove'
  | 'central_glade'
  | 'diagonal_clearings'
  | 'pond_amphitheater';

/** Vanilla Oak's 5x3 speckled pebble clearing with a centered well ($3c/$c2). */
const OAK_WELL_CLEARING: readonly (readonly number[])[] = [
  [0xbe, 0xbd, 0xbd, 0xbd, 0xbf],
  [0xbd, 0xbd, 0x3c, 0xc2, 0xbd],
  [0xc0, 0xbd, 0xbd, 0xbd, 0xc1],
];

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

/**
 * Procedural Forest Village generator (Oak, loc `0x18`).
 * Builds a lush pine-canopy woodland village (`$8b..$8f`, `$f1..$fa`) framed by an inner
 * wooden fence (`$3d`), with organic clearings, sweeping auto-tiled `$c4..$cf` meadows,
 * fenced herb gardens (`$fe`), speckled well clearings (`$bd..$c2`), woodland ponds,
 * and 2..6 cozy procedural cottages. Supports 0..2 edge exits per side (N/S/E/W, 1 per
 * screen edge) cleanly carved through the forest canopy.
 */
export function buildProceduralForest(opts: TownBuildParams): TownBuildResult | undefined {
  const {W, H, edgeExits, doorSpecs, isWalkable, random} = opts;
  if (W !== 32 || H !== 30) return undefined;
  if (doorSpecs.length < 2 || doorSpecs.length > 6) return undefined;

  const grid = new Uint8Array(W * H).fill(0xb2);
  const blocked = new Uint8Array(W * H);
  const screenExits = new Map<Pos, Connection[]>();
  const placedExits: TownBuildResult['placedExits'] = [];
  const doorCountByScreen = new Map<Pos, number>();

  const set = (x: number, y: number, t: number, block = false) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    grid[y * W + x] = t;
    blocked[y * W + x] = block ? 1 : 0;
  };
  const addScreenExit = (pos: Pos, ex: Connection) => {
    let list = screenExits.get(pos);
    if (!list) {
      list = [];
      screenExits.set(pos, list);
    }
    list.push(ex);
  };

  // 1. Dense pine forest canopy perimeter (exact vanilla Oak grammar)
  // Top canopy (y = 0..1)
  for (let x = 0; x < W; x++) {
    set(x, 0, x === 0 ? 0x8b : (x % 2 === 1 ? 0xf3 : 0x8c), true);
    if (x === 0) set(x, 1, 0xf3, true);
    else if (x === 1) set(x, 1, 0x8d, true);
    else if (x === W - 1) set(x, 1, 0x8e, true);
    else set(x, 1, x % 2 === 0 ? 0xf7 : 0x8f, true);
  }
  // West canopy (x = 0..2, y = 2..27) & East canopy (x = 30..31, y = 2..27)
  for (let y = 2; y <= H - 3; y++) {
    if (y % 2 === 0) {
      set(0, y, 0x8b, true);
      set(1, y, 0xf3, true);
      set(2, y, 0xf4, true);
      set(W - 2, y, 0xf2, true);
      set(W - 1, y, 0xf3, true);
    } else {
      set(0, y, 0xf3, true);
      set(1, y, 0x8d, true);
      set(2, y, 0xf6, true);
      set(W - 2, y, 0xf5, true);
      set(W - 1, y, 0x8e, true);
    }
  }
  // Bottom canopy (y = 27..29)
  for (let x = 3; x <= W - 3; x++) {
    if (x % 2 === 1) set(x, H - 3, 0xf1, true);
  }
  for (let x = 0; x < W; x++) {
    set(x, H - 2, x === 0 ? 0x8b : (x % 2 === 1 ? 0xf3 : 0xfa), true);
    set(x, H - 1, x % 2 === 0 ? 0xf3 : 0x8b, true);
  }

  // Inner wooden fence ring (x = 3, x = 29, y = 2, y = 26)
  for (let x = 3; x <= W - 3; x++) {
    set(x, 2, 0x3d, true);
    set(x, H - 4, 0x3d, true);
  }
  for (let y = 2; y <= H - 4; y++) {
    set(3, y, 0x3d, true);
    set(W - 3, y, 0x3d, true);
  }

  // 2. Carve requested edge exits (N/S/E/W, 0..2 per side, 1 per screen edge)
  const topExits = edgeExits.filter(e => e.origType === 'edge:top');
  const bottomExits = edgeExits.filter(e => e.origType === 'edge:bottom');
  const leftExits = edgeExits.filter(e => e.origType === 'edge:left');
  const rightExits = edgeExits.filter(e => e.origType === 'edge:right');

  const gateNodes: Array<{x: number; y: number}> = [];
  const reservedZones: Rect[] = [];

  const carveTopExit = (ex: {origPos: Pos; origType: ConnectionType}, gx: number) => {
    // gx is EVEN; walkable opening is (gx, gx+1) on y=0..2 with $3d fence rails at gx-1 and gx+2.
    // Top canopy trees are centered on odd columns (c-1 even = $f2/$f5, c odd = $f3/$8f, c+1 even = $f4/$f6):
    // - gx-2 (even) cleanly closes the right edge of tree gx-3 ($f4/$f6).
    // - gx+3 (odd) is cleared to $b2 grass, and gx+4 (even) cleanly opens the left edge of tree gx+5 ($f2/$f5).
    const sx = gx >= 16 ? 1 : 0;
    const tx = gx % 16;
    set(gx - 2, 0, 0xf4, true);
    set(gx - 2, 1, 0xf6, true);
    set(gx + 3, 0, 0xb2, true);
    set(gx + 3, 1, 0xb2, true);
    set(gx + 4, 0, 0xf2, true);
    set(gx + 4, 1, 0xf5, true);
    for (let y = 0; y <= 2; y++) {
      set(gx - 1, y, 0x3d, true);
      set(gx, y, 0xb2, false);
      set(gx + 1, y, 0xb2, false);
      set(gx + 2, y, 0x3d, true);
    }
    gateNodes.push({x: gx, y: 1});
    reservedZones.push({x0: gx - 2, y0: 0, x1: gx + 3, y1: 5});
    addScreenExit(sx, topEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
  };

  const carveBottomExit = (ex: {origPos: Pos; origType: ConnectionType}, gx: number) => {
    // Exact vanilla Oak south corridor pattern (gx is even, opening is gx..gx+1)
    const sx = gx >= 16 ? 1 : 0;
    const tx = gx % 16;
    // Open fence at y=26 and build fenced lane down y=27..29
    set(gx, H - 4, 0xb2, false);
    set(gx + 1, H - 4, 0xb2, false);
    // Clear pine tips on y=27 around the corridor
    for (let x = gx - 3; x <= gx + 4; x++) {
      if (x >= 3 && x <= W - 3) set(x, H - 3, 0xb2, false);
    }
    // Diagonal canopy tapers ($f8 on left, $f9 on right)
    set(gx - 4, H - 2, 0xf8, true);
    set(gx - 3, H - 2, 0xb2, false);
    set(gx - 2, H - 2, 0xb2, false);
    set(gx - 3, H - 1, 0xf8, true);
    set(gx - 2, H - 1, 0xb2, false);

    set(gx + 3, H - 2, 0xb2, false);
    set(gx + 4, H - 2, 0xf9, true);
    set(gx + 3, H - 1, 0xf9, true);

    for (let y = H - 3; y < H; y++) {
      set(gx - 1, y, 0x3d, true);
      set(gx, y, 0xb2, false);
      set(gx + 1, y, 0xb2, false);
      set(gx + 2, y, 0x3d, true);
    }
    gateNodes.push({x: gx, y: H - 2});
    reservedZones.push({x0: gx - 2, y0: H - 7, x1: gx + 3, y1: H - 1});
    addScreenExit((1 << 4) | sx, bottomEdge({left: tx, width: 2}));
    placedExits.push({
      origPos: ex.origPos,
      origType: ex.origType,
      newPos: (1 << 4) | sx,
      newType: 'edge:bottom',
    });
  };

  const carveLeftExit = (ex: {origPos: Pos; origType: ConnectionType}, gy: number) => {
    // gy is EVEN; walkable opening is (gy, gy+1) on x=0..3 with $3d fence rails at gy-1 and gy+2.
    // West canopy has x=1 trees on even body rows / odd trunk rows:
    // - gy-4 (even): $8c stops the x=0 tree from starting below, keeping x=1 ($f3/$f4) intact.
    // - gy-3 (odd):  $f7/$8f/$f6 cleanly terminates x=1 tree trunks above the grass buffer at gy-2.
    // - gy+3 (odd):  $f1 pine peak starts x=1 tree cleanly below the bottom fence rail.
    // - gy+4 (even): $f9/$f3/$f4 opens x=1 tree + x=0 diagonal peak seamlessly into normal canopy at gy+5.
    const sy = Math.floor(gy / 15);
    const ty = gy % 15;
    set(0, gy - 4, 0x8c, true);
    set(1, gy - 4, 0xf3, true);
    set(2, gy - 4, 0xf4, true);
    set(0, gy - 3, 0xf7, true);
    set(1, gy - 3, 0x8f, true);
    set(2, gy - 3, 0xf6, true);
    for (let x = 0; x <= 2; x++) {
      set(x, gy - 2, 0xb2, true);
    }
    for (let x = 0; x <= 3; x++) {
      set(x, gy - 1, 0x3d, true);
      set(x, gy, 0xb2, false);
      set(x, gy + 1, 0xb2, false);
      set(x, gy + 2, 0x3d, true);
    }
    set(0, gy + 3, 0xb2, true);
    set(1, gy + 3, 0xf1, true);
    set(2, gy + 3, 0xb2, true);
    set(0, gy + 4, 0xf9, true);
    set(1, gy + 4, 0xf3, true);
    set(2, gy + 4, 0xf4, true);
    gateNodes.push({x: 1, y: gy});
    reservedZones.push({x0: 0, y0: gy - 2, x1: 6, y1: gy + 3});
    addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
  };

  const carveRightExit = (ex: {origPos: Pos; origType: ConnectionType}, gy: number) => {
    // gy is EVEN; walkable opening is (gy, gy+1) on x=29..31 with $3d fence rails at gy-1 and gy+2.
    // East canopy has x=31 trees on even body rows ($f2/$f3) and odd trunk rows ($f5/$8f — note $f5,
    // NOT $f7, so no stray leaf protrudes between the x=29 fence and x=31 pine tree!).
    const sy = Math.floor(gy / 15);
    const ty = gy % 15;
    set(W - 2, gy - 4, 0xf2, true);
    set(W - 1, gy - 4, 0xf3, true);
    set(W - 2, gy - 3, 0xf5, true);
    set(W - 1, gy - 3, 0x8f, true);
    set(W - 2, gy - 2, 0xb2, true);
    set(W - 1, gy - 2, 0xb2, true);
    for (let x = W - 3; x < W; x++) {
      set(x, gy - 1, 0x3d, true);
      set(x, gy, 0xb2, false);
      set(x, gy + 1, 0xb2, false);
      set(x, gy + 2, 0x3d, true);
    }
    set(W - 2, gy + 3, 0xb2, true);
    set(W - 1, gy + 3, 0xf1, true);
    set(W - 2, gy + 4, 0xf2, true);
    set(W - 1, gy + 4, 0xf3, true);
    gateNodes.push({x: W - 2, y: gy});
    reservedZones.push({x0: W - 7, y0: gy - 2, x1: W - 1, y1: gy + 3});
    addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
    placedExits.push({
      origPos: ex.origPos,
      origType: ex.origType,
      newPos: (sy << 4) | 1,
      newType: 'edge:right',
    });
  };

  if (topExits.length === 1) {
    // Even gx so fence rails align cleanly with the odd-column pine tree lattice
    carveTopExit(topExits[0], random.pick([8, 10, 12, 18, 20, 22]));
  } else if (topExits.length >= 2) {
    // Keep >= 10 tiles apart so tree edge transitions never collide
    carveTopExit(topExits[0], random.pick([6, 8, 10]));
    carveTopExit(topExits[1], random.pick([20, 22, 24]));
  }

  if (bottomExits.length === 1) {
    carveBottomExit(bottomExits[0], random.pick([10, 12, 16, 18, 20]));
  } else if (bottomExits.length >= 2) {
    // Keep >= 10 tiles apart so their $f8/$f9 canopy tapers never collide
    carveBottomExit(bottomExits[0], random.pick([8, 10]));
    carveBottomExit(bottomExits[1], random.pick([20, 22]));
  }

  if (leftExits.length === 1) {
    carveLeftExit(leftExits[0], random.pick([8, 10, 18, 20]));
  } else if (leftExits.length >= 2) {
    carveLeftExit(leftExits[0], random.pick([6, 8, 10]));
    carveLeftExit(leftExits[1], random.pick([18, 20, 22]));
  }

  if (rightExits.length === 1) {
    carveRightExit(rightExits[0], random.pick([8, 10, 18, 20]));
  } else if (rightExits.length >= 2) {
    carveRightExit(rightExits[0], random.pick([6, 8, 10]));
    carveRightExit(rightExits[1], random.pick([18, 20, 22]));
  }

  // 3. Choose organic forest topology & partition doors into cozy cottages
  const topology: ForestTopology = random.pick([
    'elder_grove',
    'central_glade',
    'diagonal_clearings',
    'pond_amphitheater',
  ]);

  const shuffledDoors = random.shuffle([...doorSpecs]);
  const houseGroups: ProceduralDoorSpec[][] = [];
  // With 6 doors (or sometimes 5), optionally combine 2 doors into a wider woodland lodge
  if (shuffledDoors.length === 6 && random.next() < 0.7) {
    houseGroups.push([shuffledDoors.shift()!, shuffledDoors.shift()!]);
  } else if (shuffledDoors.length === 5 && random.next() < 0.35) {
    houseGroups.push([shuffledDoors.shift()!, shuffledDoors.shift()!]);
  }
  while (shuffledDoors.length > 0) {
    houseGroups.push([shuffledDoors.shift()!]);
  }

  interface PlacedHouseInfo {
    x: number;
    y: number;
    w: number;
    h: number;
    shadowStartRow: number;
    isNorthTucked: boolean;
    doors: Array<{dgx: number; dgy: number}>;
  }

  const placedHouses: PlacedHouseInfo[] = [];
  const allDoorNodes: Array<{x: number; y: number}> = [];
  const houseShadowCols: Array<{x: number; y0: number; y1: number; houseBotY: number}> = [];
  const scenicRects: Rect[] = [];

  const fitsHouse = (x: number, y: number, w: number, h: number, padX: number, padY: number): boolean => {
    const isNorthTucked = y === 1;
    if (x < 5 || x + w > W - 4) return false;
    if (!isNorthTucked && y < 4) return false;
    if (y + h > H - 5) return false;
    const myRect: Rect = {x0: x, y0: y, x1: x + w - 1, y1: y + h - 1};
    for (const r of reservedZones) {
      if (rectsOverlap(myRect, r)) return false;
    }
    for (const r of scenicRects) {
      const padded: Rect = {x0: r.x0 - 1, y0: r.y0 - 1, x1: r.x1 + 1, y1: r.y1 + 1};
      if (rectsOverlap(myRect, padded)) return false;
    }
    for (const h2 of placedHouses) {
      // Enforce >=2 tile gap horizontally (with right-side shadow room) & vertical breathing room
      const padded: Rect = {
        x0: h2.x - padX,
        y0: h2.y - padY,
        x1: h2.x + h2.w - 1 + Math.max(2, padX),
        y1: h2.y + h2.h - 1 + padY,
      };
      if (rectsOverlap(myRect, padded)) return false;
    }
    return true;
  };

  const stampHouse = (house: DrawnHouse, px: number, py: number, isNorthTucked: boolean): PlacedHouseInfo => {
    for (let ry = 0; ry < house.h; ry++) {
      for (let rx = 0; rx < house.w; rx++) {
        const t = house.tiles[ry * house.w + rx];
        if (t < 0) continue;
        // North-tucked house uses solid $a3 crest to blend cleanly with the treeline
        const tile = isNorthTucked && ry === 0 && t === 0xe1 ? 0xa3 : t;
        set(px + rx, py + ry, tile, true);
      }
    }

    // Right-side drop shadow ($b3) — north-tucked house keeps y=2 fence intact and starts shadow at y=3
    const sx = px + house.w;
    const shadowStart = isNorthTucked ? 2 : house.shadowStartRow;
    let syMin = H;
    let syMax = -1;
    for (let ry = shadowStart; ry < house.h; ry++) {
      if (house.tiles[ry * house.w + (house.w - 1)] < 0) continue;
      const sy = py + ry;
      if (sx < W - 3 && !blocked[sy * W + sx] && grid[sy * W + sx] === 0xb2) {
        grid[sy * W + sx] = 0xb3;
        if (sy < syMin) syMin = sy;
        if (sy > syMax) syMax = sy;
      }
    }
    if (syMax >= syMin) {
      houseShadowCols.push({x: sx, y0: syMin, y1: syMax, houseBotY: py + house.h - 1});
    }

    // Register doors
    const doorsOut: Array<{dgx: number; dgy: number}> = [];
    for (const d of house.doors) {
      const dgx = px + d.x;
      const dgy = py + d.y;
      blocked[dgy * W + dgx] = 0;
      const dPos = (Math.floor(dgy / 15) << 4) | Math.floor(dgx / 16);
      const dTile = ((dgy % 15) << 4) | (dgx % 16);
      const dCount = doorCountByScreen.get(dPos) ?? 0;
      doorCountByScreen.set(dPos, dCount + 1);
      const newType: ConnectionType = dCount === 0 ? 'door' : dCount === 1 ? 'door2' : 'door3';
      addScreenExit(dPos, door(dTile, newType));
      placedExits.push({
        origPos: d.spec.origPos,
        origType: d.spec.origType,
        newPos: dPos,
        newType,
        newDoorTile: dTile,
      });
      allDoorNodes.push({x: dgx, y: dgy});
      doorsOut.push({dgx, dgy});
    }

    // Optional front flowerbeds ($5b) on north-tucked Elder house (just like vanilla Oak!) or ~35% of cottages
    if (isNorthTucked || random.next() < 0.35) {
      const fby = py + house.h;
      if (fby < H - 5) {
        for (let x = px; x < px + house.w; x++) {
          if (doorsOut.some(d => d.dgx === x)) continue;
          if (!blocked[fby * W + x] && grid[fby * W + x] === 0xb2) {
            set(x, fby, 0x5b, true);
          }
        }
      }
    }

    const info: PlacedHouseInfo = {
      x: px,
      y: py,
      w: house.w,
      h: house.h,
      shadowStartRow: shadowStart,
      isNorthTucked,
      doors: doorsOut,
    };
    placedHouses.push(info);
    return info;
  };

  // Pre-place central pond or well for `pond_amphitheater` so cottages arrange organically around it
  const isSparseTown = doorSpecs.length <= 3;
  let pondsPlaced = 0;
  let wellPlaced = false;
  let gardenPlaced = false;

  const tryPlacePond = (
    preferredZones: Array<{x0: number; x1: number; y0: number; y1: number}>,
    preferCurved = random.next() < 0.45,
  ): boolean => {
    // Try preferred pond shape first, then fall back to smaller rectangular sizes so ponds reliably place
    const specs: Array<{useCurved: boolean; pw: number; ph: number; wantNorthFence: boolean}> = preferCurved
      ? [
          {useCurved: true, pw: 7, ph: 5, wantNorthFence: false},
          {useCurved: false, pw: 4, ph: 4, wantNorthFence: random.next() < 0.7},
          {useCurved: false, pw: 4, ph: 3, wantNorthFence: random.next() < 0.7},
          {useCurved: false, pw: 3, ph: 3, wantNorthFence: false},
        ]
      : [
          {useCurved: false, pw: random.pick([3, 4]), ph: random.pick([3, 4]), wantNorthFence: random.next() < 0.7},
          {useCurved: false, pw: 3, ph: 3, wantNorthFence: false},
        ];

    for (const {useCurved, pw, ph, wantNorthFence} of specs) {
      for (const z of preferredZones) {
        const cands: Array<{x: number; y: number}> = [];
        for (let y = Math.max(4, z.y0); y <= Math.min(H - 6 - ph, z.y1); y++) {
          for (let x = Math.max(5, z.x0); x <= Math.min(W - 5 - pw, z.x1); x++) {
            const rect: Rect = {x0: x - 1, y0: y - (wantNorthFence ? 2 : 1), x1: x + pw, y1: y + ph};
            let ok = true;
            for (const r of reservedZones) if (rectsOverlap(rect, r)) { ok = false; break; }
            if (!ok) continue;
            for (const r of scenicRects) if (rectsOverlap(rect, r)) { ok = false; break; }
            if (!ok) continue;
            for (const h of placedHouses) {
              const hr: Rect = {x0: h.x - 1, y0: h.y - 1, x1: h.x + h.w + 1, y1: h.y + h.h + 1};
              if (rectsOverlap(rect, hr)) { ok = false; break; }
            }
            if (ok) cands.push({x, y});
          }
        }
        if (cands.length > 0) {
          const spot = random.pick(cands);
          if (useCurved) {
            stampScenicTiles(grid, blocked, W, spot.x, spot.y, CLEAN_LAKE_STAMP);
          } else {
            for (let dy = 0; dy < ph; dy++) {
              for (let dx = 0; dx < pw; dx++) {
                let t = 0x88;
                if (dy === 0 && dx === 0) t = 0x80;
                else if (dy === 0 && dx === pw - 1) t = 0x82;
                else if (dy === 0) t = 0x81;
                else if (dy === ph - 1 && dx === 0) t = 0x83;
                else if (dy === ph - 1 && dx === pw - 1) t = 0x85;
                else if (dy === ph - 1) t = 0x84;
                else if (dx === 0) t = 0x86;
                else if (dx === pw - 1) t = 0x87;
                set(spot.x + dx, spot.y + dy, t, true);
              }
            }
            if (wantNorthFence) {
              for (let dx = 0; dx < pw; dx++) {
                set(spot.x + dx, spot.y - 1, 0x3d, true);
              }
            }
          }
          scenicRects.push({
            x0: spot.x,
            y0: spot.y - (wantNorthFence ? 1 : 0),
            x1: spot.x + pw - 1,
            y1: spot.y + ph - 1,
          });
          pondsPlaced++;
          return true;
        }
      }
    }
    return false;
  };

  if (topology === 'pond_amphitheater') {
    tryPlacePond([{x0: 12, x1: 17, y0: 11, y1: 15}]);
  }

  // 4. Place all cottages according to topology
  // Build topology-specific preferred anchor regions (all organic, non-grid!)
  const getAnchorRegions = (): Array<{x0: number; x1: number; y0: number; y1: number; allowNorthTuck?: boolean}> => {
    if (topology === 'elder_grove') {
      return [
        {x0: 10, x1: 18, y0: 1, y1: 1, allowNorthTuck: true},
        {x0: 5, x1: 11, y0: 8, y1: 13},
        {x0: 19, x1: 23, y0: 9, y1: 14},
        {x0: 6, x1: 13, y0: 17, y1: 20},
        {x0: 18, x1: 23, y0: 17, y1: 20},
        {x0: 12, x1: 17, y0: 11, y1: 16},
      ];
    } else if (topology === 'central_glade') {
      return [
        {x0: 11, x1: 16, y0: 10, y1: 14}, // Central clearing!
        {x0: 5, x1: 10, y0: 4, y1: 8},
        {x0: 19, x1: 23, y0: 4, y1: 8},
        {x0: 5, x1: 11, y0: 18, y1: 20},
        {x0: 19, x1: 23, y0: 18, y1: 20},
        {x0: 12, x1: 17, y0: 1, y1: 1, allowNorthTuck: true},
      ];
    } else if (topology === 'diagonal_clearings') {
      const flip = random.next() < 0.5;
      return flip
        ? [
            {x0: 5, x1: 10, y0: 4, y1: 7},
            {x0: 12, x1: 17, y0: 10, y1: 14},
            {x0: 19, x1: 23, y0: 17, y1: 20},
            {x0: 18, x1: 23, y0: 4, y1: 8},
            {x0: 5, x1: 11, y0: 17, y1: 20},
            {x0: 10, x1: 16, y0: 1, y1: 1, allowNorthTuck: true},
          ]
        : [
            {x0: 19, x1: 23, y0: 4, y1: 7},
            {x0: 12, x1: 17, y0: 10, y1: 14},
            {x0: 5, x1: 10, y0: 17, y1: 20},
            {x0: 5, x1: 11, y0: 4, y1: 8},
            {x0: 19, x1: 23, y0: 17, y1: 20},
            {x0: 12, x1: 17, y0: 1, y1: 1, allowNorthTuck: true},
          ];
    } else {
      // pond_amphitheater: horseshoe around central pond
      return [
        {x0: 11, x1: 17, y0: 1, y1: 1, allowNorthTuck: true},
        {x0: 5, x1: 8, y0: 9, y1: 15},
        {x0: 21, x1: 23, y0: 9, y1: 15},
        {x0: 6, x1: 12, y0: 18, y1: 20},
        {x0: 18, x1: 23, y0: 18, y1: 20},
        {x0: 5, x1: 10, y0: 4, y1: 7},
      ];
    }
  };

  const regions = getAnchorRegions();
  // Keep first anchor (focal house for the topology) first, shuffle the rest
  const orderedRegions = [regions[0], ...random.shuffle(regions.slice(1))];

  for (let gi = 0; gi < houseGroups.length; gi++) {
    const group = houseGroups[gi];
    const isDouble = group.length >= 2;
    const hw = isDouble ? random.pick([7, 8]) : (gi === 0 && topology === 'elder_grove' ? random.pick([6, 7]) : random.pick([5, 6]));
    // Oak is predominantly warm red-shingle cottages, with occasional green roof for variety
    const style: 'red' | 'green' = gi > 0 && random.next() < 0.22 ? 'green' : 'red';
    const roofRows = 2;

    let placed = false;
    for (const strictPad of [true, false]) {
      if (placed) break;
      const padX = strictPad ? 3 : 2;
      const padY = strictPad ? 3 : 2;

      const tryList = gi < orderedRegions.length
        ? [orderedRegions[gi], ...orderedRegions.filter((_, idx) => idx !== gi)]
        : orderedRegions;

      for (const reg of tryList) {
        if (reg.allowNorthTuck && (style !== 'red' || isDouble)) continue;
        const isNorthTuck = Boolean(reg.allowNorthTuck);
        const cands: Array<{x: number; y: number}> = [];
        const yMin = isNorthTuck ? 1 : reg.y0;
        const yMax = isNorthTuck ? 1 : reg.y1;
        for (let y = yMin; y <= yMax; y++) {
          for (let x = reg.x0; x <= reg.x1; x++) {
            if (fitsHouse(x, y, hw, 1 + roofRows + 3, padX, padY)) {
              cands.push({x, y});
            }
          }
        }
        if (cands.length > 0) {
          const spot = random.pick(cands);
          const house = drawProceduralHouse({
            style,
            w: hw,
            roofRows,
            doors: group,
            chimney: style === 'red' && !isNorthTuck && random.next() < 0.85,
            stoneFoundation: random.next() < 0.2,
            distressed: random.next() < 0.3,
            random,
          });
          stampHouse(house, spot.x, spot.y, isNorthTuck);
          placed = true;
          break;
        }
      }

      // Fallback: search anywhere in the interior clearing
      if (!placed) {
        const cands: Array<{x: number; y: number}> = [];
        for (let y = 4; y <= H - 11; y++) {
          for (let x = 5; x <= W - 4 - hw; x++) {
            if (fitsHouse(x, y, hw, 1 + roofRows + 3, padX, padY)) {
              cands.push({x, y});
            }
          }
        }
        if (cands.length > 0) {
          const spot = random.pick(cands);
          const house = drawProceduralHouse({
            style,
            w: hw,
            roofRows,
            doors: group,
            chimney: style === 'red' && random.next() < 0.85,
            stoneFoundation: random.next() < 0.2,
            distressed: random.next() < 0.3,
            random,
          });
          stampHouse(house, spot.x, spot.y, false);
          placed = true;
        }
      }
    }
    if (!placed) return undefined;
  }

  // 5. Place Oak's iconic scenic landmarks in the open clearings:
  //    (a) Fenced Herb/Berry Garden ($fe bushes inside $3d fence, tucked in a corner or along a perimeter wall)
  const gardenSizes: Array<{gw: number; gh: number}> = [{gw: 9, gh: 5}, {gw: 7, gh: 4}, {gw: 6, gh: 4}];
  for (const {gw, gh} of gardenSizes) {
    if (gardenPlaced) break;
    const gardenCands: Array<{x0: number; y0: number; openSide: 'south' | 'north' | 'east' | 'west'}> =
      random.shuffle([
        {x0: 3, y0: 2, openSide: 'south' as const},
        {x0: W - 3 - gw + 1, y0: 2, openSide: 'south' as const},
        {x0: 3, y0: H - 4 - gh + 1, openSide: 'north' as const},
        {x0: W - 3 - gw + 1, y0: H - 4 - gh + 1, openSide: 'north' as const},
      ]);
    // Fallback candidates tucked anywhere along north, south, west, or east inner fence if corners are busy
    const edgeFallbacks: Array<{x0: number; y0: number; openSide: 'south' | 'north' | 'east' | 'west'}> = [];
    for (let x0 = 4; x0 <= W - 3 - gw; x0 += 2) {
      edgeFallbacks.push({x0, y0: 2, openSide: 'south'});
      edgeFallbacks.push({x0, y0: H - 4 - gh + 1, openSide: 'north'});
    }
    for (let y0 = 4; y0 <= H - 4 - gh; y0 += 2) {
      edgeFallbacks.push({x0: 3, y0, openSide: 'east'});
      edgeFallbacks.push({x0: W - 3 - gw + 1, y0, openSide: 'west'});
    }
    gardenCands.push(...random.shuffle(edgeFallbacks));

    for (const gc of gardenCands) {
      if (gardenPlaced) break;
      const innerRect: Rect = {x0: gc.x0, y0: gc.y0, x1: gc.x0 + gw - 1, y1: gc.y0 + gh - 1};
      let ok = true;
      for (const r of reservedZones) if (rectsOverlap(innerRect, r)) { ok = false; break; }
      if (!ok) continue;
      for (const r of scenicRects) if (rectsOverlap(innerRect, r)) { ok = false; break; }
      if (!ok) continue;
      for (const h of placedHouses) {
        const hr: Rect = {x0: h.x - 1, y0: h.y - 1, x1: h.x + h.w + 1, y1: h.y + h.h + 1};
        if (rectsOverlap(innerRect, hr)) { ok = false; break; }
      }
      if (!ok) continue;

      const openDx0 = Math.floor((gw - 2) / 2);
      const openDy0 = Math.floor((gh - 2) / 2);
      for (let dy = 0; dy < gh; dy++) {
        for (let dx = 0; dx < gw; dx++) {
          const gx = gc.x0 + dx;
          const gy = gc.y0 + dy;
          const isEdge = dy === 0 || dy === gh - 1 || dx === 0 || dx === gw - 1;
          if (isEdge) {
            const isOpening =
              (gc.openSide === 'south' && dy === gh - 1 && (dx === openDx0 || dx === openDx0 + 1)) ||
              (gc.openSide === 'north' && dy === 0 && (dx === openDx0 || dx === openDx0 + 1)) ||
              (gc.openSide === 'east' && dx === gw - 1 && (dy === openDy0 || dy === openDy0 + 1)) ||
              (gc.openSide === 'west' && dx === 0 && (dy === openDy0 || dy === openDy0 + 1));
            set(gx, gy, isOpening ? 0xb2 : 0x3d, !isOpening);
          } else {
            const isPathCol =
              (gc.openSide === 'south' || gc.openSide === 'north') &&
              (dx === openDx0 - 1 || dx === openDx0 + 2);
            const isEntryCell =
              (gc.openSide === 'south' && dy === gh - 2 && (dx === openDx0 || dx === openDx0 + 1)) ||
              (gc.openSide === 'north' && dy === 1 && (dx === openDx0 || dx === openDx0 + 1)) ||
              (gc.openSide === 'east' && dx === gw - 2 && (dy === openDy0 || dy === openDy0 + 1)) ||
              (gc.openSide === 'west' && dx === 1 && (dy === openDy0 || dy === openDy0 + 1));
            if (isEntryCell || (isPathCol && random.next() < 0.7)) {
              set(gx, gy, random.next() < 0.25 ? 0xde : 0xb2, false);
            } else {
              set(gx, gy, 0xfe, false);
            }
          }
        }
      }
      scenicRects.push(innerRect);
      gardenPlaced = true;
    }
  }

  //    (b) Woodland Pond(s) ($80..$88 / curved lake)
  if (pondsPlaced === 0) {
    tryPlacePond(
      [
        {x0: 12, x1: 18, y0: 16, y1: 21},
        {x0: 5, x1: 24, y0: 4, y1: 21},
      ],
      isSparseTown || random.next() < 0.45,
    );
  }
  // For sparse 2-3 house towns, add a second woodland pond so the village feels lush and full!
  if (isSparseTown && pondsPlaced < 2) {
    tryPlacePond(
      [
        {x0: 5, x1: 14, y0: 4, y1: 15},
        {x0: 16, x1: 24, y0: 4, y1: 15},
        {x0: 5, x1: 24, y0: 4, y1: 21},
      ],
      false,
    );
  }

  //    (c) Speckled Pebble Well Clearing ($be..$c2 + $3c well)
  {
    const ww = 5;
    const wh = 3;
    const cands: Array<{x: number; y: number}> = [];
    for (let y = 4; y <= H - 6 - wh; y++) {
      for (let x = 5; x <= W - 5 - ww; x++) {
        const rect: Rect = {x0: x - 1, y0: y - 1, x1: x + ww, y1: y + wh};
        let ok = true;
        for (const r of reservedZones) if (rectsOverlap(rect, r)) { ok = false; break; }
        if (!ok) continue;
        for (const r of scenicRects) if (rectsOverlap(rect, r)) { ok = false; break; }
        if (!ok) continue;
        for (const h of placedHouses) {
          const hr: Rect = {x0: h.x - 1, y0: h.y - 1, x1: h.x + h.w + 1, y1: h.y + h.h + 1};
          if (rectsOverlap(rect, hr)) { ok = false; break; }
        }
        if (ok) cands.push({x, y});
      }
    }
    if (cands.length > 0) {
      const spot = random.pick(cands);
      stampScenicTiles(grid, blocked, W, spot.x, spot.y, OAK_WELL_CLEARING);
      scenicRects.push({x0: spot.x, y0: spot.y, x1: spot.x + ww - 1, y1: spot.y + wh - 1});
      wellPlaced = true;
    }
  }
  void wellPlaced;

  // 6. Sweeping organic auto-tiled meadows ($c4..$cf) with 2x2 morphological opening!
  const eligible = new Uint8Array(W * H);
  const doorFront = new Uint8Array(W * H);
  for (const d of allDoorNodes) {
    if (d.y + 1 < H) doorFront[(d.y + 1) * W + d.x] = 1;
  }
  const inScenic = new Uint8Array(W * H);
  for (const r of scenicRects) {
    for (let y = r.y0; y <= r.y1; y++) {
      for (let x = r.x0; x <= r.x1; x++) {
        if (x >= 0 && x < W && y >= 0 && y < H) inScenic[y * W + x] = 1;
      }
    }
  }
  for (let y = 3; y <= H - 5; y++) {
    for (let x = 4; x <= W - 4; x++) {
      const idx = y * W + x;
      if (blocked[idx] || inScenic[idx] || doorFront[idx]) continue;
      const t = grid[idx];
      if (t !== 0xb2 && t !== 0xb3) continue;
      // Never put meadow directly on the row above a walk-behind roof/chimney
      const below1 = y + 1 < H ? grid[(y + 1) * W + x] : 0;
      if (ROOF_OR_CHIMNEY_TILES.has(below1)) continue;
      eligible[idx] = 1;
    }
  }

  // Paint 3-4 sweeping meandering organic meadow ribbons (5-6 for sparse 2-3 house towns)
  const rawMeadow = new Uint8Array(W * H);
  const numRibbons = isSparseTown ? 5 + random.nextInt(2) : 3 + random.nextInt(2);
  for (let ri = 0; ri < numRibbons; ri++) {
    let cx = 5 + random.nextInt(W - 11);
    let cy = 4 + random.nextInt(H - 11);
    const steps = (isSparseTown ? 8 : 6) + random.nextInt(5);
    for (let s = 0; s < steps; s++) {
      const bw = 3 + random.nextInt(2);
      const bh = 2 + random.nextInt(3);
      for (let dy = 0; dy < bh; dy++) {
        for (let dx = 0; dx < bw; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx >= 4 && nx <= W - 4 && ny >= 3 && ny <= H - 5 && eligible[ny * W + nx]) {
            rawMeadow[ny * W + nx] = 1;
          }
        }
      }
      cx = Math.max(4, Math.min(W - 7, cx + random.pick([-3, -2, -1, 1, 2, 3])));
      cy = Math.max(3, Math.min(H - 8, cy + random.pick([-3, -2, -1, 1, 2, 3])));
    }
  }

  // 2x2 morphological opening: keep cell iff it belongs to at least one 2x2 block of 1s.
  // This mathematically guarantees zero 1-tile spikes, so every tile maps cleanly to $c4..$cc!
  const meadow = new Uint8Array(W * H);
  for (let y = 3; y <= H - 6; y++) {
    for (let x = 4; x <= W - 5; x++) {
      if (
        rawMeadow[y * W + x] &&
        rawMeadow[y * W + (x + 1)] &&
        rawMeadow[(y + 1) * W + x] &&
        rawMeadow[(y + 1) * W + (x + 1)]
      ) {
        meadow[y * W + x] = 1;
        meadow[y * W + (x + 1)] = 1;
        meadow[(y + 1) * W + x] = 1;
        meadow[(y + 1) * W + (x + 1)] = 1;
      }
    }
  }

  // Prune tiny isolated meadow specks (< 8 tiles) so meadows stay sweeping and handcrafted
  const compVis = new Uint8Array(W * H);
  for (let y = 3; y <= H - 5; y++) {
    for (let x = 4; x <= W - 4; x++) {
      const start = y * W + x;
      if (!meadow[start] || compVis[start]) continue;
      const comp: number[] = [start];
      compVis[start] = 1;
      for (let qi = 0; qi < comp.length; qi++) {
        const cur = comp[qi];
        const cx = cur % W;
        const cy = Math.floor(cur / W);
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const ni = (cy + dy) * W + (cx + dx);
          if (meadow[ni] && !compVis[ni]) {
            compVis[ni] = 1;
            comp.push(ni);
          }
        }
      }
      if (comp.length < 8) {
        for (const idx of comp) meadow[idx] = 0;
      }
    }
  }

  // Auto-tile $c4..$cc from 4-neighbor mask
  for (let y = 3; y <= H - 5; y++) {
    for (let x = 4; x <= W - 4; x++) {
      const idx = y * W + x;
      if (!meadow[idx]) continue;
      const n = meadow[(y - 1) * W + x] === 1;
      const s = meadow[(y + 1) * W + x] === 1;
      const w = meadow[y * W + (x - 1)] === 1;
      const e = meadow[y * W + (x + 1)] === 1;
      let t = 0xcc;
      if (!n && !w) t = 0xc4;
      else if (!n && !e) t = 0xc6;
      else if (!n) t = 0xc5;
      else if (!s && !w) t = 0xc7;
      else if (!s && !e) t = 0xc9;
      else if (!s) t = 0xc8;
      else if (!w) t = 0xca;
      else if (!e) t = 0xcb;
      grid[idx] = t;
    }
  }

  // Upgrade house right-side shadow columns where meadow touches them ($cd top, $ce wall)
  for (const sc of houseShadowCols) {
    for (let sy = sc.y0; sy <= sc.y1; sy++) {
      const idx = sy * W + sc.x;
      if (meadow[idx]) {
        const aboveMeadow = sy > sc.y0 && meadow[(sy - 1) * W + sc.x] === 1;
        grid[idx] = aboveMeadow ? 0xce : 0xcd;
      }
    }
    // Optional shadowed flowers ($5e) on non-meadow $b3 shadow columns (runs of 2-3)
    if (random.next() < 0.4) {
      const avail: number[] = [];
      for (let sy = sc.y0; sy <= sc.y1; sy++) {
        if (!blocked[sy * W + sc.x] && grid[sy * W + sc.x] === 0xb3) avail.push(sy);
      }
      if (avail.length >= 2) {
        const count = Math.min(avail.length, 2 + random.nextInt(2));
        for (let i = 0; i < count; i++) {
          set(sc.x, avail[avail.length - 1 - i], 0x5e, true);
        }
      }
    }
  }

  // 7. Subtle woodland grass/flower accents ($de / $c3), never 1-2 rows above walk-behind roofs
  for (let y = 3; y <= H - 5; y++) {
    for (let x = 4; x <= W - 4; x++) {
      const idx = y * W + x;
      if (blocked[idx] || grid[idx] !== 0xb2) continue;
      const below1 = y + 1 < H ? grid[(y + 1) * W + x] : 0;
      const below2 = y + 2 < H ? grid[(y + 2) * W + x] : 0;
      if (ROOF_OR_CHIMNEY_TILES.has(below1) || ROOF_OR_CHIMNEY_TILES.has(below2)) continue;
      if (random.next() < 0.07) {
        grid[idx] = random.next() < 0.65 ? 0xde : 0xc3;
      }
    }
  }

  // 8. Verify full 4-neighbor walkable connectivity among all gates & doors
  if (!verifyTownConnectivity(grid, blocked, W, H, [...gateNodes, ...allDoorNodes], isWalkable)) {
    return undefined;
  }

  // 9. Collect clean walkable NPC plaza tiles
  const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
  for (let y = 4; y <= H - 6; y++) {
    for (let x = 4; x <= W - 4; x++) {
      const idx = y * W + x;
      if (blocked[idx] || !isWalkable(grid[idx])) continue;
      if (grid[idx] === 0xfe) continue; // don't spawn town NPCs inside herb bushes
      if (
        isWalkable(grid[idx - 1]) &&
        isWalkable(grid[idx + 1]) &&
        isWalkable(grid[idx - W]) &&
        isWalkable(grid[idx + W])
      ) {
        const pos = (Math.floor(y / 15) << 4) | Math.floor(x / 16);
        const tile = ((y % 15) << 4) | (x % 16);
        walkablePlazas.push({pos, tile});
      }
    }
  }
  if (walkablePlazas.length < 4) return undefined;

  return {grid, screenExits, placedExits, walkablePlazas};
}
