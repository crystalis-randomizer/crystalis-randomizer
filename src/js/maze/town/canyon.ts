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
import {
  drawProceduralHouse,
  drawProceduralShed,
  MEADOW_STAMPS,
  ROOF_OR_CHIMNEY_TILES,
  verifyTownConnectivity,
} from './house';
import {DrawnHouse, ProceduralDoorSpec, TownBuildParams, TownBuildResult} from './types';

export interface CanyonBuildOptions extends TownBuildParams {
  isZombie: boolean;
  caveExit?: {origPos: Pos; origType: ConnectionType};
  fortressExit?: {origPos: Pos; origType: ConnectionType};
}

/** Bordered meadow well (3x3, from vanilla Shyron / Amazones). */
const STAMP_MEADOW_WELL: readonly (readonly number[])[] = [
  [0xbe, 0xbd, 0xbf],
  [0xbd, 0x3c, 0xc2],
  [0xc0, 0xbd, 0xc1],
];

/** Smooth rounded west-wall rocky cave promontory (from vanilla Zombie Town rows 34..40, cols 0..7). */
const STAMP_ZOMBIE_CAVE_WEST: readonly (readonly number[])[] = [
  [0x63, 0x6d, 0x61, 0x61, 0x61, 0x61, 0xbb, 0xb2],
  [0x63, 0x63, 0x62, 0x62, 0x62, 0x63, 0x6d, 0xbb],
  [0x69, 0x69, 0x69, 0x68, 0x68, 0x62, 0x63, 0x6b],
  [0x69, 0x67, 0x67, 0x66, 0x66, 0x68, 0x63, 0x6b],
  [0x69, 0x67, 0x00, 0x00, 0x66, 0x68, 0x63, 0x6b],
  [0x63, 0x67, 0xd2, 0xd2, 0x66, 0x62, 0x63, 0x6b],
  [0x69, 0x6b, 0xb2, 0xb2, 0xba, 0x64, 0x65, 0xb9],
];

/** Smooth rounded east-wall rocky cave promontory (mirrored counterpart, cols 8..15). */
const STAMP_ZOMBIE_CAVE_EAST: readonly (readonly number[])[] = [
  [0xb2, 0xbc, 0x60, 0x60, 0x60, 0x60, 0x6c, 0x62],
  [0xbc, 0x6c, 0x62, 0x63, 0x63, 0x63, 0x62, 0x62],
  [0x6a, 0x62, 0x63, 0x69, 0x69, 0x68, 0x68, 0x68],
  [0x6a, 0x62, 0x69, 0x67, 0x67, 0x66, 0x66, 0x68],
  [0x6a, 0x62, 0x69, 0x67, 0x00, 0x00, 0x66, 0x68],
  [0x6a, 0x62, 0x63, 0x67, 0xd2, 0xd2, 0x66, 0x62],
  [0xba, 0x64, 0x65, 0xb9, 0xb2, 0xb2, 0x6a, 0x68],
];

interface PlacedHouseRect {
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'west' | 'east';
  hasWalkBehindTop: boolean;
  hasShed?: boolean;
}

/**
 * Procedural Vertical Canyon / Temple Town generator for Shyron (0x8c) and Zombie Town (0x65),
 * 1x3 screens (16x45 metatiles).
 *
 * Features:
 * - Pixel-accurate elevated Temple / Sabera Palace plateau (rows 0..15) with randomized staircase
 *   and Zombie Town overhanging rocky cliffs ($a5..$a8).
 * - Organic canyon wall insets ($6e/$6f convex + $6c/$6d concave corners) so the canyon isn't a box.
 * - Exact mountain-to-house seam grammar: $66/$67 dark-edged cliff flush against houses,
 *   mandatory $68/$69 transition tiles at the bottom of houses, and $6a/$6b grass-edged cliffs.
 * - Zero cramped 1-tile house gaps (houses are always >= 2 tiles apart), natural vertical stagger,
 *   walk-behind roofs kept well clear of stair landings, Shyron double-door house, wells, $3d fences,
 *   and Zombie Town ruined houses, gravestones ($7d/$7e), and smooth rocky cave promontory.
 */
export function buildProceduralCanyon(opts: CanyonBuildOptions): TownBuildResult | undefined {
  const {W, H, isZombie, edgeExits, doorSpecs, isWalkable, random} = opts;
  if (W < 16 || H < 45) return undefined;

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
    if (!list) { list = []; screenExits.set(pos, list); }
    list.push(ex);
  };

  // Extract optional fortress & cave exits (whether passed explicitly or inside doorSpecs)
  const fortressSpec = opts.fortressExit ?? doorSpecs.find(d => d.origType === 'fortress');
  const caveSpec = opts.caveExit ?? doorSpecs.find(d => d.origType === 'cave');
  const houseDoors = doorSpecs.filter(d => d.origType !== 'fortress' && d.origType !== 'cave');

  const bottomExits = edgeExits.filter(e => e.origType === 'edge:bottom');
  const leftExits = edgeExits.filter(e => e.origType === 'edge:left');
  const rightExits = edgeExits.filter(e => e.origType === 'edge:right');
  const topExits = edgeExits.filter(e => e.origType === 'edge:top');

  const keyNodes: Array<{x: number; y: number}> = [];

  // =========================================================================
  // 1. Upper Temple / Sabera Palace Plateau & Staircase (Rows 0..16)
  // =========================================================================
  for (let y = 0; y <= 4; y++) {
    set(0, y, y < 3 ? 0x69 : 0x63, true);
    set(1, y, y < 4 ? 0x67 : 0x69, true); // Row 4 = mandatory $69 transition!
    set(W - 2, y, y < 4 ? 0x66 : 0x68, true); // Row 4 = mandatory $68 transition!
    set(W - 1, y, y < 3 ? 0x68 : 0x62, true);
    for (let x = 2; x <= W - 3; x++) set(x, y, 0x40, true);
    // Twin fluted temple columns (matching vanilla Shyron & Zombie Town!)
    set(3, y, 0x42, true); set(4, y, 0x41, true);
    set(W - 4, y, 0x42, true); set(W - 3, y, 0x41, true);
  }
  // Temple / Palace doorway at cols 6..9, rows 2..4
  set(6, 2, 0x44, true); set(7, 2, 0x45, true); set(8, 2, 0x46, true); set(9, 2, 0x47, true);
  set(6, 3, 0x48, true); set(7, 3, 0x01, true); set(8, 3, 0x01, true); set(9, 3, 0x49, true);
  set(6, 4, 0x4b, true); set(7, 4, 0x02, false); set(8, 4, 0x02, false); set(9, 4, 0x4c, true);

  if (fortressSpec) {
    addScreenExit(0x00, cave(0x47, 'fortress'));
    placedExits.push({
      origPos: fortressSpec.origPos,
      origType: fortressSpec.origType,
      newPos: 0x00,
      newType: 'fortress',
      newDoorTile: 0x47,
    });
  }

  // Upper courtyard (rows 5..7)
  set(0, 5, 0x69, true); set(1, 5, 0x6b, true);
  set(W - 2, 5, 0x6a, true); set(W - 1, 5, 0x68, true);
  set(3, 5, 0x43, true); set(4, 5, 0xb3, false);
  set(W - 4, 5, 0x43, true); set(W - 3, 5, 0xb3, false);

  set(0, 6, 0x63, true); set(1, 6, 0x6b, true);
  set(W - 2, 6, 0x6a, true); set(W - 1, 6, 0x62, true);

  // Curved courtyard corners on row 7
  set(0, 7, 0x63, true); set(1, 7, 0x6d, true); set(2, 7, 0xbb, false);
  set(W - 3, 7, 0xbc, false); set(W - 2, 7, 0x6c, true); set(W - 1, 7, 0x62, true);

  // Randomize staircase x-position cleanly inside [5..9]
  const stairX = 5 + random.nextInt(5);
  keyNodes.push({x: 7, y: 5});
  keyNodes.push({x: stairX, y: 16});

  // Plateau cliff (rows 8..14) + staircase
  for (let x = 0; x < W; x++) {
    if (x <= 1) {
      set(x, 8, 0x63, true);
    } else if (x === 2) {
      set(x, 8, 0x6d, true);
    } else if (x === W - 3) {
      set(x, 8, 0x6c, true);
    } else if (x >= W - 2) {
      set(x, 8, 0x62, true);
    } else if (x < stairX - 1) {
      set(x, 8, 0x61, true);
    } else if (x > stairX + 2) {
      set(x, 8, 0x60, true);
    }

    for (let y = 9; y <= 13; y++) {
      if (x < stairX - 1) {
        const isRailAdj = x === stairX - 2;
        const tile = isRailAdj ? (y === 13 ? 0x67 : 0x69) : (y === 13 && x >= 2 ? 0x69 : 0x63);
        set(x, y, tile, true);
      } else if (x > stairX + 2) {
        const isRailAdj = x === stairX + 3;
        const tile = isRailAdj ? 0x66 : (y === 13 && x <= W - 3 ? 0x68 : 0x62);
        set(x, y, tile, true);
      }
    }

    // Row 14: clean horizontal dark cliff base ($67 west, $66 east)
    if (x === 0) set(x, 14, 0x69, true);
    else if (x < stairX - 1) set(x, 14, 0x67, true);
    else if (x === W - 1) set(x, 14, 0x68, true);
    else if (x > stairX + 2) set(x, 14, 0x66, true);
  }

  // Staircase tiles (rows 8..15)
  for (let y = 8; y <= 15; y++) {
    set(stairX - 1, y, y === 8 ? 0x91 : (y === 15 ? (isZombie ? 0x78 : 0x4f) : 0x90), true);
    set(stairX, y, y === 8 ? 0xb2 : 0xb8, false);
    set(stairX + 1, y, y === 8 ? 0xb2 : 0xb7, false);
    set(stairX + 2, y, y === 8 ? 0x91 : (y === 15 ? 0x78 : 0x90), true);
  }

  // Row 15..16: Zombie Town overhanging rocky cliffs ($a5..$a8) vs Shyron open grass terrace
  if (isZombie) {
    set(0, 15, 0x69, true); set(1, 15, 0x67, true);
    set(W - 2, 15, 0x66, true); set(W - 1, 15, 0x68, true);
    for (let x = 2; x < stairX - 1; x++) {
      set(x, 15, x === 2 ? 0xa8 : 0xa5, true);
    }
    for (let x = stairX + 3; x <= W - 3; x++) {
      set(x, 15, x === W - 3 ? 0xa7 : 0xa6, true);
    }
    // Row 16 rocky corner overhangs
    set(0, 16, 0x69, true); set(1, 16, 0xa8, true); set(2, 16, 0xb9, false);
    set(W - 3, 16, 0xba, false); set(W - 2, 16, 0xa7, true); set(W - 1, 16, 0x68, true);
  } else {
    // Shyron opens cleanly at row 15 with west/east cliff edges on cols 0 and W-1
    set(0, 15, 0x6b, true);
    set(W - 1, 15, 0x6a, true);
  }

  // =========================================================================
  // 2. Plan Organic Canyon Wall Width Profile (leftW[y], rightW[y] in {1, 2, 3})
  //    Using organic mountain insets ($6e/$6f + $6c/$6d) and projecting E/W exit shoulders!
  // =========================================================================
  const leftW = new Uint8Array(H).fill(1);
  const rightW = new Uint8Array(H).fill(1);
  const caveOnEast = Boolean(caveSpec) && random.next() < 0.5;
  const cavePromY = 34; // rows 34..40 (screen 0x20 rows 4..10)

  // Plan E/W side exit rows up front so their projecting mountain shoulders (width 2–3)
  // are baked into leftW/rightW and kept clear of houses!
  interface SideExitPlan {
    gy: number;
    sw: 2 | 3;
  }
  const leftExitPlans: SideExitPlan[] = [];
  const rightExitPlans: SideExitPlan[] = [];
  if (leftExits.length > 0) {
    if (isZombie && caveSpec) {
      leftExitPlans.push(caveOnEast
        ? {gy: 34 + random.nextInt(2), sw: 3}
        : {gy: 27, sw: 2});
    } else {
      leftExitPlans.push({gy: 22 + random.nextInt(3), sw: 3});
    }
    if (leftExits.length > 1) {
      leftExitPlans.push({gy: isZombie && caveSpec && !caveOnEast ? 20 : 34 + random.nextInt(2), sw: 2});
    }
  }
  if (rightExits.length > 0) {
    if (isZombie && caveSpec) {
      rightExitPlans.push(!caveOnEast
        ? {gy: 34 + random.nextInt(2), sw: 3}
        : {gy: 27, sw: 2});
    } else {
      rightExitPlans.push({gy: 22 + random.nextInt(3), sw: 3});
    }
    if (rightExits.length > 1) {
      rightExitPlans.push({gy: isZombie && caveSpec && caveOnEast ? 20 : 34 + random.nextInt(2), sw: 2});
    }
  }

  if (isZombie) {
    // Zombie Town starts at width 2 at row 16 (matching overhanging cliff), then widens to 1
    // on one or both sides with organic insets!
    for (let y = 16; y < H; y++) {
      leftW[y] = 1;
      rightW[y] = 1;
    }
    // Upper west/east inset (rows 17..24 or 17..26 on one side)
    if (leftExitPlans.length === 0 && (rightExitPlans.length > 0 || random.next() < 0.5)) {
      const endY = 23 + random.nextInt(5);
      for (let y = 17; y <= endY; y++) leftW[y] = 2;
      rightW[16] = 2;
    } else if (rightExitPlans.length === 0) {
      const endY = 23 + random.nextInt(5);
      for (let y = 17; y <= endY; y++) rightW[y] = 2;
      leftW[16] = 2;
    } else {
      leftW[16] = 2;
      rightW[16] = 2;
    }
    // Lower inset leading into cave promontory (row 34..41)
    if (caveSpec) {
      if (!caveOnEast) {
        for (let y = cavePromY; y <= 41; y++) leftW[y] = 2;
        if (rightExitPlans.length === 0) {
          for (let y = 39; y <= 41; y++) rightW[y] = 2;
        }
      } else {
        for (let y = cavePromY; y <= 41; y++) rightW[y] = 2;
        if (leftExitPlans.length === 0) {
          for (let y = 39; y <= 41; y++) leftW[y] = 2;
        }
      }
    }
  } else {
    // Shyron: mostly 14-wide canyon (leftW=1, rightW=1), with 1-2 small organic mountain insets!
    const insetSide = leftExitPlans.length > 0 && rightExitPlans.length === 0
      ? 'east'
      : rightExitPlans.length > 0 && leftExitPlans.length === 0
        ? 'west'
        : (random.next() < 0.5 ? 'west' : 'east');
    const insetY0 = 21 + random.nextInt(3);
    const insetY1 = insetY0 + 3 + random.nextInt(2);
    if (insetSide === 'west' && leftExitPlans.length === 0) {
      for (let y = insetY0; y <= insetY1; y++) leftW[y] = 2;
    } else if (insetSide === 'east' && rightExitPlans.length === 0) {
      for (let y = insetY0; y <= insetY1; y++) rightW[y] = 2;
    }
  }

  // Sculpt projecting mountain shoulders (width 2 or 3) around each E/W exit pass!
  const applyExitShoulder = (arr: Uint8Array, {gy, sw}: SideExitPlan) => {
    if (sw === 3) {
      if (gy - 3 >= 17) arr[gy - 3] = Math.max(arr[gy - 3], 2);
      for (let y = Math.max(17, gy - 2); y <= Math.min(H - 5, gy + 3); y++) arr[y] = 3;
      if (gy + 4 <= H - 4) arr[gy + 4] = Math.max(arr[gy + 4], 2);
    } else {
      for (let y = Math.max(17, gy - 2); y <= Math.min(H - 4, gy + 3); y++) arr[y] = Math.max(arr[y], 2);
    }
  };
  for (const p of leftExitPlans) applyExitShoulder(leftW, p);
  for (const p of rightExitPlans) applyExitShoulder(rightW, p);

  // =========================================================================
  // 3. Build House List (Shyron: double-door + singles + optional shed; Zombie: ruined + optional shed)
  // =========================================================================
  interface HousePlan {
    house: DrawnHouse;
    shed?: DrawnHouse;
    totalW: number;
    doorCount: number;
  }
  const housePlans: HousePlan[] = [];
  const shuffledDoors = random.shuffle([...houseDoors]);
  const wantShed = Boolean(opts.shedCount && opts.shedCount > 0 && shuffledDoors.length >= 2);

  if (wantShed) {
    // Use the exact shed door when tagged, otherwise prefer an unsigned door.
    const explicitIdx = shuffledDoors.findIndex(d => d.isShed);
    const shedIdx = explicitIdx >= 0 ? explicitIdx : shuffledDoors.findIndex(d => !d.signTile);
    const shedSpec = shedIdx >= 0 ? shuffledDoors.splice(shedIdx, 1)[0] : shuffledDoors.pop()!;
    const hostSpec = shuffledDoors.shift()!;
    const host = drawProceduralHouse({
      style: isZombie ? 'red' : (random.next() < 0.25 ? 'green' : 'red'),
      w: 5,
      roofRows: 2,
      doors: [hostSpec],
      stoneFoundation: !isZombie && random.next() < 0.2,
      distressed: isZombie || random.next() < 0.35,
      ruined: isZombie,
      chimney: isZombie ? undefined : true,
      random,
    });
    const shed = drawProceduralShed(shedSpec);
    // 5-wide host + 3-wide shed + 1-wide $7f/$3d fence column = 9 tiles total
    housePlans.push({house: host, shed, totalW: host.w + shed.w + 1, doorCount: 2});
  }

  if (!isZombie) {
    // Shyron: include iconic 2-door shop house when >= 4 remaining doors (or >= 3 when no shed)!
    if (shuffledDoors.length >= (wantShed ? 3 : 4)) {
      // Prefer two signed shop doors (e.g. Armor + Tool) for the double-door house
      const signed = shuffledDoors.filter(d => d.signTile && d.signTile !== 0x37);
      let d1: ProceduralDoorSpec;
      let d2: ProceduralDoorSpec;
      if (signed.length >= 2) {
        d1 = signed[0];
        d2 = signed[1];
        shuffledDoors.splice(shuffledDoors.indexOf(d1), 1);
        shuffledDoors.splice(shuffledDoors.indexOf(d2), 1);
      } else {
        d1 = shuffledDoors.shift()!;
        d2 = shuffledDoors.shift()!;
      }
      const dbl = drawProceduralHouse({
        style: 'red',
        w: 7,
        roofRows: 2,
        doors: [d1, d2],
        distressed: false,
        chimney: true,
        random,
      });
      housePlans.push({house: dbl, totalW: dbl.w, doorCount: 2});
    }

    // Remaining doors as single-door houses (5..7 wide, at most 1 green roof)
    let greenUsed = housePlans.some(p => p.house.tiles[0] === 0xe0);
    while (shuffledDoors.length > 0) {
      const spec = shuffledDoors.shift()!;
      const isInn = spec.signTile === 0x37;
      const hw = isInn ? 7 : random.pick([5, 5, 6]);
      const useGreen = !greenUsed && random.next() < 0.25;
      if (useGreen) greenUsed = true;
      const h = drawProceduralHouse({
        style: useGreen ? 'green' : 'red',
        w: hw,
        roofRows: 2,
        doors: [spec],
        stoneFoundation: random.next() < 0.2,
        distressed: random.next() < 0.35,
        chimney: true,
        random,
      });
      housePlans.push({house: h, totalW: h.w, doorCount: 1});
    }
    random.shuffle(housePlans);
  } else {
    // Zombie Town: enterable ruined houses + decorative boarded-up ruined houses (total >= 3)
    while (shuffledDoors.length > 0) {
      const spec = shuffledDoors.shift()!;
      const hw = random.pick([5, 6]);
      const h = drawProceduralHouse({
        style: 'red',
        w: hw,
        roofRows: 2,
        doors: [spec],
        distressed: true,
        ruined: true,
        random,
      });
      housePlans.push({house: h, totalW: h.w, doorCount: 1});
    }
    while (housePlans.length < 3) {
      const hw = random.pick([5, 6]);
      const h = drawProceduralHouse({
        style: 'red',
        w: hw,
        roofRows: 2,
        doors: [],
        distressed: true,
        ruined: true,
        random,
      });
      housePlans.push({house: h, totalW: h.w, doorCount: 0});
    }
    random.shuffle(housePlans);
  }

  // =========================================================================
  // 4. Place Houses Against (or 1–2 Tiles Offset From) West & East Canyon Walls
  //    Invariants:
  //      - Walk-behind roofs kept well clear of stair landings (y >= 17, never under stairX-1..stairX+2 at y=16..17).
  //      - Houses on opposite sides have gap >= 2 (NEVER 1-tile gap!).
  //      - Houses on the same side have >= 2 rows of vertical yard between them.
  //      - Screen door count <= 3 per screen (0x10 and 0x20).
  //      - Keep E/W exit passes & projecting mountain shoulders completely clear of houses.
  // =========================================================================
  const placedHouses: PlacedHouseRect[] = [];
  const allDoorNodes: Array<{x: number; y: number}> = [];
  const maxHouseBotY = caveSpec ? cavePromY - 2 : H - 6;

  const overlapsExitShoulder = (side: 'west' | 'east', y0: number, y1: number): boolean => {
    const exits = side === 'west' ? leftExitPlans : rightExitPlans;
    return exits.some(({gy, sw}) => {
      const padTop = sw === 3 ? 4 : 3;
      const padBot = sw === 3 ? 5 : 4;
      return y0 <= gy + padBot && y1 >= gy - padTop;
    });
  };

  // Clear organic insets where a flush house will actually sit so the house is flush against the canyon cliff!
  const clearInsetForHouse = (side: 'west' | 'east', y0: number, y1: number) => {
    const arr = side === 'west' ? leftW : rightW;
    const exits = side === 'west' ? leftExitPlans : rightExitPlans;
    // Keep a 1-row buffer above/below house flat so transitions don't collide with the house roof/foundation
    const r0 = Math.max(17, y0 - 1);
    const r1 = Math.min(caveSpec ? cavePromY - 1 : H - 4, y1 + 1);
    const targetW = arr[Math.min(H - 1, Math.max(17, y0))];
    for (let y = r0; y <= r1; y++) {
      if (exits.some(({gy, sw}) => y >= gy - (sw === 3 ? 3 : 2) && y <= gy + (sw === 3 ? 4 : 3))) continue;
      arr[y] = targetW;
    }
  };

  const canPlaceHouse = (
    plan: HousePlan,
    side: 'west' | 'east',
    py: number,
    wallGap: number,
  ): {ok: boolean; px: number} => {
    const {house, totalW, doorCount} = plan;
    if (py < 16 || py + house.h - 1 > maxHouseBotY) return {ok: false, px: 0};
    if (overlapsExitShoulder(side, py, py + house.h - 1)) return {ok: false, px: 0};

    const sideArr = side === 'west' ? leftW : rightW;
    const oppArr = side === 'west' ? rightW : leftW;
    let maxSideW = sideArr[py];
    if (wallGap > 0) {
      for (let y = Math.max(16, py - 1); y <= Math.min(H - 4, py + house.h); y++) {
        if (sideArr[y] > maxSideW) maxSideW = sideArr[y];
      }
    }
    const px = side === 'west' ? maxSideW + wallGap : W - maxSideW - totalW - wallGap;
    if (px < 1 || px + totalW > W - 1) return {ok: false, px};

    // Ensure at least 2 walkable tiles between the building and the opposite canyon wall on every row
    for (let y = py; y < py + house.h; y++) {
      if (side === 'west') {
        if (px + totalW > W - oppArr[y] - 2) return {ok: false, px};
      } else {
        if (px < oppArr[y] + 2) return {ok: false, px};
      }
    }

    // Never let a walk-behind roof sit directly below or overlapping the stair landing (rows 16..17)!
    if (py <= 17 && px < stairX + 3 && px + totalW > stairX - 1) {
      return {ok: false, px};
    }

    // Check screen door cap (<= 3 doors per screen)
    if (doorCount > 0) {
      const doorY = py + house.h - 1;
      const dPos = Math.floor(doorY / 15) << 4;
      if ((doorCountByScreen.get(dPos) ?? 0) + doorCount > 3) {
        return {ok: false, px};
      }
    }

    // Check spacing against all previously placed houses:
    //   - Same side: at least 2 rows of vertical clearance
    //   - Opposite side: if y-ranges overlap (including 1-row buffer), horizontal gap MUST be >= 2 (NEVER 1!)
    for (const o of placedHouses) {
      const yOverlap = py <= o.y + o.h + 1 && py + house.h + 1 >= o.y;
      if (o.side === side) {
        if (py <= o.y + o.h + 1 && py + house.h + 1 >= o.y) {
          return {ok: false, px};
        }
      } else if (yOverlap) {
        const leftEnd = side === 'west' ? px + totalW : o.x + o.w;
        const rightStart = side === 'west' ? o.x : px;
        const hGap = rightStart - leftEnd;
        // Never allow a cramped 1-tile gap (2+ tiles gives $b3 walkable shadow + clear path!)
        if (hGap < 2) return {ok: false, px};
      }
    }
    return {ok: true, px};
  };

  let nextSide: 'west' | 'east' = random.next() < 0.5 ? 'west' : 'east';
  let cursorY = isZombie ? 18 : 16;

  for (let i = 0; i < housePlans.length; i++) {
    const plan = housePlans[i];
    let placed = false;

    // Occasionally offset a house 1–2 tiles away from the mountain wall for organic depth!
    const wantsGap = !plan.shed && plan.house.w <= 6 && random.next() < 0.38;
    const gapOrder = wantsGap ? [random.pick([1, 2]), 0] : [0];

    // Build candidate y list starting at cursorY, then wrapping to fill any earlier opposite-side slot
    const yOrder: number[] = [];
    const maxPy = maxHouseBotY - plan.house.h + 1;
    for (let y = cursorY; y <= maxPy; y++) yOrder.push(y);
    for (let y = isZombie ? 18 : 16; y < cursorY; y++) yOrder.push(y);

    for (const tryY of yOrder) {
      if (placed) break;
      const sides: Array<'west' | 'east'> = plan.shed
        ? ['west', 'east']
        : [nextSide, nextSide === 'west' ? 'east' : 'west'];
      for (const side of sides) {
        if (placed) break;
        // Prefer organic 1..3 row stagger against opposite-side houses (avoid rigid same-row alignment)
        const sameYOpposite = placedHouses.some(o => o.side !== side && o.y === tryY);
        if (sameYOpposite && tryY < maxPy) continue;

        for (const wallGap of gapOrder) {
          const check = canPlaceHouse(plan, side, tryY, wallGap);
          if (!check.ok) continue;

          // Commit house placement!
          if (wallGap === 0) {
            clearInsetForHouse(side, tryY, tryY + plan.house.h - 1);
          }
          const px = check.px;

          const stampBuilding = (b: DrawnHouse, bx: number, by: number, paintShadow: boolean) => {
            for (let ry = 0; ry < b.h; ry++) {
              for (let rx = 0; rx < b.w; rx++) {
                const t = b.tiles[ry * b.w + rx];
                if (t < 0) continue;
                set(bx + rx, by + ry, t, true);
              }
            }
            if (paintShadow) {
              const sx = bx + b.w;
              for (let ry = b.shadowStartRow; ry < b.h; ry++) {
                if (b.tiles[ry * b.w + (b.w - 1)] < 0) continue;
                if (sx < W - rightW[by + ry] && !blocked[(by + ry) * W + sx]) {
                  set(sx, by + ry, 0xb3, false);
                }
              }
            }
            for (const d of b.doors) {
              const dgx = bx + d.x;
              const dgy = by + d.y;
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
            }
          };

          if (plan.shed) {
            stampBuilding(plan.house, px, tryY, false);
            const shedX = px + plan.house.w;
            stampBuilding(plan.shed, shedX, tryY, false);
            // Dedicated $7f/$3d wooden fence flush on the right side of the shed (no walkway!)
            const fx = shedX + plan.shed.w;
            set(fx, tryY + 2, 0x3d, true);
            set(fx, tryY + 3, 0x7f, true);
            set(fx, tryY + 4, 0x7f, true);
            set(fx, tryY + 5, 0x7f, true);
            if (tryY + 6 < H - 3 && !blocked[(tryY + 6) * W + fx] && grid[(tryY + 6) * W + fx] === 0xb2) {
              set(fx, tryY + 6, 0x3d, true);
            }
          } else {
            // Paint right-side $b3 shadow whenever the house is NOT flush against the east canyon wall!
            const isFlushEast = side === 'east' && wallGap === 0;
            stampBuilding(plan.house, px, tryY, !isFlushEast);
          }

          placedHouses.push({
            x: px,
            y: tryY,
            w: plan.totalW,
            h: plan.house.h,
            side,
            hasWalkBehindTop: plan.house.hasWalkBehindRoof,
            hasShed: Boolean(plan.shed),
          });
          nextSide = side === 'west' ? 'east' : 'west';
          cursorY = Math.min(maxPy, tryY + (isZombie ? 4 : random.pick([2, 3, 4])));
          placed = true;
          break;
        }
      }
    }
    if (!placed) return undefined;
  }

  // Ensure at least 1 organic mountain inset exists in an open stretch of wall (so canyon is never a plain box!)
  if (!isZombie) {
    const hasInset = leftW.slice(17, 41).some(v => v >= 2) || rightW.slice(17, 41).some(v => v >= 2);
    if (!hasInset) {
      // Find a 3..5 row vertical stretch on either wall with no adjacent house
      const sides: Array<'west' | 'east'> = random.shuffle(['west', 'east']);
      let carved = false;
      for (const side of sides) {
        if (carved) break;
        for (let y0 = 18; y0 <= 36; y0++) {
          const len = 3 + random.nextInt(2);
          const y1 = y0 + len - 1;
          const overlaps = placedHouses.some(
            h => h.side === side && h.y <= y1 + 2 && h.y + h.h - 1 >= y0 - 2,
          ) || overlapsExitShoulder(side, y0, y1);
          if (!overlaps) {
            const arr = side === 'west' ? leftW : rightW;
            for (let y = y0; y <= y1; y++) arr[y] = 2;
            carved = true;
            break;
          }
        }
      }
    }
  }

  // =========================================================================
  // 5. Render Exact West & East Canyon Walls with Seamless Transitions
  //    - $66/$67 dark-edged vertical cliff face ONLY where flush against a house!
  //    - $68/$69 MANDATORY transition tile on the bottom row of a house-to-grass interface!
  //    - $6a/$6b grass-edged vertical cliff face against grass!
  //    - $6d/$bb (west step-in), $6f/$b9 (west step-out),
  //      $bc/$6c (east step-in), $ba/$6e (east step-out) for organic insets!
  // =========================================================================
  const isHouseFlushAt = (side: 'west' | 'east', y: number): boolean => {
    const edgeX = side === 'west' ? leftW[y] : W - 1 - rightW[y];
    for (const h of placedHouses) {
      if (h.side !== side) continue;
      if (y < h.y || y >= h.y + h.h) continue;
      // Walk-behind roof crest row (row 0 of house if $e0/$e1/$e2) uses grass-edged cliff ($6a/$6b),
      // while roof slope + facade rows (ry >= 1, or ry === 0 if solid $a3) use dark-edged cliff ($66/$67)!
      const ry = y - h.y;
      if (ry === 0 && h.hasWalkBehindTop) {
        const crestTile = grid[y * W + edgeX];
        if (crestTile === 0xe0 || crestTile === 0xe1 || crestTile === 0xe2) return false;
      }
      if (side === 'west' && h.x === edgeX) return true;
      if (side === 'east' && !h.hasShed && h.x + h.w - 1 === edgeX) return true;
    }
    return false;
  };

  const wallStartY = isZombie ? 17 : 16;
  const wallEndY = H - 4; // rows 42..44 handled by bottom canyon rim / exit

  // West wall auto-tiler (supports smooth step-in / step-out for leftW in {1, 2, 3})
  for (let y = wallStartY; y <= wallEndY; y++) {
    const w = leftW[y];
    const prevW = y > wallStartY ? leftW[y - 1] : (isZombie ? 2 : 1);
    const nextW = y < wallEndY ? leftW[y + 1] : 1;
    for (let x = 0; x < w - 1; x++) set(x, y, 0x63, true);
    const ex = w - 1;

    if (nextW > w) {
      // Step INWARD (west wall widens by 1 on next row): $6d + $bb!
      set(ex, y, 0x6d, true);
      if (!blocked[y * W + (ex + 1)] && grid[y * W + (ex + 1)] === 0xb2) set(ex + 1, y, 0xbb, false);
    } else if (prevW > w) {
      // Step OUTWARD (west wall narrowed by 1 on this row): $6f + $b9!
      set(ex, y, 0x6f, true);
      if (!blocked[y * W + (ex + 1)] && grid[y * W + (ex + 1)] === 0xb2) set(ex + 1, y, 0xb9, false);
    } else {
      const flush = isHouseFlushAt('west', y);
      const nextFlush = y < wallEndY && leftW[y + 1] === w && isHouseFlushAt('west', y + 1);
      if (flush) {
        // Bottom row of house flush against cliff uses mandatory $69 transition to $6b below!
        set(ex, y, nextFlush ? 0x67 : 0x69, true);
      } else {
        set(ex, y, 0x6b, true);
      }
    }
  }

  // East wall auto-tiler (supports smooth step-in / step-out for rightW in {1, 2, 3})
  for (let y = wallStartY; y <= wallEndY; y++) {
    const w = rightW[y];
    const prevW = y > wallStartY ? rightW[y - 1] : (isZombie ? 2 : 1);
    const nextW = y < wallEndY ? rightW[y + 1] : 1;
    for (let x = W - w + 1; x < W; x++) set(x, y, 0x62, true);
    const ex = W - w;

    if (nextW > w) {
      // Step INWARD (east wall widens by 1 on next row): $bc + $6c!
      if (!blocked[y * W + (ex - 1)] && grid[y * W + (ex - 1)] === 0xb2) set(ex - 1, y, 0xbc, false);
      set(ex, y, 0x6c, true);
    } else if (prevW > w) {
      // Step OUTWARD (east wall narrowed by 1 on this row): $ba + $6e!
      if (!blocked[y * W + (ex - 1)] && grid[y * W + (ex - 1)] === 0xb2) set(ex - 1, y, 0xba, false);
      set(ex, y, 0x6e, true);
    } else {
      const flush = isHouseFlushAt('east', y);
      const nextFlush = y < wallEndY && rightW[y + 1] === w && isHouseFlushAt('east', y + 1);
      if (flush) {
        // Bottom row of house flush against cliff uses mandatory $68 transition to $6a below!
        set(ex, y, nextFlush ? 0x66 : 0x68, true);
      } else {
        set(ex, y, 0x6a, true);
      }
    }
  }

  // In Shyron, where no house is tucked directly up against row 15..16 under the upper plateau
  // cliff, bring the cliff down 1 more row (row 15) with a clean rounded boulder base ($65/$64)
  // so it never cuts off flat with dark $67/$66 directly over open grass!
  if (!isZombie) {
    const westOpen = leftW[16] === 1 && leftW[17] === 1 &&
      !placedHouses.some(h => h.y <= 16 && h.x < stairX - 1);
    const eastOpen = rightW[16] === 1 && rightW[17] === 1 &&
      !placedHouses.some(h => h.y <= 16 && h.x + h.w > stairX + 2);
    if (westOpen) {
      for (let x = 0; x < stairX - 1; x++) {
        set(x, 13, 0x63, true);
        set(x, 14, 0x63, true);
        set(x, 15, x === 0 ? 0x63 : 0x65, true);
      }
      set(stairX - 1, 15, 0x78, true);
      set(0, 16, 0x6f, true);
    }
    if (eastOpen) {
      for (let x = stairX + 3; x < W; x++) {
        set(x, 13, 0x62, true);
        set(x, 14, 0x62, true);
        set(x, 15, x === W - 1 ? 0x62 : 0x64, true);
      }
      set(W - 1, 16, 0x6e, true);
    }
  }

  // =========================================================================
  // 6. Zombie Town Smooth Rocky Cave Promontory (rows 34..40)
  // =========================================================================
  if (caveSpec) {
    if (!caveOnEast) {
      // Ensure clean step-in on row cavePromY - 1 if west wall was width 1
      if (leftW[cavePromY - 1] === 1) {
        set(0, cavePromY - 1, 0x6d, true);
        if (!blocked[(cavePromY - 1) * W + 1]) set(1, cavePromY - 1, 0xbb, false);
      }
      for (let dy = 0; dy < STAMP_ZOMBIE_CAVE_WEST.length; dy++) {
        for (let dx = 0; dx < STAMP_ZOMBIE_CAVE_WEST[dy].length; dx++) {
          set(dx, cavePromY + dy, STAMP_ZOMBIE_CAVE_WEST[dy][dx], true);
        }
      }
      // Mark walkable grass/diagonal tiles inside the promontory stamp
      blocked[(cavePromY + 0) * W + 6] = 0; blocked[(cavePromY + 0) * W + 7] = 0;
      blocked[(cavePromY + 1) * W + 7] = 0;
      blocked[(cavePromY + 5) * W + 2] = 0; blocked[(cavePromY + 5) * W + 3] = 0;
      blocked[(cavePromY + 6) * W + 2] = 0; blocked[(cavePromY + 6) * W + 3] = 0;
      blocked[(cavePromY + 6) * W + 4] = 0; blocked[(cavePromY + 6) * W + 7] = 0;

      const dTile = (((cavePromY + 5) % 15) << 4) | 2;
      addScreenExit(0x20, cave(dTile, 'cave'));
      placedExits.push({
        origPos: caveSpec.origPos,
        origType: caveSpec.origType,
        newPos: 0x20,
        newType: 'cave',
        newDoorTile: dTile,
      });
      keyNodes.push({x: 2, y: cavePromY + 6});
    } else {
      if (rightW[cavePromY - 1] === 1) {
        if (!blocked[(cavePromY - 1) * W + (W - 2)]) set(W - 2, cavePromY - 1, 0xbc, false);
        set(W - 1, cavePromY - 1, 0x6c, true);
      }
      for (let dy = 0; dy < STAMP_ZOMBIE_CAVE_EAST.length; dy++) {
        for (let dx = 0; dx < STAMP_ZOMBIE_CAVE_EAST[dy].length; dx++) {
          set(8 + dx, cavePromY + dy, STAMP_ZOMBIE_CAVE_EAST[dy][dx], true);
        }
      }
      blocked[(cavePromY + 0) * W + 8] = 0; blocked[(cavePromY + 0) * W + 9] = 0;
      blocked[(cavePromY + 1) * W + 8] = 0;
      blocked[(cavePromY + 5) * W + 12] = 0; blocked[(cavePromY + 5) * W + 13] = 0;
      blocked[(cavePromY + 6) * W + 12] = 0; blocked[(cavePromY + 6) * W + 13] = 0;
      blocked[(cavePromY + 6) * W + 11] = 0; blocked[(cavePromY + 6) * W + 8] = 0;

      const dTile = (((cavePromY + 5) % 15) << 4) | 12;
      addScreenExit(0x20, cave(dTile, 'cave'));
      placedExits.push({
        origPos: caveSpec.origPos,
        origType: caveSpec.origType,
        newPos: 0x20,
        newType: 'cave',
        newDoorTile: dTile,
      });
      keyNodes.push({x: 12, y: cavePromY + 6});
    }
  }

  // =========================================================================
  // 7. Bottom Canyon Rim & Parameterized Edge Exits (N / S / E / W)
  // =========================================================================
  // Default closed curved bottom canyon rim (rows H-3..H-1, matching vanilla Zombie Town)
  for (let x = 0; x < W; x++) {
    set(x, H - 2, x < 8 ? 0x61 : 0x60, true);
    set(x, H - 1, x < 8 ? 0x63 : 0x62, true);
  }
  set(0, H - 3, leftW[H - 4] === 2 ? 0x63 : 0x6d, true);
  if (leftW[H - 4] === 2) {
    set(1, H - 3, 0x6d, true); set(2, H - 3, 0xbb, false);
    set(0, H - 2, 0x63, true); set(1, H - 2, 0x63, true); set(2, H - 2, 0x6d, true);
  } else {
    set(1, H - 3, 0xbb, false);
    set(0, H - 2, 0x63, true); set(1, H - 2, 0x6d, true);
  }
  set(W - 1, H - 3, rightW[H - 4] === 2 ? 0x62 : 0x6c, true);
  if (rightW[H - 4] === 2) {
    set(W - 2, H - 3, 0x6c, true); set(W - 3, H - 3, 0xbc, false);
    set(W - 1, H - 2, 0x62, true); set(W - 2, H - 2, 0x62, true); set(W - 3, H - 2, 0x6c, true);
  } else {
    set(W - 2, H - 3, 0xbc, false);
    set(W - 1, H - 2, 0x62, true); set(W - 2, H - 2, 0x6c, true);
  }

  let bottomExitX = -1;
  if (bottomExits.length > 0) {
    const ex = bottomExits[0];
    const tx = random.pick([3, 4, 6, 7, 9, 10]);
    bottomExitX = tx;
    // Pixel-identical curved canyon exit funnel (matching vanilla Shyron rows 42..44!)
    for (let x = 2; x <= W - 3; x++) {
      if (x >= tx - 1 && x <= tx + 2) set(x, H - 3, 0xb2, false);
    }
    for (let x = 0; x < W; x++) {
      if (x < tx - 1) set(x, H - 2, x === 0 ? 0x63 : (x === 1 ? 0x6d : 0x61), true);
      else if (x === tx - 1) set(x, H - 2, 0xbb, false);
      else if (x === tx || x === tx + 1) set(x, H - 2, 0xb2, false);
      else if (x === tx + 2) set(x, H - 2, 0xbc, false);
      else set(x, H - 2, x === W - 1 ? 0x62 : (x === W - 2 ? 0x6c : 0x60), true);

      if (x < tx - 1) set(x, H - 1, 0x63, true);
      else if (x === tx - 1) set(x, H - 1, 0x6b, true);
      else if (x === tx || x === tx + 1) set(x, H - 1, 0xb2, false);
      else if (x === tx + 2) set(x, H - 1, 0x6a, true);
      else set(x, H - 1, 0x62, true);
    }
    // Corner curve above row H-2 if tx is not flush with the wall
    if (tx >= 4) {
      set(0, H - 3, 0x6d, true); set(1, H - 3, 0xbb, false);
    }
    if (tx <= W - 6) {
      set(W - 2, H - 3, 0xbc, false); set(W - 1, H - 3, 0x6c, true);
    }
    addScreenExit(0x20, bottomEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x20, newType: 'edge:bottom'});
    keyNodes.push({x: tx, y: H - 1});
  }

  // Optional parameterized side/top exits (for Area Shuffle flexibility)
  // Carve deep 2-tile-tall mountain passes through the projecting 2–3 tile shoulders!
  for (let ei = 0; ei < leftExitPlans.length; ei++) {
    const ex = leftExits[ei];
    const {gy} = leftExitPlans[ei];
    const sw = leftW[gy];
    for (let x = 0; x < sw - 1; x++) set(x, gy - 1, 0x65, true);
    set(sw - 1, gy - 1, 0xb9, false);
    for (let y = gy; y <= gy + 1; y++) {
      for (let x = 0; x <= sw; x++) set(x, y, 0xb2, false);
    }
    for (let x = 0; x < sw - 1; x++) set(x, gy + 2, 0x61, true);
    set(sw - 1, gy + 2, 0xbb, false);
    const ePos = (Math.floor(gy / 15) << 4);
    addScreenExit(ePos, leftEdge({top: gy % 15, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: ePos, newType: 'edge:left'});
    keyNodes.push({x: 0, y: gy});
  }
  for (let ei = 0; ei < rightExitPlans.length; ei++) {
    const ex = rightExits[ei];
    const {gy} = rightExitPlans[ei];
    const sw = rightW[gy];
    const rx = W - sw;
    set(rx, gy - 1, 0xba, false);
    for (let x = rx + 1; x < W; x++) set(x, gy - 1, 0x64, true);
    for (let y = gy; y <= gy + 1; y++) {
      for (let x = rx - 1; x < W; x++) set(x, y, 0xb2, false);
    }
    set(rx, gy + 2, 0xbc, false);
    for (let x = rx + 1; x < W; x++) set(x, gy + 2, 0x60, true);
    const ePos = (Math.floor(gy / 15) << 4);
    addScreenExit(ePos, rightEdge({top: gy % 15, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: ePos, newType: 'edge:right'});
    keyNodes.push({x: W - 1, y: gy});
  }
  if (topExits.length > 0) {
    const ex = topExits[0];
    for (let y = 0; y <= 4; y++) {
      set(7, y, 0xb2, false); set(8, y, 0xb2, false);
    }
    addScreenExit(0x00, topEdge({left: 7, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: 0x00, newType: 'edge:top'});
    keyNodes.push({x: 7, y: 0});
  }

  // =========================================================================
  // 8. Authentic Canyon Terrain Decorations
  // =========================================================================
  const isNearWalkBehindRoof = (x: number, y: number): boolean => {
    const below1 = y + 1 < H ? grid[(y + 1) * W + x] : 0;
    const below2 = y + 2 < H ? grid[(y + 2) * W + x] : 0;
    return ROOF_OR_CHIMNEY_TILES.has(below1) || ROOF_OR_CHIMNEY_TILES.has(below2);
  };

  if (isZombie) {
    // Bordered dirt graveyard patches ($be/$bd/$bf, $bd, $c0/$bd/$c1) + gravestones ($7d/$7e)
    for (const [pyMin, pyMax] of [[17, 22], [25, 31], [35, 39]]) {
      const pw = 4 + random.nextInt(2);
      const ph = 3 + random.nextInt(2);
      const cands: Array<{x: number; y: number}> = [];
      for (let y = pyMin; y <= pyMax; y++) {
        for (let x = 2; x <= W - 2 - pw; x++) {
          let ok = true;
          for (let dy = 0; dy < ph && ok; dy++) {
            for (let dx = 0; dx < pw && ok; dx++) {
              const idx = (y + dy) * W + (x + dx);
              if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
            }
          }
          if (ok) cands.push({x, y});
        }
      }
      if (cands.length > 0) {
        const spot = random.pick(cands);
        for (let dy = 0; dy < ph; dy++) {
          for (let dx = 0; dx < pw; dx++) {
            let t = 0xbd;
            if (dy === 0 && dx === 0) t = 0xbe;
            else if (dy === 0 && dx === pw - 1) t = 0xbf;
            else if (dy === ph - 1 && dx === 0) t = 0xc0;
            else if (dy === ph - 1 && dx === pw - 1) t = 0xc1;
            set(spot.x + dx, spot.y + dy, t, false);
          }
        }
      }
    }

    // Sprinkle gravestones ($7d/$7e) inside dirt patches and near ruins, keeping clear of doors & paths
    for (let y = 17; y < H - 4; y++) {
      for (let x = 2; x < W - 2; x++) {
        const idx = y * W + x;
        if (blocked[idx]) continue;
        // Keep clear of stair landing, doors, and cave entrance
        if (y <= 17 && x >= stairX - 1 && x <= stairX + 2) continue;
        if (allDoorNodes.some(d => Math.abs(d.x - x) <= 1 && Math.abs(d.y - y) <= 2)) continue;
        if (caveSpec && y >= cavePromY + 4 && y <= cavePromY + 7 && Math.abs(x - (caveOnEast ? 12 : 2)) <= 2) continue;
        if (isNearWalkBehindRoof(x, y)) continue;

        const isGraveDirt = grid[idx] >= 0xbd && grid[idx] <= 0xc1;
        if (isGraveDirt && random.next() < 0.42) {
          // Ensure we don't block a 1-tile corridor or cluster 3 tombstones tightly
          const leftOpen = !blocked[idx - 1];
          const rightOpen = !blocked[idx + 1];
          const upOpen = !blocked[idx - W];
          const downOpen = !blocked[idx + W];
          if (leftOpen && rightOpen && (upOpen || downOpen)) {
            set(x, y, random.next() < 0.72 ? 0x7e : 0x7d, true);
          }
        } else if (grid[idx] === 0xb2 && random.next() < 0.085) {
          if (!blocked[idx - 1] && !blocked[idx + 1] && !blocked[idx - W] && !blocked[idx + W]) {
            set(x, y, random.next() < 0.75 ? 0x7e : 0x7d, true);
          }
        }
      }
    }
  } else {
    // Shyron:
    // 1) Smooth convex organic dirt clearings ($c4..$cc)
    let meadowsPlaced = 0;
    for (const stamp of random.shuffle([...MEADOW_STAMPS])) {
      if (meadowsPlaced >= 3) break;
      const sh = stamp.length;
      const sw = stamp[0].length;
      const cands: Array<{x: number; y: number}> = [];
      for (let y = 17; y <= H - 4 - sh; y++) {
        for (let x = 2; x <= W - 2 - sw; x++) {
          let ok = true;
          for (let dy = -1; dy <= sh && ok; dy++) {
            for (let dx = -1; dx <= sw && ok; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 1 || nx >= W - 1 || ny < 16 || ny >= H - 3) { ok = false; break; }
              const idx = ny * W + nx;
              if (dy >= 0 && dy < sh && dx >= 0 && dx < sw) {
                if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
              } else {
                const t = grid[idx];
                if (t === 0xb3 || (t >= 0xc4 && t <= 0xcc)) ok = false;
              }
            }
          }
          if (ok) cands.push({x, y});
        }
      }
      if (cands.length > 0) {
        const spot = random.pick(cands);
        for (let dy = 0; dy < sh; dy++) {
          for (let dx = 0; dx < sw; dx++) {
            set(spot.x + dx, spot.y + dy, stamp[dy][dx], false);
          }
        }
        meadowsPlaced++;
      }
    }

    // 2) Shyron's 2 signature wells: one bordered meadow well (upper) + one grass well $3c/$b6 (lower)
    const placeMeadowWell = (yMin: number, yMax: number): boolean => {
      const cands: Array<{x: number; y: number}> = [];
      for (let y = yMin; y <= yMax; y++) {
        for (let x = 2; x <= W - 5; x++) {
          let ok = true;
          for (let dy = 0; dy < 3 && ok; dy++) {
            for (let dx = 0; dx < 3 && ok; dx++) {
              const idx = (y + dy) * W + (x + dx);
              if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
            }
          }
          if (ok && !isNearWalkBehindRoof(x + 1, y + 1)) cands.push({x, y});
        }
      }
      if (cands.length === 0) return false;
      const spot = random.pick(cands);
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const t = STAMP_MEADOW_WELL[dy][dx];
          set(spot.x + dx, spot.y + dy, t, t === 0x3c);
        }
      }
      return true;
    };

    const placeSimpleWell = (yMin: number, yMax: number): boolean => {
      const cands: Array<{x: number; y: number}> = [];
      for (let y = yMin; y <= yMax; y++) {
        for (let x = 2; x <= W - 4; x++) {
          const idx = y * W + x;
          if (!blocked[idx] && !blocked[idx + 1] &&
              grid[idx] === 0xb2 && grid[idx + 1] === 0xb2 &&
              !blocked[idx - W] && !blocked[idx + W] &&
              !blocked[idx - 1] && !blocked[idx + 2] &&
              !isNearWalkBehindRoof(x, y)) {
            cands.push({x, y});
          }
        }
      }
      if (cands.length === 0) return false;
      const spot = random.pick(cands);
      set(spot.x, spot.y, 0x3c, true);
      set(spot.x + 1, spot.y, 0xb6, false);
      return true;
    };

    placeMeadowWell(18, 28);
    placeSimpleWell(29, 39);

    // 3) Staggered $3d fences in lower corner opposite the south exit (matching vanilla Shyron rows 40..42!)
    const fenceOnEast = bottomExitX < 7;
    if (fenceOnEast) {
      const fy = H - 3;
      const fx0 = Math.max(bottomExitX + 4, 10);
      const fx1 = W - 3;
      if (fx1 - fx0 >= 1) {
        let ok = true;
        for (let x = fx0; x <= fx1; x++) {
          if (blocked[fy * W + x] || grid[fy * W + x] !== 0xb2) ok = false;
        }
        if (ok) {
          for (let x = fx0; x <= fx1; x++) set(x, fy, 0x3d, true);
          // Stepped 2-tile fence row 1 tile above on the outer corner
          if (!blocked[(fy - 1) * W + fx1] && !blocked[(fy - 1) * W + (fx1 - 1)] &&
              grid[(fy - 1) * W + fx1] === 0xb2 && grid[(fy - 1) * W + (fx1 - 1)] === 0xb2) {
            set(fx1 - 1, fy - 1, 0x3d, true);
            set(fx1, fy - 1, 0x3d, true);
          }
        }
      }
    } else {
      const fy = H - 3;
      const fx0 = 2;
      const fx1 = Math.min(bottomExitX - 3, 5);
      if (fx1 - fx0 >= 1) {
        let ok = true;
        for (let x = fx0; x <= fx1; x++) {
          if (blocked[fy * W + x] || grid[fy * W + x] !== 0xb2) ok = false;
        }
        if (ok) {
          for (let x = fx0; x <= fx1; x++) set(x, fy, 0x3d, true);
          if (!blocked[(fy - 1) * W + fx0] && !blocked[(fy - 1) * W + (fx0 + 1)] &&
              grid[(fy - 1) * W + fx0] === 0xb2 && grid[(fy - 1) * W + (fx0 + 1)] === 0xb2) {
            set(fx0, fy - 1, 0x3d, true);
            set(fx0 + 1, fy - 1, 0x3d, true);
          }
        }
      }
    }
  }

  // Subtle grass/flower accents ($de / $c3) in upper courtyard and lower canyon, never above walk-behind roofs
  for (let y = 5; y < H - 3; y++) {
    if (y >= 8 && y <= 15) continue;
    for (let x = 2; x < W - 2; x++) {
      const idx = y * W + x;
      if (blocked[idx] || grid[idx] !== 0xb2) continue;
      if (isNearWalkBehindRoof(x, y)) continue;
      if (random.next() < (isZombie ? 0.08 : 0.09)) {
        grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
      }
    }
  }

  // =========================================================================
  // 9. Verify Full 4-Neighbor Walkable Connectivity
  // =========================================================================
  if (!verifyTownConnectivity(grid, blocked, W, H, [...keyNodes, ...allDoorNodes], isWalkable)) {
    return undefined;
  }

  // =========================================================================
  // 10. Collect Clean Walkable NPC Plaza Tiles
  // =========================================================================
  const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
  for (let y = 5; y < H - 3; y++) {
    if (y >= 8 && y <= 15) continue;
    for (let x = 2; x < W - 2; x++) {
      const idx = y * W + x;
      if (blocked[idx] || !isWalkable(grid[idx])) continue;
      if (isWalkable(grid[idx - 1]) && isWalkable(grid[idx + 1]) &&
          isWalkable(grid[idx - W]) && isWalkable(grid[idx + W])) {
        const pos = (Math.floor(y / 15) << 4) | Math.floor(x / 16);
        const tile = ((y % 15) << 4) | (x % 16);
        walkablePlazas.push({pos, tile});
      }
    }
  }
  if (walkablePlazas.length < 4) return undefined;

  return {grid, screenExits, placedExits, walkablePlazas};
}
