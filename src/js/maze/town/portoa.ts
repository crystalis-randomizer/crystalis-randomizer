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
import {drawProceduralHouse, drawProceduralShed, verifyTownConnectivity} from './house';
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
type PortoaTopology = 'four_quadrant' | 'land_connected' | 'centered_palace';

/**
 * Procedural Canal Town builder for Portoa (32x30, 2x2 screens).
 *
 * Features:
 *  - Three distinct macro topologies:
 *      1. `four_quadrant`: NW or NE Palace + North residential island + SW/SE islands joined by
 *         either a land causeway with water inlets or a full canal with horizontal timber bridge.
 *      2. `land_connected`: NW or NE Palace + North & South islands joined by a land isthmus on
 *         the non-palace side (forming a C-shaped harbor or central neck).
 *      3. `centered_palace`: Palace centered along the north (`x=8..21` or `10..23`) with a Grand
 *         Central Landmass below it and flanking West/East islands connected by horizontal bridges.
 *  - Auto-tiled canal islands (`$d5..$da` shores, `$7a/$7b/$7c/$81` retaining walls, `$89` water shadows).
 *  - Exact vertical & horizontal timber bridges with generous railing clearance.
 *  - Vertically-staggered house attachments (with left-shadow & bent `$5c/$5b` flowerbeds),
 *    regular gabled cottages (`style: 'gabled'`), and optional wooden sheds (`shedCount`).
 *  - Supports 4..8 doors (including Palace `fortress` entrance) and 0..1 top, 0..2 bottom, 0..2 left, 0..2 right edge exits.
 */
export function buildProceduralPortoa(opts: TownBuildParams): TownBuildResult | undefined {
  const {W, H, edgeExits, doorSpecs, shedCount, isWalkable, random} = opts;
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

  // 1. Choose macro topology
  const canUseCentered = leftExits.length <= 1 && rightExits.length <= 1 && houseDoorSpecs.length <= 6;
  let topology: PortoaTopology;
  if (canUseCentered) {
    const r = random.next();
    topology = r < 0.34 ? 'four_quadrant' : r < 0.68 ? 'land_connected' : 'centered_palace';
  } else {
    topology = random.next() < 0.5 ? 'four_quadrant' : 'land_connected';
  }

  let palaceOnEast = false;
  let palX = 1;
  let palCausewayX = 7;
  const palSouthY0 = 16;
  const southY1 = 27; // Retaining wall $7a at y=28, water reflection $81 at y=29

  // Islands (populated per topology)
  let northIsl: IslandRect | undefined;
  let swIsl: IslandRect | undefined;
  let seIsl: IslandRect | undefined;
  let westIsl: IslandRect | undefined;
  let centerIsl: IslandRect | undefined;
  let eastIsl: IslandRect | undefined;
  let southConnector: SouthConnector = 'canal_bridge';
  let causewayY0 = 19;
  let causewayY1 = 24;
  let isthmusX0 = -1;
  let isthmusX1 = -1;

  if (topology === 'centered_palace') {
    // palX in {8, 10} keeps the 2-tile Palace door ($02 $02 at palX+6..palX+7) strictly inside 1 screen!
    palX = random.pick([8, 10]);
    palCausewayX = palX + 6;
    const westClear = palX === 10;
    const westY0 = westClear
      ? (topExits.length > 0 ? 3 : random.pick([6, 8, 9]))
      : 9;
    const eastY0 = !westClear
      ? (topExits.length > 0 ? 3 : random.pick([6, 8, 9]))
      : 9;
    westIsl = {x0: 2, x1: 8, y0: westY0, y1: southY1};
    centerIsl = {x0: 11, x1: 20, y0: palSouthY0, y1: southY1};
    eastIsl = {x0: 23, x1: 29, y0: eastY0, y1: southY1};

    fillLand(westIsl.x0, westIsl.y0, westIsl.x1, westIsl.y1);
    fillLand(centerIsl.x0, centerIsl.y0, centerIsl.x1, centerIsl.y1);
    fillLand(eastIsl.x0, eastIsl.y0, eastIsl.x1, eastIsl.y1);
  } else {
    palaceOnEast = random.next() < 0.45;
    if (leftExits.length >= 2 && rightExits.length < 2) palaceOnEast = true;
    if (rightExits.length >= 2 && leftExits.length < 2) palaceOnEast = false;

    palX = palaceOnEast ? random.pick([16, 17]) : random.pick([1, 2]);
    palCausewayX = palX + 6;

    // North residential island (y1 - y0 >= 9 so >= 1 full grass row above roof AND above $91 caps!)
    const northY0 = topExits.length > 0 ? 3 : random.pick([2, 3]);
    const northY1 = northY0 === 3
      ? 12
      : (topology === 'land_connected' ? random.pick([11, 12]) : random.pick([11, 12]));
    northIsl = palaceOnEast
      ? {x0: leftExits.length >= 2 ? 2 : random.pick([1, 2]), x1: palX - 2, y0: northY0, y1: northY1}
      : {x0: palX + 15, x1: rightExits.length >= 2 ? 29 : random.pick([29, 30]), y0: northY0, y1: northY1};

    // South islands (SW and SE) with generous width so innerW >= 10 supports staggered pairs
    southConnector = topology === 'land_connected'
      ? (random.next() < 0.7 ? 'canal_bridge' : 'causeway_inlet')
      : (random.next() < 0.5 ? 'causeway_inlet' : 'canal_bridge');
    const canalW = random.pick([2, 2, 3]);
    const swX0 = 2;
    const seX1 = 29;
    const canalX0 = random.pick([14, 15]);
    const swX1 = canalX0 - 1;
    const seX0 = canalX0 + canalW;

    const nonPalSouthY0 = northY1 >= 12 ? 16 : 15;
    const swY0 = palaceOnEast ? nonPalSouthY0 : palSouthY0;
    const seY0 = palaceOnEast ? palSouthY0 : nonPalSouthY0;

    swIsl = {x0: swX0, x1: swX1, y0: swY0, y1: southY1};
    seIsl = {x0: seX0, x1: seX1, y0: seY0, y1: southY1};

    fillLand(northIsl.x0, northIsl.y0, northIsl.x1, northIsl.y1);
    fillLand(swIsl.x0, swIsl.y0, swIsl.x1, swIsl.y1);
    fillLand(seIsl.x0, seIsl.y0, seIsl.x1, seIsl.y1);

    if (southConnector === 'causeway_inlet') {
      causewayY0 = random.pick([19, 20]);
      causewayY1 = random.pick([23, 24]);
      fillLand(swIsl.x1 + 1, causewayY0, seIsl.x0 - 1, causewayY1);
    }

    if (topology === 'land_connected') {
      const southUnderNorth = palaceOnEast ? swIsl : seIsl;
      const overlapX0 = Math.max(northIsl.x0, southUnderNorth.x0);
      const overlapX1 = Math.min(northIsl.x1, southUnderNorth.x1);
      const isthmusW = random.pick([4, 5, 6]);
      if (random.next() < 0.45) {
        // Flush with outer edge for a scenic C-shaped harbor!
        if (palaceOnEast) {
          isthmusX0 = overlapX0;
          isthmusX1 = overlapX0 + isthmusW - 1;
        } else {
          isthmusX1 = overlapX1;
          isthmusX0 = overlapX1 - isthmusW + 1;
        }
      } else {
        const minIX = overlapX0 + 2;
        const maxIX = overlapX1 - isthmusW - 1;
        isthmusX0 = minIX <= maxIX ? minIX + random.nextInt(maxIX - minIX + 1) : overlapX0;
        isthmusX1 = isthmusX0 + isthmusW - 1;
      }
      fillLand(isthmusX0, northIsl.y1 + 1, isthmusX1, southUnderNorth.y0 - 1);
    }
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
  const reservedRects: Array<{x0: number; y0: number; x1: number; y1: number}> = [
    // Keep Palace causeway landing clear
    {x0: palCausewayX - 1, y0: palSouthY0, x1: palCausewayX + 2, y1: palSouthY0 + 1},
  ];

  const drawVerticalBridge = (bx: number, deckW: number, yTop: number, yBot: number) => {
    const rightRailX = bx + deckW + 1;
    if (yTop >= 0) {
      set(bx, yTop, 0x91, true);
      set(bx + 1, yTop, 0xb6, false);
      for (let x = bx + 2; x <= bx + deckW; x++) set(x, yTop, 0xb2, false);
      set(rightRailX, yTop, 0x91, true);
      // Reserve 1 full clear grass tile above & diagonally beside $91 top railing caps!
      reservedRects.push({x0: bx - 1, y0: yTop - 1, x1: rightRailX + 1, y1: yTop});
    }
    const spanY0 = Math.max(0, yTop + 1);
    const spanY1 = Math.min(H - 1, yBot - 1);
    for (let y = spanY0; y <= spanY1; y++) {
      const isBottomCap = yBot < H && y === yBot - 1;
      const railTile = isBottomCap ? 0x78 : 0x90;
      set(bx, y, railTile, true);
      set(bx + 1, y, 0xdb, false);
      for (let x = bx + 2; x <= bx + deckW; x++) set(x, y, 0xd4, false);
      set(rightRailX, y, railTile, true);

      const ex = rightRailX + 1;
      if (ex < W) {
        const cur = grid[y * W + ex];
        if (cur === 0x7a) set(ex, y, 0x7b, true);
        else if (cur === 0x81) set(ex, y, 0x7c, true);
        else if (cur === 0x88) set(ex, y, 0x89, true);
      }
    }
    if (yBot < H) {
      for (let x = bx; x <= rightRailX; x++) {
        if (isLand(x, yBot)) set(x, yBot, 0xb2, false);
      }
      reservedRects.push({x0: bx, y0: yBot, x1: rightRailX, y1: yBot + 1});
    }
  };

  const drawHorizontalBridge = (xL: number, xR: number, by: number) => {
    const isInternal = xL > 0 && xR < W - 1;
    for (let x = xL; x <= xR; x++) {
      set(x, by - 1, 0x92, true);
      set(x, by, 0xd3, false);
      set(x, by + 1, 0xd3, false);
      set(x, by + 2, 0x92, true);

      if (by + 3 < H) {
        const meetsEastLand = !isInternal && x === xR && isLand(xR + 1, by + 3);
        set(x, by + 3, meetsEastLand ? 0x93 : 0x00, true);
      }
      if (by + 4 < H) {
        const meetsEastCliff = !isInternal && x === xR && (isLand(xR + 1, by + 4) || isLand(xR + 1, by + 3));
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

  // 4a. Internal bridges & reserved corridors
  const hBridgeY = 24;
  let vBridgeX = -1;
  let vBridgeTotalW = 0;

  if (topology === 'centered_palace') {
    drawHorizontalBridge(westIsl!.x1 + 1, centerIsl!.x0 - 1, hBridgeY);
    drawHorizontalBridge(centerIsl!.x1 + 1, eastIsl!.x0 - 1, hBridgeY);
    reservedRects.push(
      {x0: westIsl!.x1 - 1, y0: hBridgeY - 1, x1: centerIsl!.x0 + 1, y1: hBridgeY + 2},
      {x0: centerIsl!.x1 - 1, y0: hBridgeY - 1, x1: eastIsl!.x0 + 1, y1: hBridgeY + 2},
    );
  } else {
    const southUnderNorth = palaceOnEast ? swIsl! : seIsl!;
    if (topology === 'four_quadrant') {
      const vBridgeDeckW = random.pick([2, 3, 4]);
      vBridgeTotalW = vBridgeDeckW + 2;
      const vMinX = Math.max(northIsl!.x0 + 1, southUnderNorth.x0 + 1);
      const vMaxX = Math.min(northIsl!.x1 - vBridgeTotalW, southUnderNorth.x1 - vBridgeTotalW);
      vBridgeX = vMinX <= vMaxX ? vMinX + random.nextInt(vMaxX - vMinX + 1) : vMinX;
      drawVerticalBridge(vBridgeX, vBridgeDeckW, northIsl!.y1, southUnderNorth.y0);
    } else {
      reservedRects.push({
        x0: isthmusX0,
        y0: northIsl!.y1,
        x1: isthmusX1,
        y1: southUnderNorth.y0,
      });
    }

    if (southConnector === 'canal_bridge') {
      drawHorizontalBridge(swIsl!.x1 + 1, seIsl!.x0 - 1, hBridgeY);
      reservedRects.push({
        x0: swIsl!.x1 - 1,
        y0: hBridgeY - 1,
        x1: seIsl!.x0 + 1,
        y1: hBridgeY + 2,
      });
    } else {
      reservedRects.push({
        x0: swIsl!.x1,
        y0: causewayY0,
        x1: seIsl!.x0,
        y1: causewayY1,
      });
    }
  }

  // 4b. Edge Exits (0..1 top, 0..2 bottom, 0..2 left, 0..2 right)
  if (topExits.length > 0) {
    const ex = topExits[0];
    const tDeckW = 2;
    const topIsl = topology === 'centered_palace'
      ? (palX === 10 ? westIsl! : eastIsl!)
      : northIsl!;
    const preferX = vBridgeX >= 0 ? vBridgeX : topIsl.x0 + Math.floor((topIsl.x1 - topIsl.x0 - 3) / 2);
    let safeTbx = Math.max(topIsl.x0 + 1, Math.min(topIsl.x1 - 4, preferX));
    if ((safeTbx + 1) % 16 === 15) safeTbx -= 1;
    drawVerticalBridge(safeTbx, tDeckW, -1, topIsl.y0);
    const sx = Math.floor((safeTbx + 1) / 16);
    const tx = (safeTbx + 1) % 16;
    addScreenExit(sx, topEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
    keyNodes.push({x: safeTbx + 1, y: 2});
  }

  const bottomTargets: Array<{isl: IslandRect; scrIdx: number}> = [];
  if (topology === 'centered_palace') {
    if (bottomExits.length >= 2) {
      bottomTargets.push({isl: westIsl!, scrIdx: 0}, {isl: eastIsl!, scrIdx: 1});
    } else if (bottomExits.length === 1) {
      bottomTargets.push(random.pick([
        {isl: westIsl!, scrIdx: 0},
        {isl: eastIsl!, scrIdx: 1},
        {isl: centerIsl!, scrIdx: palX === 8 ? 0 : 1},
      ]));
    }
  } else {
    if (bottomExits.length >= 2) {
      bottomTargets.push({isl: swIsl!, scrIdx: 0}, {isl: seIsl!, scrIdx: 1});
    } else if (bottomExits.length === 1) {
      bottomTargets.push(random.pick([{isl: swIsl!, scrIdx: 0}, {isl: seIsl!, scrIdx: 1}]));
    }
  }
  for (let i = 0; i < bottomTargets.length; i++) {
    const ex = bottomExits[i];
    const {isl, scrIdx} = bottomTargets[i];
    const bDeckW = 2;
    const minBx = Math.max(isl.x0 + 1, scrIdx * 16 + 1);
    const maxBx = Math.min(isl.x1 - 4, scrIdx * 16 + 12);
    const bx = minBx <= maxBx ? minBx + random.nextInt(maxBx - minBx + 1) : minBx;
    drawVerticalBridge(bx, bDeckW, isl.y1, H);
    const tx = (bx + 1) % 16;
    const pos = (1 << 4) | scrIdx;
    addScreenExit(pos, bottomEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: pos, newType: 'edge:bottom'});
    keyNodes.push({x: bx + 1, y: H - 2});
  }

  const leftBridgeYs = leftExits.length === 1 ? [24] : leftExits.length >= 2 ? [6, 24] : [];
  for (let i = 0; i < leftBridgeYs.length; i++) {
    const ex = leftExits[i];
    const by = leftBridgeYs[i];
    const sy = Math.floor(by / 15);
    const ty = by % 15;
    if (topology === 'centered_palace') {
      drawHorizontalBridge(0, westIsl!.x0 - 1, by);
      reservedRects.push({x0: westIsl!.x0, y0: by - 1, x1: westIsl!.x0 + 1, y1: by + 2});
    } else if (sy === 0) {
      if (palaceOnEast) {
        drawHorizontalBridge(0, northIsl!.x0 - 1, by);
        reservedRects.push({x0: northIsl!.x0, y0: by - 1, x1: northIsl!.x0 + 1, y1: by + 2});
      } else {
        drawHorizontalBridge(0, palX + 2, by);
        set(palX + 3, by, 0xb2, false);
        set(palX + 3, by + 1, 0xb2, false);
      }
    } else {
      drawHorizontalBridge(0, swIsl!.x0 - 1, by);
      reservedRects.push({x0: swIsl!.x0, y0: by - 1, x1: swIsl!.x0 + 1, y1: by + 2});
    }
    addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
    keyNodes.push({x: 1, y: by});
  }

  const rightBridgeYs = rightExits.length === 1 ? [24] : rightExits.length >= 2 ? [6, 24] : [];
  for (let i = 0; i < rightBridgeYs.length; i++) {
    const ex = rightExits[i];
    const by = rightBridgeYs[i];
    const sy = Math.floor(by / 15);
    const ty = by % 15;
    if (topology === 'centered_palace') {
      drawHorizontalBridge(eastIsl!.x1 + 1, W - 1, by);
      reservedRects.push({x0: eastIsl!.x1 - 1, y0: by - 1, x1: eastIsl!.x1, y1: by + 2});
    } else if (sy === 0) {
      if (!palaceOnEast) {
        drawHorizontalBridge(northIsl!.x1 + 1, W - 1, by);
        reservedRects.push({x0: northIsl!.x1 - 1, y0: by - 1, x1: northIsl!.x1, y1: by + 2});
      } else {
        drawHorizontalBridge(palX + 11, W - 1, by);
        set(palX + 10, by, 0xb2, false);
        set(palX + 10, by + 1, 0xb2, false);
      }
    } else {
      drawHorizontalBridge(seIsl!.x1 + 1, W - 1, by);
      reservedRects.push({x0: seIsl!.x1 - 1, y0: by - 1, x1: seIsl!.x1, y1: by + 2});
    }
    addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (sy << 4) | 1, newType: 'edge:right'});
    keyNodes.push({x: W - 2, y: by});
  }

  // 5. Partition house doors across islands & stamp houses!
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

  const setFlowerIfClear = (x: number, y: number, tile: number, isl: IslandRect) => {
    if (y > isl.y1 - 1 || x <= isl.x0 || x >= isl.x1) return;
    if (overlapsReserved(x, y, x, y)) return;
    if (!blocked[y * W + x] && grid[y * W + x] === 0xb2) {
      set(x, y, tile, true);
    }
  };

  const placeFlowersBelow = (
    x0: number,
    x1: number,
    fy: number,
    doors: Array<{dgx: number; dgy: number}>,
    isl: IslandRect,
  ) => {
    for (let x = x0; x <= x1; x++) {
      if (doors.some(d => d.dgx === x)) continue;
      setFlowerIfClear(x, fy, 0x5b, isl);
    }
  };

  // Build island descriptors for door distribution
  interface IslandSlot {
    isl: IslandRect;
    isNorth: boolean;
    isFlank: boolean; // tall 7-wide flanking island in centered_palace
    maxDoors: number;
    doors: ProceduralDoorSpec[];
    hasShed?: boolean;
    shedDoor?: ProceduralDoorSpec;
  }

  const slots: IslandSlot[] = topology === 'centered_palace'
    ? [
        {isl: westIsl!, isNorth: false, isFlank: true, maxDoors: 2, doors: []},
        {isl: centerIsl!, isNorth: false, isFlank: false, maxDoors: 2, doors: []},
        {isl: eastIsl!, isNorth: false, isFlank: true, maxDoors: 2, doors: []},
      ]
    : [
        {isl: northIsl!, isNorth: true, isFlank: false, maxDoors: 3, doors: []},
        {isl: swIsl!, isNorth: false, isFlank: false, maxDoors: 3, doors: []},
        {isl: seIsl!, isNorth: false, isFlank: false, maxDoors: 3, doors: []},
      ];

  // Handle explicit shedCount (0 or 1)
  const shuffledDoors = random.shuffle([...houseDoorSpecs]);
  const wantShed = shedCount != null && shedCount > 0 && shuffledDoors.length >= 2;
  if (wantShed) {
    const explicitIdx = shuffledDoors.findIndex(d => d.isShed);
    const shedIdx = explicitIdx >= 0 ? explicitIdx : shuffledDoors.findIndex(d => !d.signTile);
    const shedDoor = shedIdx >= 0 ? shuffledDoors.splice(shedIdx, 1)[0] : shuffledDoors.pop()!;
    const hostDoor = shuffledDoors.pop()!;
    const shedEligible = slots.filter(s => !s.isFlank && (s.isl.x1 - s.isl.x0 - 2) >= 8 && s.maxDoors >= 2);
    if (shedEligible.length > 0) {
      const target = random.pick(shedEligible);
      target.hasShed = true;
      target.shedDoor = shedDoor;
      target.doors.push(hostDoor);
    } else if (shedDoor.isShed) {
      // Retry with a topology/island sizing that can fit the required shed!
      return undefined;
    } else {
      shuffledDoors.push(hostDoor, shedDoor);
    }
  }

  // Give each empty island at least 1 door first, then distribute remaining
  const emptyOrder = random.shuffle(slots.filter(s => s.doors.length === 0));
  for (const s of emptyOrder) {
    if (shuffledDoors.length > 0) s.doors.push(shuffledDoors.shift()!);
  }
  while (shuffledDoors.length > 0) {
    const cands = slots.filter(s => {
      const used = s.doors.length + (s.hasShed ? 1 : 0);
      return used < s.maxDoors && !s.hasShed;
    });
    if (cands.length === 0) return undefined;
    random.pick(cands).doors.push(shuffledDoors.shift()!);
  }

  // Track north bridge/causeway/isthmus landing columns on south islands
  const landingColsFor = (isl: IslandRect): {x0: number; x1: number} | undefined => {
    if (topology === 'centered_palace') {
      if (isl === centerIsl) return {x0: palCausewayX - 1, x1: palCausewayX + 2};
      return undefined;
    }
    if (isl === northIsl) return undefined;
    const southUnderNorth = palaceOnEast ? swIsl! : seIsl!;
    if (isl === southUnderNorth) {
      return topology === 'land_connected'
        ? {x0: isthmusX0, x1: isthmusX1}
        : {x0: vBridgeX, x1: vBridgeX + vBridgeTotalW - 1};
    }
    return {x0: palCausewayX - 1, x1: palCausewayX + 2};
  };
  const hitsNorthLanding = (isl: IslandRect, x0: number, x1: number): boolean => {
    const land = landingColsFor(isl);
    if (!land) return false;
    return x0 <= land.x1 && x1 >= land.x0;
  };

  let gabledUsed = false;

  for (const slot of slots) {
    const {isl, isNorth, isFlank, doors} = slot;
    if (doors.length === 0 && !slot.hasShed) continue;

    const innerX0 = isl.x0 + 1;
    // Leave >= 2 walkable tiles ($b3 shadow + $d6 shore) between house right wall and canal/water edge!
    const innerX1 = isFlank ? isl.x1 - 1 : isl.x1 - 2;
    const innerW = innerX1 - innerX0 + 1;

    // Leave >= 1 full unobstructed grass row below north edge/landing (minTopY = isl.y0 + 2)
    // and >= 1 full clear grass row above vertical bridge $91 caps on northIsl!
    const maxBotY = isNorth
      ? isl.y1 - 2
      : Math.min(isl.y1 - 4, 23);
    const minTopY = isl.y0 + 2;

    // Case 0: Host + Wooden Shed (when shedCount > 0)
    if (slot.hasShed && slot.shedDoor && doors.length >= 1) {
      const hostW = Math.min(6, Math.max(5, innerW - 3));
      const host = drawProceduralHouse({
        style: random.pick(['red', 'green'] as const),
        w: hostW,
        roofRows: 2,
        doors: [doors[0]],
        leftShadowed: false,
        stoneFoundation: random.next() < 0.35,
        distressed: random.next() < 0.35,
        random,
      });
      const shed = drawProceduralShed(slot.shedDoor);
      const totalW = host.w + shed.w;
      const px = innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2);
      const hostY = Math.max(minTopY, maxBotY - host.h + 1);
      const shedMinY = (isNorth && topExits.length > 0) ? isl.y0 + 2 : isl.y0 + 1;
      const shedY = Math.max(shedMinY, hostY + host.h - shed.h - 1);

      const pHost = stampIslandHouse(host, px, hostY, true);
      const fx = px + totalW;
      const shedTopTile = grid[shedY * W + fx];
      const useFlushFence = fx <= innerX1 && !blocked[shedY * W + fx] &&
        (shedTopTile === 0xb2 || shedTopTile === 0xd5) &&
        !overlapsReserved(fx, shedY, fx, hostY + host.h);
      stampIslandHouse(shed, px + host.w, shedY, !useFlushFence);

      if (useFlushFence) {
        for (let fy = Math.max(isl.y0 + 1, shedY); fy <= Math.min(isl.y1 - 1, hostY + host.h); fy++) {
          if (blocked[fy * W + fx] || overlapsReserved(fx, fy, fx, fy)) continue;
          const isShedWallRow = fy >= shedY + 3 && fy <= shedY + 5;
          set(fx, fy, isShedWallRow ? 0x7f : 0x3d, true);
        }
      }
      placeFlowersBelow(px, px + host.w - 1, hostY + host.h, pHost, isl);
      continue;
    }

    // Case 1: Tall flanking islands in centered_palace (innerW = 5, tall y0..27)
    if (isFlank) {
      if (doors.length === 1) {
        const useGabled = !gabledUsed && random.next() < 0.7;
        if (useGabled) {
          gabledUsed = true;
          const gabled = drawProceduralHouse({
            style: 'gabled',
            w: 4,
            doors: [doors[0]],
            leftShadowed: false,
            distressed: random.next() < 0.35,
            random,
          });
          const px = innerX0;
          const py = Math.max(minTopY, Math.min(22 - gabled.h + 1, random.pick([13, 14, 15])));
          const placed = stampIslandHouse(gabled, px, py, true);
          if (random.next() < 0.65) placeFlowersBelow(px, px + gabled.w - 1, py + gabled.h, placed, isl);
        } else {
          const house = drawProceduralHouse({
            style: random.pick(['red', 'green'] as const),
            w: 5,
            roofRows: 2,
            doors: [doors[0]],
            leftShadowed: false,
            stoneFoundation: random.next() < 0.35,
            distressed: random.next() < 0.35,
            random,
          });
          const py = Math.max(minTopY, random.pick([15, 16, 17]));
          const placed = stampIslandHouse(house, innerX0, py, true);
          if (random.next() < 0.65) placeFlowersBelow(innerX0, innerX0 + house.w - 1, py + house.h, placed, isl);
        }
      } else {
        // 2 doors stacked vertically on a tall flank island!
        // Only use 8-tall gabled on top when isl.y0 <= 6 so >= 1 full grass row stays clear above roof!
        const topGabled = !gabledUsed && isl.y0 <= 6 && random.next() < 0.75;
        const topHouse = topGabled
          ? drawProceduralHouse({
              style: 'gabled',
              w: 4,
              doors: [doors[0]],
              leftShadowed: false,
              distressed: random.next() < 0.35,
              random,
            })
          : drawProceduralHouse({
              style: random.pick(['red', 'green'] as const),
              w: 5,
              roofRows: 2,
              doors: [doors[0]],
              leftShadowed: false,
              stoneFoundation: random.next() < 0.35,
              random,
            });
        if (topGabled) gabledUsed = true;
        const topX = innerX0;
        const topY = Math.max(minTopY, isl.y0 <= 6 ? 7 : minTopY);
        const pTop = stampIslandHouse(topHouse, topX, topY, true);
        if (topY + topHouse.h <= 15) {
          placeFlowersBelow(topX, topX + topHouse.w - 1, topY + topHouse.h, pTop, isl);
        }

        const botHouse = drawProceduralHouse({
          style: random.pick(['red', 'green'] as const),
          w: 5,
          roofRows: 2,
          doors: [doors[1]],
          leftShadowed: false,
          distressed: random.next() < 0.35,
          random,
        });
        const botY = Math.max(topY + topHouse.h + (topGabled || isl.y0 >= 8 ? 1 : 2), 17);
        const pBot = stampIslandHouse(botHouse, innerX0, botY, true);
        if (botY + botHouse.h <= 23) {
          placeFlowersBelow(innerX0, innerX0 + botHouse.w - 1, botY + botHouse.h, pBot, isl);
        }
      }
      continue;
    }

    // Case 2: Standard wide islands (northIsl, swIsl, seIsl, centerIsl)
    if (doors.length === 1) {
      let placedSingle = false;
      const canStandaloneGabled = !isNorth && isl.y0 <= 16;
      if (canStandaloneGabled && !gabledUsed && random.next() < 0.65) {
        const gabled = drawProceduralHouse({
          style: 'gabled',
          w: 4,
          doors: [doors[0]],
          leftShadowed: false,
          distressed: random.next() < 0.35,
          random,
        });
        const gy = Math.max(minTopY, Math.min(24 - gabled.h + 1, maxBotY - gabled.h + 1));
        const gxCands: number[] = [];
        for (let px = innerX0; px + gabled.w <= innerX1 + 1; px++) {
          if (gy + gabled.h - 1 > isl.y1 - 2) continue;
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
        const hw = Math.min(7, Math.max(5, Math.min(innerW, random.pick([5, 6, 7]))));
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
        for (let px = innerX0; px + house.w <= innerX1 + 1; px++) {
          if (!overlapsReserved(px, py, px + house.w - 1, py + house.h - 1)) xCands.push(px);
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
      const canPairGabled = !isNorth && !gabledUsed && innerW >= 9;
      const canPairTwo = innerW >= 10;
      let placedPair = false;

      // 2a. Attached Host + Gabled Cottage (staggered by 1 row!)
      if (canPairGabled && random.next() < 0.85) {
        const leftW = Math.min(6, Math.max(5, innerW - 4));
        const totalW = leftW + 4;
        const pxCands: number[] = [];
        for (let candPx = innerX0; candPx + totalW <= innerX1 + 1; candPx++) {
          if (!hitsNorthLanding(isl, candPx + leftW, candPx + totalW - 1)) pxCands.push(candPx);
        }
        if (pxCands.length > 0) {
          const px = random.pick(pxCands);
          const gabledX0 = px + leftW;
          // Vanilla Portoa SE style (host protrudes 1 row south, gabled leftShadowed) when isl.y0 <= 15,
          // OR Leaf SW style (gabled protrudes 1 row south, unshadowed + bent $5c/$5b flowers)!
          const hostProtrudesSouth = isl.y0 <= 15 && random.next() < 0.55;
          const host = drawProceduralHouse({
            style: random.pick(['red', 'green'] as const),
            w: leftW,
            roofRows: 2,
            doors: [doors[0]],
            leftShadowed: false,
            stoneFoundation: random.next() < 0.4,
            random,
          });
          const gabled = drawProceduralHouse({
            style: 'gabled',
            w: 4,
            doors: [doors[1]],
            leftShadowed: hostProtrudesSouth,
            distressed: random.next() < 0.35,
            random,
          });
          const hostBot = hostProtrudesSouth ? 25 : 23;
          const gabledBot = 24;
          const hostY = hostBot - host.h + 1;
          const gabledY = gabledBot - gabled.h + 1;

          if (hostY >= minTopY && gabledY >= minTopY &&
              !overlapsReserved(px, hostY, px + leftW - 1, hostBot) &&
              !overlapsReserved(gabledX0, gabledY, gabledX0 + 3, gabledBot)) {
            gabledUsed = true;
            const p1 = stampIslandHouse(host, px, hostY, hostProtrudesSouth);
            const p2 = stampIslandHouse(gabled, gabledX0, gabledY, true);
            if (hostProtrudesSouth) {
              if (random.next() < 0.6) placeFlowersBelow(px, px + host.w - 1, hostY + host.h, p1, isl);
            } else {
              // Bent $5c/$5b flowerbed wrapping around protruding gabled house!
              const hBotF = hostY + host.h;
              const gBotF = gabledY + gabled.h;
              for (let x = px; x < px + host.w - 1; x++) {
                if (!p1.some(d => d.dgx === x)) setFlowerIfClear(x, hBotF, 0x5b, isl);
              }
              if (!p1.some(d => d.dgx === px + host.w - 1)) {
                setFlowerIfClear(px + host.w - 1, hBotF, 0x5c, isl);
              }
              for (let x = px + host.w - 1; x < px + totalW; x++) {
                if (!p2.some(d => d.dgx === x)) setFlowerIfClear(x, gBotF, 0x5b, isl);
              }
            }
            placedPair = true;
          }
        }
      }

      // 2b. Attached pair of red/green houses — strongly prefer vertically staggered (~82%),
      // including occasional 2-row offset (like vanilla Portoa NE)!
      if (!placedPair && canPairTwo && random.next() < 0.8) {
        const w1 = Math.min(6, Math.floor(innerW / 2));
        const w2 = Math.min(6, innerW - w1);
        const totalW = w1 + w2;
        const px = innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2);

        // Decide stagger:
        // dir = +2 -> right sits 2 rows lower (vanilla Portoa NE: $5b under h1, unshadowed left wall on h2)
        // dir = +1 -> right protrudes 1 row south (h1 higher, bent $5c/$5b flowerbed)
        // dir = -1 -> left protrudes 1 row south (h2 higher, h2 leftShadowed: true!)
        // dir =  0 -> flush
        const stRoll = random.next();
        let staggerDir = stRoll < 0.28 ? 2 : stRoll < 0.56 ? 1 : stRoll < 0.82 ? -1 : 0;
        const baseY = Math.max(minTopY, maxBotY - 6 + 1);
        const maxLoBot = isNorth ? maxBotY : Math.min(isl.y1 - 2, 25);

        let y1 = baseY;
        let y2 = baseY;
        if (staggerDir === 2) {
          const candY1 = Math.max(minTopY, baseY - 1);
          const candY2 = candY1 + 2;
          if (candY2 + 5 <= maxLoBot &&
              !overlapsReserved(px, candY1, px + w1 - 1, candY1 + 5) &&
              !overlapsReserved(px + w1, candY2, px + totalW - 1, candY2 + 5)) {
            y1 = candY1;
            y2 = candY2;
          } else {
            staggerDir = 1;
          }
        }
        if (staggerDir === 1 || staggerDir === -1) {
          const hiY = baseY - 1 >= minTopY ? baseY - 1 : minTopY;
          const loY = hiY + 1;
          if (loY + 5 > maxLoBot) {
            staggerDir = 0;
          } else {
            if (staggerDir === 1 && !isNorth && hiY < isl.y0 + 2 && hitsNorthLanding(isl, px, px + w1 - 1)) {
              staggerDir = hitsNorthLanding(isl, px + w1, px + totalW - 1) ? 0 : -1;
            } else if (staggerDir === -1 && !isNorth && hiY < isl.y0 + 2 && hitsNorthLanding(isl, px + w1, px + totalW - 1)) {
              staggerDir = hitsNorthLanding(isl, px, px + w1 - 1) ? 0 : 1;
            }
            y1 = staggerDir === 1 ? hiY : staggerDir === -1 ? loY : baseY;
            y2 = staggerDir === -1 ? hiY : staggerDir === 1 ? loY : baseY;
          }
        }

        const s1 = random.pick(['red', 'green'] as const);
        const s2 = random.next() < 0.55 ? (s1 === 'red' ? 'green' : 'red') : s1;
        const h1 = drawProceduralHouse({
          style: s1,
          w: w1,
          roofRows: 2,
          doors: [doors[0]],
          leftShadowed: false,
          stoneFoundation: random.next() < 0.45,
          random,
        });
        const h2 = drawProceduralHouse({
          style: s2,
          w: w2,
          roofRows: 2,
          doors: [doors[1]],
          leftShadowed: staggerDir === -1,
          distressed: random.next() < 0.4,
          random,
        });

        if (!overlapsReserved(px, y1, px + w1 - 1, y1 + h1.h - 1) &&
            !overlapsReserved(px + w1, y2, px + totalW - 1, y2 + h2.h - 1)) {
          const p1 = stampIslandHouse(h1, px, y1, staggerDir === -1);
          const p2 = stampIslandHouse(h2, px + w1, y2, true);
          if (staggerDir === 2) {
            // 2-row offset (vanilla Portoa NE): straight $5b flowerbed under left house,
            // unshadowed left wall on protruding right house!
            placeFlowersBelow(px, px + w1 - 1, y1 + h1.h, p1, isl);
            if (random.next() < 0.4) {
              placeFlowersBelow(px + w1, px + totalW - 1, y2 + h2.h, p2, isl);
            }
          } else if (staggerDir === 1) {
            // Right house protrudes 1 row south -> bent $5c/$5b flowerbed!
            const f1Y = y1 + h1.h;
            const f2Y = y2 + h2.h;
            for (let x = px; x < px + w1 - 1; x++) {
              if (!p1.some(d => d.dgx === x)) setFlowerIfClear(x, f1Y, 0x5b, isl);
            }
            if (!p1.some(d => d.dgx === px + w1 - 1)) {
              setFlowerIfClear(px + w1 - 1, f1Y, 0x5c, isl);
            }
            for (let x = px + w1 - 1; x < px + totalW; x++) {
              if (!p2.some(d => d.dgx === x)) setFlowerIfClear(x, f2Y, 0x5b, isl);
            }
          } else if (staggerDir === -1) {
            // Left house protrudes 1 row south -> h2 leftShadowed + $b3 on protruding row
            placeFlowersBelow(px, px + w1 - 1, y1 + h1.h, p1, isl);
            if (random.next() < 0.5) {
              placeFlowersBelow(px + w1 + 1, px + totalW - 1, y2 + h2.h, p2, isl);
            }
          } else {
            placeFlowersBelow(px, px + totalW - 1, y1 + h1.h, [...p1, ...p2], isl);
          }
          placedPair = true;
        }
      }

      // 2c. Fallback: Single wide double-door house (5..8 tiles wide)
      if (!placedPair) {
        const hw = Math.min(8, Math.max(5, Math.min(innerW, 7)));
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
      // 3 doors on one island: 5..7-wide double-door house + 4-wide gabled (or 5-wide single)
      const useGabled = innerW >= 9 && !isNorth && !hitsNorthLanding(isl, innerX0 + Math.min(7, innerW - 4), innerX0 + innerW - 1);
      const w1 = useGabled ? Math.max(5, Math.min(7, innerW - 4)) : Math.max(5, Math.min(7, innerW - 5));
      const h1 = drawProceduralHouse({
        style: 'red',
        w: w1,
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
      if (useGabled) gabledUsed = true;
      const totalW = h1.w + h2.w;
      const px = Math.max(innerX0, innerX0 + Math.floor(Math.max(0, innerW - totalW) / 2));
      const y2 = useGabled ? Math.max(minTopY, 24 - h2.h + 1) : Math.max(minTopY, maxBotY - h2.h + 1);
      const y1 = Math.max(minTopY, y2 + h2.h - h1.h - 1);
      const p1 = stampIslandHouse(h1, px, y1, false);
      const p2 = stampIslandHouse(h2, px + h1.w, y2, true);
      if (y1 + h1.h === y2 + h2.h - 1) {
        const f1Y = y1 + h1.h;
        for (let x = px; x < px + h1.w - 1; x++) {
          if (!p1.some(d => d.dgx === x)) setFlowerIfClear(x, f1Y, 0x5b, isl);
        }
        if (!p1.some(d => d.dgx === px + h1.w - 1)) {
          setFlowerIfClear(px + h1.w - 1, f1Y, 0x5c, isl);
        }
        for (let x = px + h1.w - 1; x < px + totalW; x++) {
          if (!p2.some(d => d.dgx === x)) setFlowerIfClear(x, y2 + h2.h, 0x5b, isl);
        }
      }
    }
  }

  // 6. Authentic Portoa Shoreline Trim (fences $3d, flower hedge $5c/$5d, bordered meadows $bd..$c2, well $3c)
  // 6a. West flower hedge ($5c/$5d) along westmost south island rim (like vanilla Portoa!)
  const westRimIsl = topology === 'centered_palace' ? westIsl! : swIsl!;
  if (random.next() < 0.75) {
    const hedgeX = westRimIsl.x0;
    const startY = topology === 'centered_palace' ? Math.max(westRimIsl.y0 + 1, 15) : westRimIsl.y0;
    const stopY = leftExits.length > 0 ? 23 : westRimIsl.y1 - 1;
    let runStart = -1;
    for (let y = startY; y <= stopY; y++) {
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
  if (topology === 'centered_palace') {
    if (random.next() < 0.8) addRimFences(centerIsl!, true);
    if (random.next() < 0.7) addRimFences(westIsl!, false);
    if (random.next() < 0.7) addRimFences(eastIsl!, false);
  } else {
    addRimFences(northIsl!, false);
    if (random.next() < 0.75) addRimFences(seIsl!, true);
    if (random.next() < 0.5) addRimFences(swIsl!, true);
  }

  // 6c. Portoa well ($3c + $c2) inside a cozy bordered meadow ($be/$bd/$bf/$c0/$c1)
  const wellCandidates = topology === 'centered_palace'
    ? [centerIsl!, westIsl!, eastIsl!]
    : [swIsl!, seIsl!];
  const wellIsland = random.pick(wellCandidates);
  const wellCands: Array<{x: number; y: number}> = [];
  for (let y = wellIsland.y0 + 4; y <= wellIsland.y1 - 2; y++) {
    for (let x = wellIsland.x0 + 2; x <= wellIsland.x1 - 2; x++) {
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
