import {
  bottomEdge,
  cave,
  Connection,
  ConnectionType,
  door,
  leftEdge,
  rightEdge,
  topEdge,
} from '../../rom/metascreendata';
import {Pos} from '../../rom/metalocation';
import {drawProceduralHouse, verifyTownConnectivity} from './house';
import {DrawnHouse, ProceduralDoorSpec, TownBuildParams, TownBuildResult} from './types';

/**
 * Exact 14x16 vanilla Portoa Palace masonry facade, courtyard, and causeway (`x=1..14, y=0..15`).
 * `-1` = transparent (water). Entrance `$02 $02` is at local `(6..7, 4)`, causeway exits at `(6..7, 15)`.
 */
const PALACE_STAMP: readonly (readonly number[])[] = [
  [0x40, 0x42, 0x41, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x42, 0x41],
  [0x40, 0x42, 0x41, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x42, 0x41],
  [0x40, 0x42, 0x41, 0x40, 0x40, 0x44, 0x45, 0x46, 0x47, 0x40, 0x40, 0x40, 0x42, 0x41],
  [0x40, 0x42, 0x41, 0x40, 0x40, 0x48, 0x01, 0x01, 0x49, 0x40, 0x40, 0x40, 0x42, 0x41],
  [0x40, 0x42, 0x41, 0x21, 0x41, 0x4b, 0x02, 0x02, 0x4c, 0x40, 0x21, 0x41, 0x42, 0x41],
  [0x78, 0x42, 0x4f, 0x21, 0xb3, 0xb2, 0xb2, 0xb2, 0xb2, 0xb2, 0x21, 0x4f, 0x42, 0x4f],
  [0x81, 0x43, 0x7c, 0x21, 0xb3, 0xb2, 0xb2, 0xb2, 0xb2, 0xb2, 0x21, 0x7c, 0x43, 0x7c],
  [  -1, 0x81,   -1, 0x21, 0xb3, 0xb2, 0xb2, 0xb2, 0xb2, 0xb2, 0x21, 0x89, 0x81,   -1],
  [  -1,   -1,   -1, 0x21, 0xb3, 0xb2, 0xb2, 0xb2, 0xb2, 0xb2, 0x21, 0x89,   -1,   -1],
  [  -1,   -1,   -1, 0x21, 0xb3, 0xb2, 0xb2, 0xb2, 0xb2, 0xb2, 0x21, 0x89,   -1,   -1],
  [  -1,   -1,   -1, 0x53, 0x53, 0x21, 0xb6, 0xb2, 0x21, 0x95, 0x53, 0x89,   -1,   -1],
  [  -1,   -1,   -1, 0x54, 0x54, 0x21, 0xb5, 0xb4, 0x21, 0x96, 0x54, 0x89,   -1,   -1],
  [  -1,   -1,   -1, 0x81, 0x81, 0x21, 0xb5, 0xb4, 0x21, 0x7c, 0x81,   -1,   -1,   -1],
  [  -1,   -1,   -1,   -1,   -1, 0x21, 0xb5, 0xb4, 0x21, 0x89,   -1,   -1,   -1,   -1],
  [  -1,   -1,   -1,   -1,   -1, 0x53, 0xb5, 0xb4, 0x53, 0x89,   -1,   -1,   -1,   -1],
  [  -1,   -1,   -1,   -1,   -1, 0x54, 0xb5, 0xb4, 0x54, 0x89,   -1,   -1,   -1,   -1],
];

const PALACE_WALKABLE = new Set([0x02, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6]);

interface IslandRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

type SouthConnector = 'causeway_inlet' | 'canal_bridge';

/**
 * Procedural Canal Town builder for Portoa (32x30, 2x2 screens).
 *
 * Features:
 *  - Grand Palace northern facade & causeway (placed on NW or NE depending on seed & exits).
 *  - Auto-tiled canal islands (`$d5..$da` shores, `$7a/$7b/$7c/$81` retaining walls, `$89` water shadows).
 *  - Exact vertical timber bridges (`$91` top cap, `$90/$db/$d4` span, `$78` bottom cap stopping strictly at land).
 *  - Exact horizontal timber bridges (`$92/$d3` deck stopping strictly at water edge, `$00/$93/$97` west arch & `$00/$89` east shadow).
 *  - Varied island layouts across seeds (causeway + water inlet vs full canal + horizontal bridge,
 *    varying canal widths/positions, NW vs NE palace, shuffled house styles & gabled cottages).
 *  - Supports 4..8 doors (including Palace `fortress` entrance) and 0..1 top, 0..2 bottom, 0..2 left, 0..2 right edge exits.
 */
export function buildProceduralPortoa(opts: TownBuildParams): TownBuildResult | undefined {
  const {W, H, edgeExits, doorSpecs, isWalkable, random} = opts;
  const grid = new Uint8Array(W * H).fill(0x88);
  const blocked = new Uint8Array(W * H).fill(1);
  const landMask = new Uint8Array(W * H);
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
    if (!list) { list = []; screenExits.set(pos, list); }
    list.push(ex);
  };
  const isLand = (x: number, y: number) =>
    x >= 0 && x < W && y >= 0 && y < H && landMask[y * W + x] === 1;
  const fillLand = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
        landMask[y * W + x] = 1;
      }
    }
  };

  const topExits = edgeExits.filter(e => e.origType === 'edge:top');
  const bottomExits = edgeExits.filter(e => e.origType === 'edge:bottom');
  const leftExits = edgeExits.filter(e => e.origType === 'edge:left');
  const rightExits = edgeExits.filter(e => e.origType === 'edge:right');

  // Separate Palace fortress exit (if present) from house doors
  const palaceSpec = doorSpecs.find(d => d.origType === 'fortress');
  const houseDoorSpecs = doorSpecs.filter(d => d !== palaceSpec);

  // 1. Choose macro layout: Palace side (NW vs NE), canal geometry, and south connector
  let palaceOnEast = random.next() < 0.45;
  if (leftExits.length >= 2 && rightExits.length < 2) palaceOnEast = true;
  if (rightExits.length >= 2 && leftExits.length < 2) palaceOnEast = false;

  const palX = palaceOnEast ? random.pick([16, 17]) : random.pick([1, 2]);
  const palCausewayX = palX + 6; // 2-wide causeway at palCausewayX .. palCausewayX + 1

  // North residential island (opposite side from Palace)
  const northIsl: IslandRect = palaceOnEast
    ? {
        x0: random.pick([1, 2]),
        x1: palX - 2, // 14 or 15
        y0: topExits.length > 0 ? 3 : random.pick([2, 3]),
        y1: random.pick([10, 11]),
      }
    : {
        x0: palX + 15, // 16 or 17
        x1: random.pick([29, 30]),
        y0: topExits.length > 0 ? 3 : random.pick([2, 3]),
        y1: random.pick([10, 11]),
      };

  // South islands (SW and SE)
  const southConnector: SouthConnector = random.next() < 0.5 ? 'causeway_inlet' : 'canal_bridge';
  const canalW = southConnector === 'canal_bridge' ? random.pick([2, 3]) : random.pick([2, 3]);
  const swX0 = leftExits.length > 0 ? 2 : random.pick([2, 3]);
  const seX1 = rightExits.length > 0 ? 29 : random.pick([28, 29]);

  // Split point between SW and SE islands, leaving balanced widths (>= 11 tiles each)
  const canalX0 = random.pick([13, 14, 15]);
  const swX1 = canalX0 - 1;
  const seX0 = canalX0 + canalW;

  const palSouthY0 = 16;
  const nonPalSouthY0 = random.pick([15, 16]);
  const swY0 = palaceOnEast ? nonPalSouthY0 : palSouthY0;
  const seY0 = palaceOnEast ? palSouthY0 : nonPalSouthY0;
  const southY1 = 27; // Retaining wall $7a at y=28, water reflection $81 at y=29

  const swIsl: IslandRect = {x0: swX0, x1: swX1, y0: swY0, y1: southY1};
  const seIsl: IslandRect = {x0: seX0, x1: seX1, y0: seY0, y1: southY1};

  // Fill land mask for the 3 islands
  fillLand(northIsl.x0, northIsl.y0, northIsl.x1, northIsl.y1);
  fillLand(swIsl.x0, swIsl.y0, swIsl.x1, swIsl.y1);
  fillLand(seIsl.x0, seIsl.y0, seIsl.x1, seIsl.y1);

  // If using causeway_inlet, join SW and SE with a land causeway leaving north & south water inlets
  let causewayY0 = 19;
  let causewayY1 = 24;
  if (southConnector === 'causeway_inlet') {
    causewayY0 = random.pick([19, 20]);
    causewayY1 = random.pick([23, 24]);
    fillLand(swIsl.x1 + 1, causewayY0, seIsl.x0 - 1, causewayY1);
  }

  // 2. Auto-tile all islands & 2-row south retaining walls ($7a/$7b, $81/$7c)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (isLand(x, y)) {
        const n = isLand(x, y - 1);
        const w = isLand(x - 1, y);
        const e = isLand(x + 1, y);
        let t = 0xb2;
        if (!n) {
          t = !w ? 0xd8 : !e ? 0xda : 0xd5;
        } else if (!w) {
          t = 0xd9;
        } else if (!e) {
          t = 0xd6;
        }
        set(x, y, t, false);
      } else {
        if (isLand(x, y - 1)) {
          const leftWall = isLand(x - 1, y);
          set(x, y, leftWall ? 0x7b : 0x7a, true);
        } else if (isLand(x, y - 2)) {
          const leftWall = isLand(x - 1, y) || isLand(x - 1, y - 1);
          set(x, y, leftWall ? 0x7c : 0x81, true);
        } else {
          set(x, y, 0x88, true);
        }
      }
    }
  }

  // 3. Stamp the Palace & connect its causeway cleanly to the southern island
  const keyNodes: Array<{x: number; y: number}> = [];
  for (let dy = 0; dy < PALACE_STAMP.length; dy++) {
    for (let dx = 0; dx < PALACE_STAMP[dy].length; dx++) {
      const t = PALACE_STAMP[dy][dx];
      if (t < 0) continue;
      set(palX + dx, dy, t, !PALACE_WALKABLE.has(t));
    }
  }
  // Open the landing strip on the southern island where the Palace causeway meets it
  for (let x = palCausewayX - 1; x <= palCausewayX + 2; x++) {
    if (isLand(x, palSouthY0)) set(x, palSouthY0, 0xb2, false);
  }
  if (palaceSpec) {
    const gx = palCausewayX;
    const gy = 4;
    const dPos = Math.floor(gx / 16);
    const dTile = (gy << 4) | (gx % 16);
    addScreenExit(dPos, cave(dTile, 'fortress'));
    placedExits.push({
      origPos: palaceSpec.origPos,
      origType: palaceSpec.origType,
      newPos: dPos,
      newType: 'fortress',
      newDoorTile: dTile,
    });
    keyNodes.push({x: gx, y: gy});
  } else {
    keyNodes.push({x: palCausewayX, y: 6});
  }

  // 4. Bridge Builders (strictly bounded at shoreline, exact caps/undersides/shadows!)

  /**
   * Draws an exact Portoa vertical timber bridge spanning water from `yTop` (southmost land row
   * of north island, or `-1` if entering from top screen edge) to `yBot` (northmost land row of
   * south island, or `H` if exiting bottom screen edge).
   */
  const drawVerticalBridge = (bx: number, deckW: number, yTop: number, yBot: number) => {
    const rightRailX = bx + deckW + 1;
    // Top cap row on north island's south edge
    if (yTop >= 0) {
      set(bx, yTop, 0x91, true);
      set(bx + 1, yTop, 0xb6, false);
      for (let x = bx + 2; x <= bx + deckW; x++) set(x, yTop, 0xb2, false);
      set(rightRailX, yTop, 0x91, true);
    }
    // Bridge span over water (strictly yTop+1 .. yBot-1)
    const spanY0 = Math.max(0, yTop + 1);
    const spanY1 = Math.min(H - 1, yBot - 1);
    for (let y = spanY0; y <= spanY1; y++) {
      const isBottomCap = yBot < H && y === yBot - 1;
      const railTile = isBottomCap ? 0x78 : 0x90;
      set(bx, y, railTile, true);
      set(bx + 1, y, 0xdb, false);
      for (let x = bx + 2; x <= bx + deckW; x++) set(x, y, 0xd4, false);
      set(rightRailX, y, railTile, true);

      // Exact east shadow next to right rail
      const ex = rightRailX + 1;
      if (ex < W) {
        const cur = grid[y * W + ex];
        if (cur === 0x7a) set(ex, y, 0x7b, true);
        else if (cur === 0x81) set(ex, y, 0x7c, true);
        else if (cur === 0x88) set(ex, y, 0x89, true);
      }
    }
    // Clean landing on south island's north edge (NO $d5 curb, NO $78 overhang!)
    if (yBot < H) {
      for (let x = bx; x <= rightRailX; x++) {
        if (isLand(x, yBot)) set(x, yBot, 0xb2, false);
      }
    }
  };

  /**
   * Draws an exact Portoa horizontal timber bridge strictly over water columns `xL .. xR`
   * at walkable deck rows `by, by + 1` (rails at `by - 1` and `by + 2`, underside at `by + 3`,
   * reflection at `by + 4`). NEVER overlaps land, houses, or flower hedges!
   */
  const drawHorizontalBridge = (xL: number, xR: number, by: number) => {
    for (let x = xL; x <= xR; x++) {
      set(x, by - 1, 0x92, true);
      set(x, by, 0xd3, false);
      set(x, by + 1, 0xd3, false);
      set(x, by + 2, 0x92, true);

      // Underside row (by + 3): $93 arch pillar against east shore, $00 elsewhere
      if (by + 3 < H) {
        const meetsEastLand = x === xR && isLand(xR + 1, by + 3);
        set(x, by + 3, meetsEastLand ? 0x93 : 0x00, true);
      }
      // Reflection row (by + 4): $97 under $93 arch, $89 shadow east of west cliff, $88 elsewhere
      if (by + 4 < H) {
        const meetsEastCliff = x === xR && (isLand(xR + 1, by + 4) || isLand(xR + 1, by + 3));
        const meetsWestCliff = x === xL && (isLand(xL - 1, by + 4) || isLand(xL - 1, by + 3));
        if (meetsEastCliff) {
          set(x, by + 4, 0x97, true);
        } else if (meetsWestCliff) {
          set(x, by + 4, 0x89, true);
        } else {
          set(x, by + 4, 0x88, true);
        }
      }
    }

    // Open walkable land landings at xL - 1 and xR + 1 (never leave shore curb or obstacle)
    if (xL - 1 >= 0 && isLand(xL - 1, by)) {
      set(xL - 1, by, 0xb2, false);
      if (isLand(xL - 1, by + 1)) set(xL - 1, by + 1, 0xb2, false);
    }
    if (xR + 1 < W && isLand(xR + 1, by)) {
      set(xR + 1, by, 0xb2, false);
      if (isLand(xR + 1, by + 1)) set(xR + 1, by + 1, 0xb2, false);
      if (by + 2 < H && isLand(xR + 1, by + 2)) {
        set(xR + 1, by + 2, 0xb6, false);
      }
    }
  };

  // 4a. Primary vertical bridge connecting North Island to its corresponding South Island
  const southUnderNorth = palaceOnEast ? swIsl : seIsl;
  const vBridgeDeckW = random.pick([2, 3, 4]);
  const vBridgeTotalW = vBridgeDeckW + 2;
  const vMinX = Math.max(northIsl.x0 + 1, southUnderNorth.x0 + 1);
  const vMaxX = Math.min(northIsl.x1 - vBridgeTotalW, southUnderNorth.x1 - vBridgeTotalW);
  const vBridgeX = vMinX <= vMaxX ? vMinX + random.nextInt(vMaxX - vMinX + 1) : vMinX;
  drawVerticalBridge(vBridgeX, vBridgeDeckW, northIsl.y1, southUnderNorth.y0);

  // 4b. Internal horizontal bridge between SW and SE islands (when southConnector === 'canal_bridge')
  // Always align at by=24 so the underside ($93/$00 at y=27) & reflection ($97/$89 at y=28)
  // sit flush with the island south cliff ($7a at y=28) and leave y<=22 clear for houses!
  const hBridgeY = 24;
  if (southConnector === 'canal_bridge') {
    drawHorizontalBridge(swIsl.x1 + 1, seIsl.x0 - 1, hBridgeY);
  }

  // 4c. Edge Exits (0..1 top, 0..2 bottom, 0..2 left, 0..2 right)
  const reservedRects: Array<{x0: number; y0: number; x1: number; y1: number}> = [
    // Keep Palace causeway landing clear
    {x0: palCausewayX - 1, y0: palSouthY0, x1: palCausewayX + 2, y1: palSouthY0 + 1},
    // Keep vertical bridge landings clear on both north and south islands
    {x0: vBridgeX, y0: northIsl.y1 - 1, x1: vBridgeX + vBridgeTotalW - 1, y1: northIsl.y1},
    {x0: vBridgeX, y0: southUnderNorth.y0, x1: vBridgeX + vBridgeTotalW - 1, y1: southUnderNorth.y0 + 1},
  ];
  if (southConnector === 'canal_bridge') {
    reservedRects.push({
      x0: swIsl.x1 - 1,
      y0: hBridgeY - 1,
      x1: seIsl.x0 + 1,
      y1: hBridgeY + 2,
    });
  } else {
    reservedRects.push({
      x0: swIsl.x1,
      y0: causewayY0,
      x1: seIsl.x0,
      y1: causewayY1,
    });
  }

  // Top edge exit (0..1) -> vertical bridge from northIsl to y=0
  if (topExits.length > 0) {
    const ex = topExits[0];
    const tDeckW = 2;
    const tbx = Math.max(northIsl.x0 + 1, Math.min(northIsl.x1 - 4, vBridgeX));
    // Ensure bridge deck (tbx+1, tbx+2) lies cleanly on one 16-tile screen
    const safeTbx = (tbx + 1) % 16 === 15 ? tbx - 1 : tbx;
    drawVerticalBridge(safeTbx, tDeckW, -1, northIsl.y0);
    const sx = Math.floor((safeTbx + 1) / 16);
    const tx = (safeTbx + 1) % 16;
    addScreenExit(sx, topEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
    keyNodes.push({x: safeTbx + 1, y: 2});
    reservedRects.push({x0: safeTbx, y0: northIsl.y0, x1: safeTbx + 3, y1: northIsl.y0 + 1});
  }

  // Bottom edge exits (0..2) -> vertical bridges from swIsl and/or seIsl to y=H-1
  const bottomTargets: IslandRect[] =
    bottomExits.length >= 2 ? [swIsl, seIsl] :
    bottomExits.length === 1 ? [random.pick([swIsl, seIsl])] : [];
  for (let i = 0; i < bottomTargets.length; i++) {
    const ex = bottomExits[i];
    const isl = bottomTargets[i];
    const bDeckW = 2;
    // Choose x on this island so deck (bx+1..bx+2) stays strictly within one screen
    const scrIdx = isl === swIsl ? 0 : 1;
    const minBx = Math.max(isl.x0 + 2, scrIdx * 16 + 1);
    const maxBx = Math.min(isl.x1 - 4, scrIdx * 16 + 12);
    const bx = minBx <= maxBx ? minBx + random.nextInt(maxBx - minBx + 1) : minBx;
    drawVerticalBridge(bx, bDeckW, isl.y1, H);
    const tx = (bx + 1) % 16;
    const pos = (1 << 4) | scrIdx;
    addScreenExit(pos, bottomEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:bottom'});
    keyNodes.push({x: bx + 1, y: H - 2});
    reservedRects.push({x0: bx, y0: isl.y1 - 1, x1: bx + 3, y1: isl.y1});
  }

  // Left edge exits (0..2) -> horizontal bridges on SW (and NW if 2)
  const leftBridgeYs: number[] = [];
  if (leftExits.length === 1) {
    leftBridgeYs.push(24);
  } else if (leftExits.length >= 2) {
    leftBridgeYs.push(6, 24);
  }
  for (let i = 0; i < leftBridgeYs.length; i++) {
    const ex = leftExits[i];
    const by = leftBridgeYs[i];
    const sy = Math.floor(by / 15);
    const ty = by % 15;
    if (sy === 0) {
      if (palaceOnEast) {
        drawHorizontalBridge(0, northIsl.x0 - 1, by);
        reservedRects.push({x0: northIsl.x0, y0: by - 1, x1: northIsl.x0 + 1, y1: by + 2});
      } else {
        // Open side archway into Palace courtyard if both left & right have 2 exits
        drawHorizontalBridge(0, palX + 2, by);
        set(palX + 3, by, 0xb2, false);
        set(palX + 3, by + 1, 0xb2, false);
      }
    } else {
      drawHorizontalBridge(0, swIsl.x0 - 1, by);
      reservedRects.push({x0: swIsl.x0, y0: by - 1, x1: swIsl.x0 + 1, y1: by + 2});
    }
    addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
    keyNodes.push({x: 1, y: by});
  }

  // Right edge exits (0..2) -> horizontal bridges on SE (and NE if 2)
  const rightBridgeYs: number[] = [];
  if (rightExits.length === 1) {
    rightBridgeYs.push(24);
  } else if (rightExits.length >= 2) {
    rightBridgeYs.push(6, 24);
  }
  for (let i = 0; i < rightBridgeYs.length; i++) {
    const ex = rightExits[i];
    const by = rightBridgeYs[i];
    const sy = Math.floor(by / 15);
    const ty = by % 15;
    if (sy === 0) {
      if (!palaceOnEast) {
        drawHorizontalBridge(northIsl.x1 + 1, W - 1, by);
        reservedRects.push({x0: northIsl.x1 - 1, y0: by - 1, x1: northIsl.x1, y1: by + 2});
      } else {
        drawHorizontalBridge(palX + 11, W - 1, by);
        set(palX + 10, by, 0xb2, false);
        set(palX + 10, by + 1, 0xb2, false);
      }
    } else {
      drawHorizontalBridge(seIsl.x1 + 1, W - 1, by);
      reservedRects.push({x0: seIsl.x1 - 1, y0: by - 1, x1: seIsl.x1, y1: by + 2});
    }
    addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (sy << 4) | 1, newType: 'edge:right'});
    keyNodes.push({x: W - 2, y: by});
  }

  // 5. Partition house doors across the 3 islands (North, SW, SE) & stamp houses!
  const overlapsReserved = (x0: number, y0: number, x1: number, y1: number) => {
    for (const r of reservedRects) {
      if (x0 <= r.x1 && x1 >= r.x0 && y0 <= r.y1 && y1 >= r.y0) return true;
    }
    return false;
  };

  const stampIslandHouse = (
    house: DrawnHouse,
    px: number,
    py: number,
    paintRightShadow: boolean,
  ): Array<{dgx: number; dgy: number}> => {
    for (let ry = 0; ry < house.h; ry++) {
      for (let rx = 0; rx < house.w; rx++) {
        const t = house.tiles[ry * house.w + rx];
        if (t < 0) continue;
        set(px + rx, py + ry, t, true);
      }
    }
    // Right-side drop shadow: $b3 on grass, $d7 on east shore, $89 on water!
    if (paintRightShadow) {
      const sx = px + house.w;
      for (let ry = house.shadowStartRow; ry < house.h; ry++) {
        if (house.tiles[ry * house.w + (house.w - 1)] < 0) continue;
        const sy = py + ry;
        if (sx >= W || sy < 0 || sy >= H) continue;
        const cur = grid[sy * W + sx];
        if (cur === 0xb2) {
          grid[sy * W + sx] = 0xb3;
        } else if (cur === 0xd6) {
          grid[sy * W + sx] = 0xd7;
        } else if (cur === 0x88) {
          grid[sy * W + sx] = 0x89;
        }
      }
    }
    const out: Array<{dgx: number; dgy: number}> = [];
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
      keyNodes.push({x: dgx, y: dgy});
      out.push({dgx, dgy});
    }
    return out;
  };

  // Distribute house doors across [northIsl, swIsl, seIsl]
  // Each island can comfortably hold 1..3 doors (e.g. 2 houses or 1 double + 1 single/gabled)
  const shuffledDoors = random.shuffle([...houseDoorSpecs]);
  const islandDoorBuckets: [ProceduralDoorSpec[], ProceduralDoorSpec[], ProceduralDoorSpec[]] = [
    [], [], [],
  ];
  // Give each island at least 1 door first (if enough doors), then distribute remaining
  const initOrder = random.shuffle([0, 1, 2]);
  for (const idx of initOrder) {
    if (shuffledDoors.length > 0) islandDoorBuckets[idx].push(shuffledDoors.shift()!);
  }
  while (shuffledDoors.length > 0) {
    const cands = [0, 1, 2].filter(i => islandDoorBuckets[i].length < 3);
    if (cands.length === 0) return undefined;
    islandDoorBuckets[random.pick(cands)].push(shuffledDoors.shift()!);
  }

  const placeFlowersBelow = (
    x0: number,
    x1: number,
    fy: number,
    doors: Array<{dgx: number; dgy: number}>,
    isl: IslandRect,
  ) => {
    if (fy > isl.y1 - 1) return;
    for (let x = x0; x <= x1; x++) {
      if (doors.some(d => d.dgx === x)) continue;
      if (x <= isl.x0 || x >= isl.x1) continue;
      if (overlapsReserved(x, fy, x, fy)) continue;
      if (!blocked[fy * W + x] && grid[fy * W + x] === 0xb2) {
        set(x, fy, 0x5b, true);
      }
    }
  };

  // Helper to place 1..3 doors on a given island
  const islands: Array<{isl: IslandRect; isNorth: boolean; doors: ProceduralDoorSpec[]}> = [
    {isl: northIsl, isNorth: true, doors: islandDoorBuckets[0]},
    {isl: swIsl, isNorth: false, doors: islandDoorBuckets[1]},
    {isl: seIsl, isNorth: false, doors: islandDoorBuckets[2]},
  ];

  // Track bridge/causeway x-spans landing on the north edge of each southern island so
  // walk-behind roofs NEVER sit directly below a bridge/causeway landing!
  const landingColsFor = (isl: IslandRect): {x0: number; x1: number} | undefined => {
    if (isl === northIsl) return undefined;
    if (isl === southUnderNorth) return {x0: vBridgeX, x1: vBridgeX + vBridgeTotalW - 1};
    return {x0: palCausewayX - 1, x1: palCausewayX + 2};
  };
  const hitsNorthLanding = (isl: IslandRect, x0: number, x1: number): boolean => {
    const land = landingColsFor(isl);
    if (!land) return false;
    return x0 <= land.x1 && x1 >= land.x0;
  };

  let gabledUsed = false;

  for (const {isl, isNorth, doors} of islands) {
    if (doors.length === 0) continue;

    // Usable horizontal span inside the island (leave 1 tile margin on west & east shore)
    const innerX0 = isl.x0 + 1;
    const innerX1 = isl.x1 - 1;
    const innerW = innerX1 - innerX0 + 1;

    // Target bottom row of facade so there are always >= 2 walkable promenade rows below
    // (and clear of horizontal bridge top rail $92 at y=23 -> facade bottom <= 22 on canal_bridge)
    const maxBotY = isNorth
      ? isl.y1 - 2
      : (southConnector === 'canal_bridge' ? Math.min(isl.y1 - 4, hBridgeY - 2) : Math.min(isl.y1 - 3, 23));
    const minTopY = isNorth ? 1 : isl.y0 + 2;

    if (doors.length === 1) {
      // Single house: either standalone 4-wide gabled cottage (if clear of north landing!) OR red/green (5..7)
      let placedSingle = false;
      if (!isNorth && !gabledUsed && random.next() < 0.55) {
        const gabled = drawProceduralHouse({
          style: 'gabled',
          w: 4,
          doors: [doors[0]],
          leftShadowed: false, // ALWAYS unshadowed when standalone!
          distressed: random.next() < 0.35,
          random,
        });
        const gy = Math.max(isl.y0, maxBotY - gabled.h + 1);
        const gxCands: number[] = [];
        for (let px = innerX0; px + gabled.w <= innerX1; px++) {
          if (gy < isl.y0 + 2 && hitsNorthLanding(isl, px, px + gabled.w - 1)) continue;
          if (!overlapsReserved(px, gy, px + gabled.w - 1, gy + gabled.h - 1)) gxCands.push(px);
        }
        if (gxCands.length > 0) {
          gabledUsed = true;
          const px = random.pick(gxCands);
          const placed = stampIslandHouse(gabled, px, gy, true);
          if (random.next() < 0.6) placeFlowersBelow(px, px + gabled.w - 1, gy + gabled.h, placed, isl);
          placedSingle = true;
        }
      }
      if (!placedSingle) {
        const style = random.pick(['red', 'red', 'green'] as const);
        const hw = Math.min(7, Math.max(5, Math.min(innerW - 1, random.pick([5, 6, 7]))));
        const house = drawProceduralHouse({
          style,
          w: hw,
          roofRows: 2,
          doors: [doors[0]],
          leftShadowed: false,
          stoneFoundation: random.next() < 0.35,
          distressed: random.next() < 0.35,
          random,
        });
        const py = Math.max(minTopY, maxBotY - house.h + 1);
        const xCands: number[] = [];
        for (let px = innerX0; px + house.w <= innerX1; px++) {
          if (!overlapsReserved(px, py, px + house.w, py + house.h)) xCands.push(px);
        }
        const px = xCands.length > 0
          ? random.pick(xCands)
          : innerX0 + Math.floor(Math.max(0, innerW - house.w) / 2);
        const placed = stampIslandHouse(house, px, py, true);
        if (random.next() < 0.65) {
          placeFlowersBelow(px, px + house.w - 1, py + house.h, placed, isl);
        }
      }
    } else if (doors.length === 2) {
      // Two doors: flush pair (red/green + gabled, or staggered red/green) OR 7..8-wide double-door house!
      const canPairGabled = !isNorth && !gabledUsed && innerW >= 9 && (isl.y1 - 3 - isl.y0 + 1 >= 8);
      const canPairTwo = innerW >= 10;

      let placedPair = false;
      if (canPairGabled && random.next() < 0.7) {
        const leftW = Math.min(6, Math.max(5, innerW - 4));
        const totalW = leftW + 4;
        const px = innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2);
        const gabledX0 = px + leftW;
        // Only place gabled on the right if gabled's top (isl.y0) doesn't sit under the north bridge landing!
        if (!hitsNorthLanding(isl, gabledX0, gabledX0 + 3)) {
          gabledUsed = true;
          const host = drawProceduralHouse({
            style: random.pick(['red', 'green'] as const),
            w: leftW,
            roofRows: 2,
            doors: [doors[0]],
            leftShadowed: false,
            stoneFoundation: random.next() < 0.4,
            random,
          });
          // Host protrudes 1 row further south -> gabled is leftShadowed (like vanilla Portoa SE!)
          const hostProtrudesSouth = true;
          const gabled = drawProceduralHouse({
            style: 'gabled',
            w: 4,
            doors: [doors[1]],
            leftShadowed: hostProtrudesSouth,
            distressed: random.next() < 0.35,
            random,
          });
          const hostBot = Math.min(isl.y1 - 3, Math.max(maxBotY, isl.y0 + 7));
          const gabledBot = hostBot - 1;
          const hostY = hostBot - host.h + 1;
          const gabledY = gabledBot - gabled.h + 1;

          if (hostY >= minTopY && gabledY >= isl.y0) {
            const p1 = stampIslandHouse(host, px, hostY, false);
            stampIslandHouse(gabled, gabledX0, gabledY, true);
            if (random.next() < 0.5) {
              placeFlowersBelow(px, px + host.w - 1, hostY + host.h, p1, isl);
            }
            placedPair = true;
          }
        }
      }

      if (!placedPair && canPairTwo && random.next() < 0.65) {
        // Staggered pair of 5..6-wide houses (like vanilla Portoa NE island!)
        const w1 = Math.min(6, Math.floor(innerW / 2));
        const w2 = Math.min(6, innerW - w1);
        const h1 = drawProceduralHouse({
          style: random.pick(['red', 'green'] as const),
          w: w1,
          roofRows: 2,
          doors: [doors[0]],
          leftShadowed: false,
          stoneFoundation: random.next() < 0.5,
          random,
        });
        const h2 = drawProceduralHouse({
          style: random.pick(['red', 'green'] as const),
          w: w2,
          roofRows: 2,
          doors: [doors[1]],
          leftShadowed: false,
          distressed: random.next() < 0.4,
          random,
        });
        const totalW = h1.w + h2.w;
        const px = innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2);
        const y2 = Math.max(minTopY, maxBotY - h2.h + 1);
        const stagger = isNorth ? random.pick([1, 2]) : (hitsNorthLanding(isl, px, px + h1.w - 1) ? 0 : 1);
        const y1 = Math.max(isNorth ? 1 : minTopY, y2 - stagger);

        const p1 = stampIslandHouse(h1, px, y1, false);
        stampIslandHouse(h2, px + h1.w, y2, true);
        placeFlowersBelow(px, px + h1.w - 1, y1 + h1.h, p1, isl);
        placedPair = true;
      }

      if (!placedPair) {
        // Single wide double-door house (7..8 tiles wide)
        const hw = Math.min(8, Math.max(7, innerW - 1));
        const house = drawProceduralHouse({
          style: random.pick(['red', 'green'] as const),
          w: hw,
          roofRows: 2,
          doors: [doors[0], doors[1]],
          leftShadowed: false,
          stoneFoundation: random.next() < 0.35,
          random,
        });
        const py = Math.max(minTopY, maxBotY - house.h + 1);
        const px = innerX0 + Math.floor(Math.max(0, innerW - house.w) / 2);
        const placed = stampIslandHouse(house, px, py, true);
        if (random.next() < 0.6) {
          placeFlowersBelow(px, px + house.w - 1, py + house.h, placed, isl);
        }
      }
    } else {
      // 3 doors on one island: 7-wide double-door house + 4-wide gabled (or 5-wide single)
      const useGabled = innerW >= 11 && !isNorth && !hitsNorthLanding(isl, innerX0 + 7, innerX0 + 10);
      const w1 = useGabled ? Math.min(7, innerW - 4) : Math.min(7, innerW - 5);
      const h1 = drawProceduralHouse({
        style: 'red',
        w: Math.max(6, w1),
        roofRows: 2,
        doors: [doors[0], doors[1]],
        leftShadowed: false,
        stoneFoundation: random.next() < 0.4,
        random,
      });
      const h2 = drawProceduralHouse({
        style: useGabled ? 'gabled' : 'green',
        w: useGabled ? 4 : 5,
        roofRows: 2,
        doors: [doors[2]],
        leftShadowed: false,
        random,
      });
      const totalW = h1.w + h2.w;
      const px = Math.max(isl.x0 + 1, innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2));
      const y2 = Math.max(useGabled ? isl.y0 : minTopY, maxBotY - h2.h + 1);
      const y1 = Math.max(isNorth ? 1 : minTopY, y2 - (useGabled ? 0 : 1));
      stampIslandHouse(h1, px, y1, false);
      stampIslandHouse(h2, px + h1.w, y2, true);
    }
  }

  // 6. Authentic Portoa Shoreline Trim (fences $3d, flower hedge $5c/$5d, bordered meadows $bd..$c2, well $3c)
  // 6a. West flower hedge ($5c/$5d) along SW island's west rim (like vanilla Portoa!)
  if (random.next() < 0.75) {
    const hedgeX = swIsl.x0;
    const stopY = leftExits.length > 0 ? 23 : swIsl.y1 - 1;
    let runStart = -1;
    for (let y = swIsl.y0; y <= stopY; y++) {
      const ok = !blocked[y * W + hedgeX] && (grid[y * W + hedgeX] === 0xd9 || grid[y * W + hedgeX] === 0xd8) &&
        !overlapsReserved(hedgeX, y, hedgeX, y);
      if (ok) {
        if (runStart < 0) runStart = y;
      } else {
        if (runStart >= 0 && y - runStart >= 3) {
          for (let hy = runStart; hy < y - 1; hy++) set(hedgeX, hy, 0x5c, true);
          set(hedgeX, y - 1, 0x5d, true);
        }
        runStart = -1;
      }
    }
    if (runStart >= 0 && stopY - runStart + 1 >= 3) {
      for (let hy = runStart; hy < stopY; hy++) set(hedgeX, hy, 0x5c, true);
      set(hedgeX, stopY, 0x5d, true);
    }
  }

  // 6b. Waterfront wooden fence railings ($3d) along island south rims (cozy segmented runs!)
  const addRimFences = (isl: IslandRect, breakLongRuns: boolean) => {
    const fy = isl.y1;
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 3) {
        if (breakLongRuns && run.length >= 8) {
          // Leave a scenic 2-tile promenade gap in the middle like vanilla Portoa SE!
          const mid = Math.floor(run.length / 2);
          for (let i = 0; i < run.length; i++) {
            if (i === mid || i === mid + 1) continue;
            set(run[i], fy, 0x3d, true);
          }
        } else {
          for (const fx of run) set(fx, fy, 0x3d, true);
        }
      }
      run = [];
    };
    for (let x = isl.x0 + 1; x <= isl.x1 - 1; x++) {
      const cur = grid[fy * W + x];
      const clearAbove = fy > 0 && !blocked[(fy - 1) * W + x];
      if (!blocked[fy * W + x] && cur === 0xb2 && clearAbove && !overlapsReserved(x, fy, x, fy)) {
        run.push(x);
      } else {
        flush();
      }
    }
    flush();
  };
  addRimFences(northIsl, false);
  if (random.next() < 0.75) addRimFences(seIsl, true);
  if (random.next() < 0.5) addRimFences(swIsl, true);

  // 6c. Portoa well ($3c + $c2) inside a cozy bordered meadow ($be/$bd/$bf/$c0/$c1) on a southern island
  const wellIsland = random.pick([swIsl, seIsl]);
  const wellCands: Array<{x: number; y: number}> = [];
  for (let y = wellIsland.y0 + 5; y <= wellIsland.y1 - 2; y++) {
    for (let x = wellIsland.x0 + 2; x <= wellIsland.x1 - 3; x++) {
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) {
        for (let dx = -1; dx <= 1 && ok; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (blocked[ny * W + nx] || grid[ny * W + nx] !== 0xb2 || overlapsReserved(nx, ny, nx, ny)) {
            ok = false;
          }
        }
      }
      if (ok) wellCands.push({x, y});
    }
  }
  if (wellCands.length > 0) {
    const spot = random.pick(wellCands);
    set(spot.x - 1, spot.y - 1, 0xbe, false);
    set(spot.x,     spot.y - 1, 0xbd, false);
    set(spot.x + 1, spot.y - 1, 0xbf, false);
    set(spot.x - 1, spot.y,     0xbd, false);
    set(spot.x,     spot.y,     0x3c, true);
    set(spot.x + 1, spot.y,     0xc2, false);
    set(spot.x - 1, spot.y + 1, 0xc0, false);
    set(spot.x,     spot.y + 1, 0xbd, false);
    set(spot.x + 1, spot.y + 1, 0xc1, false);
  }

  // 6d. Scatter subtle grass tufts ($c3) and wildflowers ($de) on open $b2 grass
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      if (blocked[idx] || grid[idx] !== 0xb2) continue;
      if (random.next() < 0.06) {
        grid[idx] = random.next() < 0.65 ? 0xde : 0xc3;
      }
    }
  }

  // 7. Final Water Right-Side Shadow Pass ($89) for crisp 3D depth on every island, wall, & roof!
  const NO_WATER_SHADOW_LEFT = new Set([
    0x88, 0x89, 0x81, 0x7c, 0xda, 0x92, 0xd3, 0x00, 0x93, 0x97, 0xe3, 0xe5,
  ]);
  for (let y = 0; y < H; y++) {
    for (let x = 1; x < W; x++) {
      if (grid[y * W + x] !== 0x88) continue;
      const left = grid[y * W + (x - 1)];
      if (!NO_WATER_SHADOW_LEFT.has(left)) {
        grid[y * W + x] = 0x89;
      }
    }
  }

  // 8. Verify 4-neighbor walkability across all key nodes (Palace, doors, edge exits)
  if (!verifyTownConnectivity(grid, blocked, W, H, keyNodes, isWalkable)) {
    return undefined;
  }

  // Collect walkable plazas for NPC placement
  const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
  for (let y = 4; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const idx = y * W + x;
      const t = grid[idx];
      if (!blocked[idx] && (t === 0xb2 || t === 0xb3 || t === 0xbd || t === 0xde || t === 0xc3)) {
        const p = (Math.floor(y / 15) << 4) | Math.floor(x / 16);
        const tl = ((y % 15) << 4) | (x % 16);
        walkablePlazas.push({pos: p, tile: tl});
      }
    }
  }

  return {grid, screenExits, placedExits, walkablePlazas};
}
