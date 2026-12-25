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
  drawProceduralHouse,
  drawProceduralShed,
  makeMeadowStamp,
  ROOF_OR_CHIMNEY_TILES,
  verifyTownConnectivity,
} from './house';
import {DrawnHouse, ProceduralDoorSpec, TownBuildParams, TownBuildResult} from './types';

export type StripVariant = 'brynmaer' | 'amazones' | 'swan' | 'sahara';

export interface StripBuildOptions extends TownBuildParams {
  variant?: StripVariant;
}

interface PlacedBuilding {
  kind: 'single' | 'double' | 'house+shed';
  x: number;
  w: number;
  /** Bottom facade row of the leftmost wall of this building. */
  leftBotY: number;
  /** Bottom facade row of the rightmost wall of this building (for left-shadow check on next building). */
  rightBotY: number;
  /** Bottom facade row of the main house. */
  hostBotY: number;
  hostW: number;
  doors: ProceduralDoorSpec[];
  style: 'red' | 'green';
  roofRows: number;
  stoneFoundation: boolean;
  distressed: boolean;
  hasShed: boolean;
}

/**
 * Procedural Strip Town generator (Brynmaer 3x1, Swan 3x1, Amazones 2x1, Sahara 2x1).
 *
 * Features:
 * - Organic mountain/cliff boundaries (`$60..$6f`, `$b9..$bc`) with smooth stepped south cliffs
 *   and optional scenic stepped east cliff ledges (zero raw `$62/$63` touching walkable tiles).
 * - Procedural row-houses with flush attachment or vertical staggering (1–2 rows) and automatic
 *   left-shadow rule (`$16/$0f/$10`/`$20` ONLY when the house immediately to the left protrudes south).
 * - Explicit `shedCount` (0 or 1) attaching a complete `drawProceduralShed` flush to a host house
 *   with `$7f`/`$3d` fence and no cobblestone walkway to its `$b0` door.
 * - Rich street detail: `$5b/$5c/$5d` flowerbeds (including bent `$5c/$5b` connectors on staggered pairs),
 *   `$5e` shadowed flowers, `$3d` fences, well (`$3c/$b6`), smooth convex `$c4..$cc` meadows, and varied street widths/jogs.
 * - Parameterized exits: 0..1 `edge:left`, 0..1 `edge:right`, 0..2 `edge:top`, 0..2 `edge:bottom`,
 *   all with 1-tile grass buffers and full 4-neighbor BFS verification.
 */
export function buildProceduralStrip(opts: StripBuildOptions): TownBuildResult | undefined {
  const {W, H, edgeExits, doorSpecs, shedCount, isWalkable, random} = opts;
  const variant: StripVariant = opts.variant ?? 'brynmaer';
  const screensW = Math.floor(W / 16);
  if (H !== 15 || screensW < 2) return undefined;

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

  const topExits = edgeExits.filter(e => e.origType === 'edge:top');
  const bottomExits = edgeExits.filter(e => e.origType === 'edge:bottom');
  const leftExits = edgeExits.filter(e => e.origType === 'edge:left');
  const rightExits = edgeExits.filter(e => e.origType === 'edge:right');

  if (topExits.length > Math.min(2, screensW)) return undefined;
  if (bottomExits.length > Math.min(2, screensW)) return undefined;
  if (leftExits.length > 1 || rightExits.length > 1) return undefined;

  const isWide = W >= 48;
  const isRustic = variant === 'amazones' || variant === 'sahara';
  const stoneChance = variant === 'brynmaer' ? 0.65 : variant === 'swan' ? 0.55 : 0.25;

  // 1. Partition doorSpecs into building units (honoring explicit shedCount: 0 or 1)
  const shuffledDoors = random.shuffle([...doorSpecs]);
  if (shuffledDoors.length === 0) return undefined;

  const takeShedDoor = (): ProceduralDoorSpec => {
    const explicitIdx = shuffledDoors.findIndex(d => d.isShed);
    if (explicitIdx >= 0) return shuffledDoors.splice(explicitIdx, 1)[0];
    const idx = shuffledDoors.findIndex(d => !d.signTile);
    return idx >= 0 ? shuffledDoors.splice(idx, 1)[0] : shuffledDoors.pop()!;
  };

  const wantShed = shedCount != null ? shedCount > 0 : (variant === 'swan' ? random.next() < 0.55 : random.next() < 0.25);

  interface BuildingPlan {
    kind: 'single' | 'double' | 'house+shed';
    doors: ProceduralDoorSpec[];
    minW: number;
    maxW: number;
  }

  const plans: BuildingPlan[] = [];
  if (wantShed && shuffledDoors.length >= 2) {
    const shedSpec = takeShedDoor();
    const hostSpec = shuffledDoors.shift()!;
    // host (5..6) + shed (3) + right $7f/$3d fence column (1) = 9..10
    plans.push({kind: 'house+shed', doors: [hostSpec, shedSpec], minW: 9, maxW: 10});
  }

  // Reserve room for west cliff (2..3), east cliff (3..12), and top exit alleys (2 each)
  const westX = isWide ? random.pick([1, 2]) : 1;
  const minEastCliffW = rightExits.length > 0 ? 4 : 3;
  const maxBuildingsSpan = W - (westX + 1) - minEastCliffW - topExits.length * 2;

  const minSumW = () => plans.reduce((s, p) => s + p.minW, 0) + shuffledDoors.length * 5;
  while (
    shuffledDoors.length >= 2 &&
    (minSumW() > maxBuildingsSpan || (shuffledDoors.length >= 4 && random.next() < 0.35))
  ) {
    plans.push({
      kind: 'double',
      doors: [shuffledDoors.shift()!, shuffledDoors.shift()!],
      minW: 7,
      maxW: 8,
    });
  }
  while (shuffledDoors.length > 0) {
    plans.push({
      kind: 'single',
      doors: [shuffledDoors.shift()!],
      minW: 5,
      maxW: isWide ? 7 : 6,
    });
  }

  const totalMinW = plans.reduce((s, p) => s + p.minW, 0);
  if (totalMinW > maxBuildingsSpan) return undefined;

  random.shuffle(plans);
  // If we have a house+shed, avoid putting it dead last against a tight east cliff when possible
  // so its $7f/$3d fence has breathing room.
  if (plans.length >= 2 && plans[plans.length - 1].kind === 'house+shed') {
    const swapIdx = random.nextInt(plans.length - 1);
    const tmp = plans[swapIdx];
    plans[swapIdx] = plans[plans.length - 1];
    plans[plans.length - 1] = tmp;
  }

  // 2. Choose widths and whether to use a scenic stepped east cliff (like vanilla Brynmaer)
  const useScenicEastCliff = isWide && totalMinW <= W - (westX + 1) - 8 - topExits.length * 2 && random.next() < 0.65;
  const targetEastCliffW = useScenicEastCliff
    ? random.pick([8, 9, 10, 11])
    : (isWide ? random.pick([3, 4, 5]) : 3);
  const availSpan = Math.max(totalMinW, W - (westX + 1) - targetEastCliffW - topExits.length * 2);

  const widths = plans.map(p => p.minW);
  let extra = availSpan - totalMinW;
  let guard = 0;
  while (extra > 0 && guard++ < 40) {
    const cands = plans.map((p, i) => i).filter(i => widths[i] < plans[i].maxW);
    if (cands.length === 0) break;
    const pick = random.pick(cands);
    widths[pick]++;
    extra--;
  }

  // 3. Assign top-exit alley positions (gap = 2 between buildings, or right of last building)
  // gapBefore[i] is the gap immediately to the left of building i (i in 0..plans.length)
  const gapBefore = new Array<number>(plans.length + 1).fill(0);
  const topAlleyX: number[] = [];

  if (topExits.length > 0) {
    // Try candidate slot indices (preferring interior gaps 1..plans.length-1)
    const interiorSlots: number[] = [];
    for (let i = 1; i < plans.length; i++) interiorSlots.push(i);
    const allSlots = [...random.shuffle(interiorSlots), plans.length];

    const chooseTopAlleys = (slots: number[], count: number): number[] | undefined => {
      if (count === 1) {
        for (const s of slots) {
          let x = westX + 1;
          for (let i = 0; i < s; i++) x += widths[i];
          const tx = x % 16;
          if (tx >= 1 && tx <= 13) return [s];
        }
        return undefined;
      }
      // count === 2: pick two slots on distinct screens
      for (let a = 0; a < slots.length; a++) {
        for (let b = a + 1; b < slots.length; b++) {
          const s1 = Math.min(slots[a], slots[b]);
          const s2 = Math.max(slots[a], slots[b]);
          let x1 = westX + 1;
          for (let i = 0; i < s1; i++) x1 += widths[i];
          let x2 = westX + 1;
          for (let i = 0; i < s2; i++) x2 += widths[i];
          x2 += 2; // account for first alley
          const tx1 = x1 % 16;
          const tx2 = x2 % 16;
          const scr1 = Math.floor(x1 / 16);
          const scr2 = Math.floor(x2 / 16);
          if (tx1 >= 1 && tx1 <= 13 && tx2 >= 1 && tx2 <= 13 && scr1 !== scr2) {
            return [s1, s2];
          }
        }
      }
      return undefined;
    };

    const chosenSlots = chooseTopAlleys(allSlots, topExits.length);
    if (!chosenSlots) return undefined;
    for (const s of chosenSlots) gapBefore[s] = 2;
  }

  // Compute exact x-coordinates of each building and top alley
  const buildings: PlacedBuilding[] = [];
  let curX = westX + 1;
  const styleCycle: Array<'red' | 'green'> = random.next() < 0.5 ? ['red', 'green'] : ['green', 'red'];

  // Decide staggered roofRows (1 -> botY=4, 2 -> botY=5) so adjacent flush houses have natural depth variety
  const roofRowsArr: number[] = plans.map((p, i) => {
    if (p.kind === 'house+shed') return 2; // h=6 (botY=5), flush with 3x6 shed (botY=5)
    return random.next() < 0.42 ? 2 : 1;
  });
  // Ensure at least one taller (botY=5) and one shorter (botY=4) house when >= 3 buildings
  if (plans.length >= 3) {
    if (!roofRowsArr.some(r => r === 2)) roofRowsArr[random.nextInt(plans.length)] = 2;
    if (!roofRowsArr.some(r => r === 1)) {
      const idx = plans.findIndex(p => p.kind !== 'house+shed');
      if (idx >= 0) roofRowsArr[idx] = 1;
    }
  }

  for (let i = 0; i < plans.length; i++) {
    if (gapBefore[i] > 0) {
      topAlleyX.push(curX);
      curX += gapBefore[i];
    }
    const p = plans[i];
    const w = widths[i];
    const rr = roofRowsArr[i];
    const hostH = 1 + rr + 3; // 5 (botY=4) or 6 (botY=5)
    const hostBotY = hostH - 1;
    const hasShed = p.kind === 'house+shed';
    // house+shed reserves 3 tiles for shed + 1 tile on the right for its $7f/$3d fence
    const hostW = hasShed ? w - 4 : w;
    // Shed is 3x6 at y=0..5 -> rightBotY = 5 (separated from next building by 1-tile fence column)
    const rightBotY = hasShed ? 5 : hostBotY;

    buildings.push({
      kind: p.kind,
      x: curX,
      w,
      leftBotY: hostBotY,
      rightBotY,
      hostBotY,
      hostW,
      doors: p.doors,
      style: styleCycle[(i + (random.next() < 0.25 ? 1 : 0)) % 2],
      roofRows: rr,
      stoneFoundation: random.next() < stoneChance,
      distressed: random.next() < 0.35,
      hasShed,
    });
    curX += w;
  }
  if (gapBefore[plans.length] > 0) {
    topAlleyX.push(curX);
    curX += gapBefore[plans.length];
  }

  const eastStartX = curX; // First column after all buildings & alleys
  if (eastStartX > W - minEastCliffW) return undefined;

  // 4. Plan South Cliff organic height profile `southRimY[x]` in {10, 11, 12}
  //    and place Bottom Exits (0..2) on distinct screens!
  const southRimY = new Int8Array(W).fill(11);
  const midX = Math.floor(W / 2);

  // Pick bottom exit x-coordinates (each width 2, cleanly inside one screen with 3-tile shoulders
  // and >= 2 flat rim tiles clear of any west/east exit's step-down!)
  const minWestMargin = leftExits.length > 0 ? westX + 7 : westX + 5;
  const maxEastMargin = rightExits.length > 0 ? eastStartX - 6 : eastStartX - 4;
  const bottomExitXs: number[] = [];
  if (bottomExits.length === 1) {
    const screenPick = isWide ? random.pick([0, 1, 2]) : random.pick([0, 1]);
    const minGx = Math.max(minWestMargin, screenPick * 16 + 3);
    const maxGx = Math.min(maxEastMargin, screenPick * 16 + 11);
    if (maxGx < minGx) return undefined;
    bottomExitXs.push(minGx + random.nextInt(maxGx - minGx + 1));
  } else if (bottomExits.length === 2) {
    const scrPair = isWide ? random.pick([[0, 2], [0, 1], [1, 2]]) : [0, 1];
    for (const sc of scrPair) {
      const minGx = Math.max(minWestMargin, sc * 16 + 3);
      const maxGx = Math.min(rightExits.length > 0 ? W - 8 : W - 6, sc * 16 + 11);
      if (maxGx < minGx) return undefined;
      bottomExitXs.push(minGx + random.nextInt(maxGx - minGx + 1));
    }
  }

  // Generate 1–2 gentle organic south-cliff plateaus stepping UP to y=10 (never dipping to y=12,
  // because the NES HUD covers y=13..14 and makes a y=12 dip look like a fake south exit!)
  const isNearBottomExit = (x: number) => bottomExitXs.some(gx => x >= gx - 4 && x <= gx + 5);
  const cliffRangeStart = westX + 4;
  const cliffRangeEnd = W - 6;

  const numBumps = isWide ? random.pick([1, 2]) : 1;
  for (let b = 0; b < numBumps; b++) {
    const bumpLen = random.pick([4, 5, 6, 7]);
    const bumpY = 10;
    const tries: number[] = [];
    for (let x = cliffRangeStart; x <= cliffRangeEnd - bumpLen; x++) {
      let ok = true;
      for (let k = -2; k <= bumpLen + 1; k++) {
        if (isNearBottomExit(x + k) || southRimY[x + k] !== 11) {
          ok = false;
          break;
        }
      }
      if (ok) tries.push(x);
    }
    if (tries.length > 0) {
      const bx = random.pick(tries);
      for (let k = 0; k < bumpLen; k++) southRimY[bx + k] = bumpY;
    }
  }

  // 5. Choose Left & Right Exit Y coordinates
  const leftExitY = leftExits.length > 0 ? random.pick([8, 9]) : -1;
  const rightExitY = rightExits.length > 0 ? random.pick([7, 8]) : -1;

  // Ensure southRimY stays flat at 11 near SW and SE corners (when no side exit) so corners never double-step
  const eastWallX = useScenicEastCliff
    ? W - (rightExits.length > 0 ? 4 : random.pick([3, 4]))
    : Math.min(W - 2, eastStartX + (eastStartX <= W - 4 ? 1 : 0));

  if (leftExitY >= 0) {
    const targetY = leftExitY + 2; // 10 or 11
    for (let x = 0; x <= westX + 3; x++) southRimY[x] = targetY;
  } else {
    for (let x = 0; x <= westX + 3; x++) southRimY[x] = 11;
  }

  if (rightExitY >= 0) {
    const targetY = rightExitY + 2; // 9 or 10
    for (let x = eastWallX; x < W; x++) southRimY[x] = targetY;
    // Keep eastWallX - 1 at targetY + 1 (10 or 11) so the $bc/$6c corner steps smoothly!
    const innerY = Math.min(11, targetY + 1);
    for (let x = Math.max(0, eastWallX - 3); x < eastWallX; x++) {
      if (!isNearBottomExit(x)) southRimY[x] = innerY;
    }
  } else {
    for (let x = Math.max(0, eastWallX - 3); x < W; x++) {
      if (!isNearBottomExit(x)) southRimY[x] = 11;
    }
  }

  // Smooth southRimY so adjacent columns never differ by > 1 and no 1-tile valleys occur
  // (guaranteeing clean single-step corners with no conflicting step-down + step-up on one column)
  for (let pass = 0; pass < 3; pass++) {
    for (let x = westX + 2; x < eastWallX - 1; x++) {
      if (southRimY[x] - southRimY[x - 1] > 1) southRimY[x] = southRimY[x - 1] + 1;
      if (southRimY[x - 1] - southRimY[x] > 1) southRimY[x - 1] = southRimY[x] + 1;
      if (southRimY[x - 1] < southRimY[x] && southRimY[x + 1] < southRimY[x]) {
        southRimY[x] = Math.min(southRimY[x - 1], southRimY[x + 1]);
      }
    }
  }

  // 6. Stamp all Houses & Sheds (with automatic left-shadow rule!)
  const allDoorNodes: Array<{x: number; y: number}> = [];
  const houseShadowCols: Array<{x: number; y0: number; y1: number}> = [];
  const doorAtX = new Map<number, {y: number; isShed: boolean}>();

  const stampDrawnHouse = (
    house: DrawnHouse,
    px: number,
    py: number,
    paintRightShadow: boolean,
  ): Array<{dgx: number; dgy: number; isShed: boolean}> => {
    for (let ry = 0; ry < house.h; ry++) {
      for (let rx = 0; rx < house.w; rx++) {
        const t = house.tiles[ry * house.w + rx];
        if (t < 0) continue;
        set(px + rx, py + ry, t, true);
      }
    }
    if (paintRightShadow) {
      const sx = px + house.w;
      let syMin = H;
      let syMax = -1;
      for (let ry = house.shadowStartRow; ry < house.h; ry++) {
        if (house.tiles[ry * house.w + (house.w - 1)] < 0) continue;
        const sy = py + ry;
        if (sx < W - 1 && !blocked[sy * W + sx] && grid[sy * W + sx] === 0xb2) {
          grid[sy * W + sx] = 0xb3;
          if (sy < syMin) syMin = sy;
          if (sy > syMax) syMax = sy;
        }
      }
      if (syMax >= syMin && !house.isShed) {
        houseShadowCols.push({x: sx, y0: syMin, y1: syMax});
      }
    }
    const out: Array<{dgx: number; dgy: number; isShed: boolean}> = [];
    for (const d of house.doors) {
      const dgx = px + d.x;
      const dgy = py + d.y;
      blocked[dgy * W + dgx] = 0;
      const dPos = Math.floor(dgx / 16);
      const dTile = (dgy << 4) | (dgx % 16);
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
      doorAtX.set(dgx, {y: dgy, isShed: Boolean(house.isShed)});
      out.push({dgx, dgy, isShed: Boolean(house.isShed)});
    }
    return out;
  };

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const prev = i > 0 ? buildings[i - 1] : undefined;
    // A house+shed has a 1-tile fence on its right, so the building after it is NOT flush against a wall
    const isFlushWithPrev = prev != null && !prev.hasShed && prev.x + prev.w === b.x;
    // STRICT LEFT-SHADOW RULE: shadowed left wall ONLY when immediately-left neighbor protrudes further south!
    const leftShadowed = isFlushWithPrev && prev.rightBotY > b.leftBotY;

    const next = i + 1 < buildings.length ? buildings[i + 1] : undefined;
    const isFlushWithNext = next != null && b.x + b.w === next.x;
    const isRightmostFlushWithCliff = i === buildings.length - 1 && gapBefore[plans.length] === 0;

    if (b.hasShed) {
      const host = drawProceduralHouse({
        style: b.style,
        w: b.hostW,
        roofRows: b.roofRows,
        doors: [b.doors[0]],
        leftShadowed,
        stoneFoundation: b.stoneFoundation,
        distressed: b.distressed,
        random,
      });
      const shed = drawProceduralShed(b.doors[1]);
      stampDrawnHouse(host, b.x, 0, false);
      if (leftShadowed) {
        // Use true 8px left-shadow wall tiles ($16/$1c/$20 or $0e) matching vanilla Brynmaer
        set(b.x, b.hostBotY - 2, 0x16, true);
        set(b.x, b.hostBotY - 1, 0x1c, true);
        set(b.x, b.hostBotY, b.stoneFoundation ? 0x20 : 0x0e, true);
      }
      const shedX = b.x + b.hostW;
      stampDrawnHouse(shed, shedX, 0, false);
      // Host house casts crisp $b3 shadow next to the shed's top chimney row (y=0)
      set(shedX, 0, 0xb3, true);
      // Block top-right transparent corner above shed roof so player cannot clip behind chimney
      set(shedX + 2, 0, 0xb2, true);
      set(shedX + 2, 1, 0xb2, true);
      // Dedicated $7f/$3d wooden fence column flush on the right side of the shed (x = shedX + 3)
      const fx = shedX + 3;
      set(fx, 0, 0x3d, true);
      set(fx, 1, 0x3d, true);
      set(fx, 2, 0x3d, true);
      set(fx, 3, 0x7f, true);
      set(fx, 4, 0x7f, true);
      set(fx, 5, 0x7f, true);
      set(fx, 6, 0x3d, true);
    } else {
      const house = drawProceduralHouse({
        style: b.style,
        w: b.w,
        roofRows: b.roofRows,
        doors: b.doors,
        leftShadowed,
        stoneFoundation: b.stoneFoundation,
        distressed: b.distressed,
        random,
      });
      const paintShadow = !isFlushWithNext && !isRightmostFlushWithCliff;
      stampDrawnHouse(house, b.x, 0, paintShadow);
      if (leftShadowed) {
        // Use true 8px left-shadow wall tiles ($16/$1c/$20 or $0e) matching vanilla Brynmaer
        set(b.x, b.hostBotY - 2, 0x16, true);
        set(b.x, b.hostBotY - 1, 0x1c, true);
        set(b.x, b.hostBotY, b.stoneFoundation ? 0x20 : 0x0e, true);
      }
    }
  }

  // Ensure every top exit alley has clean ($b3, $b2) matching the left house's exact height (no dangling shadow!)
  const gateNodes: Array<{x: number; y: number}> = [];
  for (let ti = 0; ti < topAlleyX.length; ti++) {
    const ax = topAlleyX[ti];
    const leftB = buildings.find(b => b.x + b.w === ax);
    const shadowEndY = leftB ? (leftB.hasShed ? -1 : leftB.rightBotY) : 4;
    for (let y = 0; y <= 6; y++) {
      set(ax, y, y <= shadowEndY ? 0xb3 : 0xb2, false);
      set(ax + 1, y, 0xb2, false);
    }
    const sx = Math.floor(ax / 16);
    const tx = ax % 16;
    addScreenExit(sx, topEdge({left: tx, width: 2}));
    placedExits.push({
      origPos: topExits[ti].origPos,
      origType: topExits[ti].origType,
      newPos: sx,
      newType: 'edge:top',
    });
    gateNodes.push({x: ax + 1, y: 1});
  }

  // 7. Render Organic Mountain / Cliff Boundaries (West, South, East)
  const leftBotY = buildings[0].leftBotY;
  const rightBotY = buildings[buildings.length - 1].rightBotY;

  // 7a. West Mountain Wall (x = 0 .. westX)
  const westSouthY = leftExitY >= 0 ? leftExitY + 2 : southRimY[westX + 1];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < westX - 1; x++) set(x, y, 0x63, true);
  }
  // Flush against leftmost house (y = 0 .. leftBotY)
  set(westX - 1, 0, 0x69, true);
  set(westX, 0, 0x69, true);
  for (let y = 1; y < leftBotY; y++) {
    set(westX - 1, y, 0x69, true);
    set(westX, y, 0x67, true);
  }
  set(westX - 1, leftBotY, 0x63, true);
  set(westX, leftBotY, 0x69, true);

  // Below leftmost house down to westSouthY
  if (leftExitY >= 0) {
    for (let y = leftBotY + 1; y < leftExitY - 1; y++) {
      set(westX - 1, y, 0x63, true);
      set(westX, y, y === leftBotY + 1 ? 0x6f : 0x6b, true);
    }
    // Rounded cliff bottom above left exit
    for (let x = 0; x < westX; x++) set(x, leftExitY - 1, 0x65, true);
    set(westX, leftExitY - 1, 0xb9, true);
    // Open grass exit channel (width 2 rows)
    for (let x = 0; x <= westX + 1; x++) {
      set(x, leftExitY, 0xb2, false);
      set(x, leftExitY + 1, 0xb2, false);
    }
    // Cliff rim below left exit
    for (let x = 0; x <= westX + 1; x++) set(x, leftExitY + 2, 0x61, true);
    for (let y = leftExitY + 3; y < H; y++) {
      for (let x = 0; x <= westX + 1; x++) set(x, y, 0x63, true);
    }
    addScreenExit(0, leftEdge({top: leftExitY, height: 2}));
    placedExits.push({
      origPos: leftExits[0].origPos,
      origType: leftExits[0].origType,
      newPos: 0,
      newType: 'edge:left',
    });
    gateNodes.push({x: 1, y: leftExitY});
  } else {
    for (let y = leftBotY + 1; y < westSouthY - 1; y++) {
      set(westX - 1, y, 0x63, true);
      set(westX, y, y === leftBotY + 1 ? 0x6f : 0x6b, true);
    }
    // Smooth SW corner ($6d + $bb into $61)
    set(westX - 1, westSouthY - 1, 0x63, true);
    set(westX, westSouthY - 1, 0x6d, true);
    set(westX + 1, westSouthY - 1, 0xbb, true);
    set(westX - 1, westSouthY, 0x63, true);
    set(westX, westSouthY, 0x63, true);
    set(westX + 1, westSouthY, 0x6d, true);
    for (let y = westSouthY + 1; y < H; y++) {
      for (let x = 0; x <= westX + 1; x++) set(x, y, 0x63, true);
    }
  }

  // 7b. East Mountain Wall (x = eastStartX .. W - 1)
  const eastFlushWithHouse = gapBefore[plans.length] === 0;
  const eastSouthY = rightExitY >= 0 ? rightExitY + 2 : southRimY[eastWallX - 1];

  if (useScenicEastCliff && eastFlushWithHouse && eastWallX - eastStartX >= 3) {
    // Scenic stepped east cliff (Brynmaer style!): $66 flush -> $64 ledge -> diagonal $ba/$6e -> vertical $6a!
    const ledgeY = Math.min(rightBotY - 1, 2);
    const stepCount = Math.min(3, eastWallX - eastStartX - 1);
    const stepX0 = eastWallX - stepCount;

    for (let y = 0; y < ledgeY; y++) {
      set(eastStartX, y, 0x66, true);
      set(eastStartX + 1, y, 0x68, true);
      for (let x = eastStartX + 2; x < W; x++) set(x, y, 0x62, true);
    }
    // Ledge row with rounded $64 bottom
    set(eastStartX, ledgeY, 0x66, true);
    for (let x = eastStartX + 1; x < stepX0; x++) set(x, ledgeY, 0x64, true);
    set(stepX0, ledgeY, 0x6e, true);
    for (let x = stepX0 + 1; x < W; x++) set(x, ledgeY, 0x62, true);

    // Diagonal SE step-down ($ba + $6e + $62)
    let curY = ledgeY + 1;
    for (let k = 0; k < stepCount; k++, curY++) {
      set(stepX0 + k, curY, 0xba, true);
      set(stepX0 + k + 1, curY, 0x6e, true);
      for (let x = stepX0 + k + 2; x < W; x++) set(x, curY, 0x62, true);
    }

    // Vertical $6a wall down to rightExitY or eastSouthY
    const stopY = rightExitY >= 0 ? rightExitY - 1 : eastSouthY - 1;
    for (let y = curY; y < stopY; y++) {
      set(eastWallX, y, 0x6a, true);
      for (let x = eastWallX + 1; x < W; x++) set(x, y, 0x62, true);
    }

    // Tuck a neat Brynmaer-style flowerbed ($5d + $5b) under the $64 ledge!
    if (ledgeY + 1 < rightBotY && stepX0 - eastStartX >= 2) {
      set(eastStartX, ledgeY + 1, 0x5d, true);
      for (let x = eastStartX + 1; x < stepX0; x++) set(x, ledgeY + 1, 0x5b, true);
      // Crisp $b3 shadow below $5d flush against the rightmost house's bottom wall
      for (let y = ledgeY + 2; y <= rightBotY; y++) {
        if (!blocked[y * W + eastStartX] && grid[y * W + eastStartX] === 0xb2) {
          set(eastStartX, y, 0xb3, false);
        }
      }
    }
  } else {
    // Tight east cliff (Swan / Amazones style!)
    if (eastFlushWithHouse) {
      set(eastStartX, 0, 0x68, true);
      for (let x = eastStartX + 1; x < W; x++) set(x, 0, x === eastStartX + 1 ? 0x68 : 0x62, true);
      for (let y = 1; y <= rightBotY; y++) {
        set(eastStartX, y, 0x66, true);
        if (eastStartX + 1 < W) set(eastStartX + 1, y, 0x68, true);
        for (let x = eastStartX + 2; x < W; x++) set(x, y, 0x62, true);
      }
      // Transition below house: $68 -> $6e -> diagonal to eastWallX -> $6a
      const tY = rightBotY + 1;
      set(eastStartX, tY, 0x68, true);
      for (let x = eastStartX + 1; x < W; x++) set(x, tY, 0x62, true);

      const stopY = rightExitY >= 0 ? rightExitY - 1 : eastSouthY - 1;
      let curY = tY + 1;
      if (eastWallX > eastStartX && curY < stopY) {
        set(eastStartX, curY, 0x6e, true);
        for (let x = eastStartX + 1; x < W; x++) set(x, curY, 0x62, true);
        curY++;
        if (curY < stopY) {
          set(eastStartX, curY, 0xba, true);
          for (let x = eastStartX + 1; x < eastWallX; x++) set(x, curY, 0x64, true);
          set(eastWallX, curY, 0x6e, true);
          for (let x = eastWallX + 1; x < W; x++) set(x, curY, 0x62, true);
          curY++;
        } else if (rightExitY >= 0) {
          // Close the overhang cleanly into the right-exit upper rim (no open sand gap!)
          set(eastStartX, stopY, 0xba, true);
          for (let x = eastStartX + 1; x < W; x++) set(x, stopY, 0x64, true);
        }
      } else if (eastWallX > eastStartX && curY === stopY && rightExitY >= 0) {
        set(eastStartX, stopY, 0xba, true);
        for (let x = eastStartX + 1; x < W; x++) set(x, stopY, 0x64, true);
      }
      for (let y = curY; y < stopY; y++) {
        set(eastWallX, y, 0x6a, true);
        for (let x = eastWallX + 1; x < W; x++) set(x, y, 0x62, true);
      }
    } else {
      // Top alley is right next to east cliff -> straight $6a wall from y=0
      const stopY = rightExitY >= 0 ? rightExitY - 1 : eastSouthY - 1;
      for (let y = 0; y < stopY; y++) {
        set(eastWallX, y, 0x6a, true);
        for (let x = eastWallX + 1; x < W; x++) set(x, y, 0x62, true);
      }
    }
  }

  // East exit opening OR SE cliff corner
  if (rightExitY >= 0) {
    if (grid[(rightExitY - 1) * W + eastWallX] !== 0x64) {
      set(eastWallX, rightExitY - 1, 0xba, true);
      for (let x = eastWallX + 1; x < W; x++) set(x, rightExitY - 1, 0x64, true);
    }
    for (let x = eastWallX; x < W; x++) {
      set(x, rightExitY, 0xb2, false);
      set(x, rightExitY + 1, 0xb2, false);
    }
    const joinY = southRimY[eastWallX - 1];
    set(eastWallX, rightExitY + 2, joinY > rightExitY + 2 ? 0xbc : 0x60, true);
    for (let x = eastWallX + 1; x < W; x++) set(x, rightExitY + 2, 0x60, true);
    for (let y = rightExitY + 3; y < H; y++) {
      if (y < joinY) set(eastWallX, y, 0x6a, true);
      else if (y === joinY) set(eastWallX, y, 0x6c, true);
      else set(eastWallX, y, 0x62, true);
      for (let x = eastWallX + 1; x < W; x++) set(x, y, 0x62, true);
    }
    const rightPos = screensW - 1;
    addScreenExit(rightPos, rightEdge({top: rightExitY, height: 2}));
    placedExits.push({
      origPos: rightExits[0].origPos,
      origType: rightExits[0].origType,
      newPos: rightPos,
      newType: 'edge:right',
    });
    gateNodes.push({x: W - 2, y: rightExitY});
  } else {
    set(eastWallX - 1, eastSouthY - 1, 0xbc, true);
    set(eastWallX, eastSouthY - 1, 0x6c, true);
    for (let x = eastWallX + 1; x < W; x++) set(x, eastSouthY - 1, 0x62, true);
    set(eastWallX - 1, eastSouthY, 0x6c, true);
    for (let x = eastWallX; x < W; x++) set(x, eastSouthY, 0x62, true);
    for (let y = eastSouthY + 1; y < H; y++) {
      for (let x = eastWallX - 1; x < W; x++) set(x, y, 0x62, true);
    }
  }

  // 7c. South Organic Cliff Rim (x = westX + 2 .. eastWallX - 2 or eastWallX - 1)
  const southStartX = westX + 2;
  const southEndX = rightExitY >= 0 ? eastWallX - 1 : eastWallX - 2;
  const rimTile = (x: number) => (x < midX ? 0x61 : 0x60);
  const fillTile = (x: number) => (x < midX ? 0x63 : 0x62);

  for (let x = southStartX; x <= southEndX; x++) {
    const ry = southRimY[x];
    const prevY = southRimY[x - 1];
    const nextY = southRimY[x + 1];

    // Note: when rightExitY >= 0, column eastWallX already renders the ($bc, $6c) step-up into
    // the right-exit cliff rim, so x === eastWallX - 1 must not emit a duplicate ($bc, $6c).
    const stepUpHandledByEastExit = rightExitY >= 0 && x === eastWallX - 1;
    if (nextY === ry - 1 && !stepUpHandledByEastExit) {
      // Step UP going left -> right: ($bc at ry-1, $6c at ry)
      set(x, ry - 1, 0xbc, true);
      set(x, ry, 0x6c, true);
    } else if (prevY === ry - 1) {
      // Step DOWN going left -> right: ($bb at ry-1, $6d at ry)
      set(x, ry - 1, 0xbb, true);
      set(x, ry, 0x6d, true);
    } else {
      set(x, ry, rimTile(x), true);
    }
    for (let y = ry + 1; y < H; y++) {
      set(x, y, fillTile(x), true);
    }
  }

  // 7d. Carve Bottom Exits (exact vanilla Swan cliff shoulders!)
  for (let bi = 0; bi < bottomExitXs.length; bi++) {
    const gx = bottomExitXs[bi];
    const ry = southRimY[gx]; // 11
    const hiY = ry - 1; // 10
    // Left shoulder (gx-3 .. gx-1)
    set(gx - 3, hiY, 0xbc, true);
    set(gx - 3, ry, 0x6c, true);
    set(gx - 2, hiY, rimTile(gx - 2), true);
    set(gx - 2, ry, fillTile(gx - 2), true);
    set(gx - 1, hiY, 0xbb, true);
    for (let y = ry; y < H; y++) {
      set(gx - 3, y, y === ry ? 0x6c : fillTile(gx - 3), true);
      set(gx - 2, y, fillTile(gx - 2), true);
      set(gx - 1, y, 0x6b, true);
    }
    // Walkable grass exit channel (gx, gx+1)
    for (let y = hiY; y < H; y++) {
      set(gx, y, 0xb2, false);
      set(gx + 1, y, 0xb2, false);
    }
    // Right shoulder (gx+2 .. gx+4)
    set(gx + 2, hiY, 0xbc, true);
    set(gx + 3, hiY, rimTile(gx + 3), true);
    set(gx + 4, hiY, 0xbb, true);
    set(gx + 4, ry, 0x6d, true);
    for (let y = ry; y < H; y++) {
      set(gx + 2, y, 0x6a, true);
      set(gx + 3, y, fillTile(gx + 3), true);
      set(gx + 4, y, y === ry ? 0x6d : fillTile(gx + 4), true);
    }

    const sx = Math.floor(gx / 16);
    const tx = gx % 16;
    addScreenExit(sx, bottomEdge({left: tx, width: 2}));
    placedExits.push({
      origPos: bottomExits[bi].origPos,
      origType: bottomExits[bi].origType,
      newPos: sx,
      newType: 'edge:bottom',
    });
    gateNodes.push({x: gx, y: H - 2});
  }

  // 8. Paint Varied Street / Plaza Cobblestone ($b4) — respecting 1-tile grass buffers & $b3 shadows!
  const paintRoad = (x: number, y: number) => {
    if (x <= westX + 1 || x >= eastWallX - 1 || y < 5 || y >= H - 3) return;
    const idx = y * W + x;
    if (blocked[idx] || grid[idx] === 0xb3 || grid[idx] !== 0xb2) return;
    // Never overwrite 1-tile grass buffer of left/right/bottom exits
    if (leftExitY >= 0 && x <= westX + 2) return;
    if (rightExitY >= 0 && x >= eastWallX - 1) return;
    if (bottomExitXs.some(gx => y >= southRimY[gx] - 1 && x >= gx - 1 && x <= gx + 2)) return;
    set(x, y, 0xb4, false);
  };

  const streetStartX = Math.max(westX + 2, buildings[0].x + (isRustic ? 2 : 0));
  const streetEndX = Math.min(eastWallX - 2, eastStartX + (useScenicEastCliff ? 2 : -1));

  if (!isRustic) {
    // Brynmaer / Swan: main cobblestone boulevard with organic width variations / gentle jogs!
    const segLen = Math.max(6, Math.floor((streetEndX - streetStartX) / 3));
    let curTop = 7;
    let curBot = 9;
    for (let x = streetStartX; x <= streetEndX; x++) {
      if ((x - streetStartX) % segLen === 0 && x > streetStartX && x <= streetEndX - 4) {
        curTop = random.pick([6, 7, 7]);
        curBot = random.pick([8, 9, 9]);
      }
      const maxBot = Math.min(curBot, southRimY[x] - 2);
      for (let y = curTop; y <= maxBot; y++) {
        paintRoad(x, y);
      }
    }
    // Connect each non-shed door straight down into the cobblestone street
    for (const [dgx, info] of doorAtX.entries()) {
      if (info.isShed) continue;
      for (let y = info.y + 1; y <= 7; y++) {
        paintRoad(dgx, y);
      }
    }
  } else {
    // Amazones / Sahara: cozy cobblestone plaza pocket(s) + grassy main path!
    const plazaW = random.pick([5, 6, 7]);
    const plazaX = streetStartX + random.nextInt(Math.max(1, streetEndX - streetStartX - plazaW));
    for (let x = plazaX; x < plazaX + plazaW; x++) {
      const maxBot = Math.min(9, southRimY[x] - 2);
      for (let y = 7; y <= maxBot; y++) {
        paintRoad(x, y);
      }
    }
  }

  // 9. Rich Flowerbeds ($5b / $5c / $5e) & Shed Fence ($7f / $3d)!
  const setFlower = (x: number, y: number, tile: number) => {
    if (x <= westX || x >= eastWallX || y < 4 || y >= southRimY[x] - 1) return;
    const idx = y * W + x;
    if (blocked[idx]) return;
    const cur = grid[idx];
    if (tile === 0x5e) {
      if (cur !== 0xb2 && cur !== 0xb3) return;
    } else {
      if (cur !== 0xb2) return;
    }
    set(x, y, tile, true);
  };

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const prev = i > 0 ? buildings[i - 1] : undefined;
    const next = i + 1 < buildings.length ? buildings[i + 1] : undefined;
    const flushPrev = prev != null && !prev.hasShed && prev.x + prev.w === b.x;
    const flushNext = next != null && !b.hasShed && b.x + b.w === next.x;

    // 9a. If this building protrudes south of prev (flushPrev && prev.rightBotY < b.leftBotY):
    //     place bent $5c vertical connector on the jog column (b.x - 1)!
    if (flushPrev && prev.rightBotY < b.leftBotY) {
      const jx = b.x - 1;
      const isDoorCol = doorAtX.has(jx);
      if (!isDoorCol) {
        for (let y = prev.rightBotY + 1; y <= b.leftBotY; y++) {
          setFlower(jx, y, 0x5c);
        }
        setFlower(jx, b.leftBotY + 1, 0x5b);
      }
    }

    // 9b. If prev protrudes south of this building (flushPrev && prev.rightBotY > b.leftBotY):
    //     place $5e shadowed flowerbed directly in the shadow column (b.x, b.leftBotY + 1 .. prev.rightBotY)!
    if (flushPrev && prev.rightBotY > b.leftBotY) {
      const sx = b.x;
      if (!doorAtX.has(sx)) {
        for (let y = b.leftBotY + 1; y <= prev.rightBotY; y++) {
          setFlower(sx, y, 0x5e);
        }
      }
    }

    // 9c. Horizontal $5b flowerbeds directly in front of the main house (never blocking doors or shed door!)
    const fby = b.hostBotY + 1;
    const fxEnd = b.x + b.hostW - (flushNext && !b.hasShed && next.leftBotY > b.rightBotY ? 1 : 0);
    for (let x = b.x; x < fxEnd; x++) {
      if (doorAtX.has(x)) continue;
      // Don't overwrite $5e placed above
      if (grid[fby * W + x] === 0x5e) continue;
      // Keep a small gap next to doors occasionally in rustic towns
      if (isRustic && random.next() < 0.25) continue;
      setFlower(x, fby, 0x5b);
    }

    // 9d. If this building has a shed, ensure NO road touches the shed door
    //     (its dedicated $3d/$7f/$3d right-hand fence column was already placed at shedX + 3 in Step 6).
    if (b.hasShed) {
      const shedX0 = b.x + b.hostW;
      const shedDoorX = shedX0 + 1;
      // Guarantee plain grass in front of shed door
      if (grid[6 * W + shedDoorX] === 0xb4) set(shedDoorX, 6, 0xb2, false);
    }
  }

  // 10. Place Smooth Convex Organic Meadows ($c4..$cc) in open grassy pockets
  const meadowSizes = isWide ? [[4, 3], [5, 3], [3, 3]] : [[4, 3], [3, 3]];
  let meadowsPlaced = 0;
  const maxMeadows = isWide ? 2 : 1;
  for (const [sw, sh] of random.shuffle(meadowSizes)) {
    if (meadowsPlaced >= maxMeadows) break;
    const stamp = makeMeadowStamp(sw, sh);
    const cands: Array<{x: number; y: number}> = [];
    for (let y = 6; y <= H - sh - 3; y++) {
      for (let x = westX + 2; x <= eastWallX - sw - 1; x++) {
        let ok = true;
        for (let dy = -1; dy <= sh && ok; dy++) {
          for (let dx = -1; dx <= sw && ok; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx <= westX || nx >= eastWallX || ny < 5 || ny >= southRimY[nx] - 1) {
              ok = false;
              break;
            }
            const idx = ny * W + nx;
            if (dy >= 0 && dy < sh && dx >= 0 && dx < sw) {
              if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
            } else {
              const t = grid[idx];
              if (blocked[idx] || t === 0xb3 || (t >= 0xc4 && t <= 0xcc)) ok = false;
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

  // Shared edge-exit clearance helper: keeps wells, fences, and stationary NPCs well clear of every exit mouth.
  const isNearEdgeExit = (x: number, y: number, margin: number): boolean => {
    if (leftExitY >= 0 && x <= westX + 1 + margin && y >= leftExitY - margin && y <= leftExitY + 1 + margin) {
      return true;
    }
    if (rightExitY >= 0 && x >= eastWallX - margin && y >= rightExitY - margin && y <= rightExitY + 1 + margin) {
      return true;
    }
    if (topAlleyX.some(ax => x >= ax - margin && x <= ax + 1 + margin && y <= 6 + margin)) {
      return true;
    }
    if (bottomExitXs.some(gx => x >= gx - margin && x <= gx + 1 + margin && y >= southRimY[gx] - 1 - margin)) {
      return true;
    }
    return false;
  };

  // 11. Place a Cozy Well ($3c/$b6) on open grass with walkable neighbors, >= 3 tiles from all edge exits
  const wellCands: Array<{x: number; y: number}> = [];
  for (let y = 7; y <= 9; y++) {
    for (let x = westX + 2; x <= eastWallX - 3; x++) {
      if (isNearEdgeExit(x, y, 3) || isNearEdgeExit(x + 1, y, 3)) continue;
      if (doorAtX.has(x) || doorAtX.has(x + 1)) continue;
      const idx = y * W + x;
      if (y >= southRimY[x] - 1 || y >= southRimY[x + 1] - 1) continue;
      if (!blocked[idx] && !blocked[idx + 1] && grid[idx] === 0xb2 && grid[idx + 1] === 0xb2 &&
          !blocked[idx - W] && !blocked[idx + W] && !blocked[idx + 1 - W] && !blocked[idx + 1 + W] &&
          !blocked[idx - 1] && !blocked[idx + 2]) {
        wellCands.push({x, y});
      }
    }
  }
  if (wellCands.length > 0) {
    const spot = random.pick(wellCands);
    set(spot.x, spot.y, 0x3c, true);
    set(spot.x + 1, spot.y, 0xb6, false);
  }

  // 12. Place 1–2 neat contiguous $3d fence runs (length 2..4, NEVER isolated 1-tile stubs or near exits/$b3)
  let fencesPlaced = 0;
  const maxFences = isWide ? 2 : 1;
  for (let attempt = 0; attempt < 25 && fencesPlaced < maxFences; attempt++) {
    const len = random.pick([2, 3, 4]);
    const fy = random.pick([6, 9, 10]);
    const fx = westX + 2 + random.nextInt(Math.max(1, eastWallX - westX - len - 3));
    let ok = true;
    for (let k = -1; k <= len; k++) {
      const x = fx + k;
      if (x <= westX + 1 || x >= eastWallX - 1 || fy >= southRimY[x] - 1) { ok = false; break; }
      const idx = fy * W + x;
      if (k >= 0 && k < len) {
        if (blocked[idx] || grid[idx] !== 0xb2) { ok = false; break; }
        // Never block directly in front of a door, within 3 tiles of any edge exit, or adjacent to $b3
        if (doorAtX.has(x) || isNearEdgeExit(x, fy, 3)) { ok = false; break; }
        if (grid[idx - W] === 0xb3 || grid[idx + W] === 0xb3) { ok = false; break; }
      } else {
        if (blocked[idx] || grid[idx] === 0xb3) { ok = false; break; }
      }
    }
    if (ok) {
      for (let k = 0; k < len; k++) set(fx + k, fy, 0x3d, true);
      fencesPlaced++;
    }
  }

  // 13. Subtle grass/flower accents ($de / $c3), never above walk-behind roofs/chimneys
  for (let y = 5; y < H - 2; y++) {
    for (let x = westX + 1; x < eastWallX; x++) {
      const idx = y * W + x;
      if (blocked[idx] || grid[idx] !== 0xb2) continue;
      const below1 = y + 1 < H ? grid[(y + 1) * W + x] : 0;
      const below2 = y + 2 < H ? grid[(y + 2) * W + x] : 0;
      if (ROOF_OR_CHIMNEY_TILES.has(below1) || ROOF_OR_CHIMNEY_TILES.has(below2)) continue;
      if (random.next() < 0.09) {
        grid[idx] = random.next() < 0.55 ? 0xde : 0xc3;
      }
    }
  }

  // 14. Full 4-neighbor BFS connectivity verification across all gates & doors!
  if (!verifyTownConnectivity(grid, blocked, W, H, [...gateNodes, ...allDoorNodes], isWalkable)) {
    return undefined;
  }

  // 15. Collect clean walkable NPC plaza tiles: 3x3 open clearance (never a 1–2 tile bottleneck),
  //     clear of doors, and at least 3 tiles (fallback 2 tiles) clear of every edge exit mouth.
  const isNearDoor = (x: number, y: number): boolean => {
    for (const [dgx, info] of doorAtX.entries()) {
      if (Math.abs(x - dgx) <= 1 && y <= info.y + 2) return true;
    }
    return false;
  };
  const isOpen3x3 = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const idx = (y + dy) * W + (x + dx);
        if (blocked[idx] || !isWalkable(grid[idx])) return false;
      }
    }
    return true;
  };
  const collectPlazas = (exitMargin: number): Array<{pos: Pos; tile: number}> => {
    const out: Array<{pos: Pos; tile: number}> = [];
    for (let y = 6; y <= 10; y++) {
      for (let x = westX + 2; x < eastWallX - 1; x++) {
        if (isNearEdgeExit(x, y, exitMargin) || isNearDoor(x, y)) continue;
        if (!isOpen3x3(x, y)) continue;
        const pos = Math.floor(x / 16);
        const tile = (y << 4) | (x % 16);
        out.push({pos, tile});
      }
    }
    return out;
  };
  let walkablePlazas = collectPlazas(3);
  if (walkablePlazas.length < 4) walkablePlazas = collectPlazas(2);
  if (walkablePlazas.length < 4) return undefined;

  return {grid, screenExits, placedExits, walkablePlazas};
}
