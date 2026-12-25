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
  CLEAN_GARDEN_SMALL,
  CLEAN_LAKE_STAMP,
  CLEAN_RINGED_WELL,
  drawProceduralHouse,
  drawProceduralShed,
  MEADOW_STAMPS,
  ROOF_OR_CHIMNEY_TILES,
  stampScenicTiles,
  verifyTownConnectivity,
} from './house';
import {DrawnHouse, ProceduralDoorSpec, TownBuildParams, TownBuildResult} from './types';

interface VillageParcel {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  southRoadY?: number;
  sideRoadX?: number;
  isNorth: boolean;
}

type VillageTopology =
  | 'center_island'
  | 's_bend'
  | 'offcenter_avenue'
  | 'staggered_cross';

export interface VillageBuildOptions extends TownBuildParams {
  isLeaf: boolean;
  isGoa: boolean;
}

/**
 * Schematic-driven procedural Walled Village generator (Leaf, Joel, Goa).
 * Supports 3..8 doors, explicit `shedCount` (0 or 1), and 0..2 exits per side (N/S/E/W,
 * one per screen edge) across 4 distinct road & parcel topologies.
 */
export function buildProceduralVillage(opts: VillageBuildOptions): TownBuildResult | undefined {
  const {W, H, isLeaf, isGoa, edgeExits, doorSpecs, shedCount, isWalkable, random} = opts;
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
  const paintRoad = (x: number, y: number) => {
    if (x < 2 || x > W - 4 || y < 4 || y > H - 4) return;
    set(x, y, x === 2 ? 0xb5 : 0xb4, false);
  };
  const paintRoadRect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        paintRoad(x, y);
      }
    }
  };
  const addScreenExit = (pos: Pos, ex: Connection) => {
    let list = screenExits.get(pos);
    if (!list) { list = []; screenExits.set(pos, list); }
    list.push(ex);
  };

  const topExits = edgeExits.filter(e => e.origType === 'edge:top');
  const bottomExits = edgeExits.filter(e => e.origType === 'edge:bottom');
  const leftExits = edgeExits.filter(e => e.origType === 'edge:left');
  const rightExits = edgeExits.filter(e => e.origType === 'edge:right');
  const hasLeftExit = leftExits.length > 0;
  const hasRightExit = rightExits.length > 0;
  const hasBottomExit = bottomExits.length > 0;

  // 1. Perimeter walls (exact vanilla Leaf/Joel/Goa 3D stonework, including $70 thin line!)
  const southWallTop = isLeaf ? H - 1 : H - 2;
  for (let x = 0; x < W; x++) {
    set(x, 0, 0x9e, true);
    set(x, 1, 0x71, true);
    set(x, 2, (x % 7 === 3) ? 0x9d : 0x72, true);
    if (isLeaf) {
      set(x, H - 1, 0xfb, true);
    } else {
      set(x, H - 2, 0xfb, true);
      set(x, H - 1, 0x71, true);
    }
  }
  for (let y = 0; y < H; y++) {
    set(0, y, 0x67, true);
    set(1, y, 0x70, true);
    set(W - 2, y, 0x70, true);
    set(W - 1, y, 0x66, true);
  }
  for (let y = 3; y < southWallTop; y++) {
    set(2, y, 0xb3, false);
  }
  set(1, 0, 0xa0, true); set(2, 0, 0x9f, true); set(2, 1, 0x73, true); set(2, 2, 0x74, true);
  set(W - 2, 0, 0xa0, true); set(W - 3, 2, 0x76, true);
  set(1, H - 1, 0x77, true); set(W - 2, H - 1, 0x77, true);
  if (!isLeaf) {
    set(1, H - 2, 0x77, true); set(W - 2, H - 2, 0x77, true);
  }

  // 2. Choose one of 4 distinct road & parcel topologies
  const topology: VillageTopology = random.pick([
    'center_island',
    's_bend',
    'offcenter_avenue',
    'staggered_cross',
  ]);

  const roadBot = isLeaf ? H - 4 : H - 5;
  const westRoadMinX = hasLeftExit ? 3 : 2;
  const eastRoadMaxX = W - 4;

  let vxNorth = 14;
  let vxSouth = 14;
  let hyWest = 12;
  let hyEast = 12;
  const parcels: VillageParcel[] = [];
  let plazaCenter: {x: number; y: number} | undefined;

  if (topology === 'center_island') {
    const topRingY = 11;
    const botRingY = 24;
    const leftRingX = 4;
    const rightRingX = 26;
    vxNorth = random.pick([13, 14, 16, 17]);
    vxSouth = random.pick([13, 14, 16, 17]);
    hyWest = topRingY;
    hyEast = topRingY;

    paintRoadRect(vxNorth, 4, vxNorth + 1, topRingY + 1);
    paintRoadRect(leftRingX, topRingY, rightRingX + 1, topRingY + 1);
    paintRoadRect(leftRingX, botRingY, rightRingX + 1, botRingY + 1);
    paintRoadRect(leftRingX, topRingY, leftRingX + 1, botRingY + 1);
    paintRoadRect(rightRingX, topRingY, rightRingX + 1, botRingY + 1);
    if (hasBottomExit) paintRoadRect(vxSouth, botRingY, vxSouth + 1, roadBot);

    parcels.push({x0: 3, x1: vxNorth - 2, y0: 3, y1: topRingY - 1, southRoadY: topRingY, isNorth: true});
    parcels.push({x0: vxNorth + 3, x1: eastRoadMaxX - 1, y0: 3, y1: topRingY - 1, southRoadY: topRingY, isNorth: true});

    const useSingleCenter = doorSpecs.length <= 6 && random.next() < 0.7;
    if (useSingleCenter) {
      parcels.push({x0: 9, x1: 22, y0: 14, y1: botRingY - 2, southRoadY: botRingY, isNorth: false});
    } else if (random.next() < 0.5) {
      parcels.push({x0: 7, x1: 16, y0: 14, y1: botRingY - 2, southRoadY: botRingY, isNorth: false});
      parcels.push({x0: 19, x1: 24, y0: 14, y1: botRingY - 2, southRoadY: botRingY, isNorth: false});
    } else {
      parcels.push({x0: 7, x1: 12, y0: 14, y1: botRingY - 2, southRoadY: botRingY, isNorth: false});
      parcels.push({x0: 15, x1: 24, y0: 14, y1: botRingY - 2, southRoadY: botRingY, isNorth: false});
    }
  } else if (topology === 's_bend') {
    const flip = random.next() < 0.5;
    vxNorth = flip ? 11 : 18;
    vxSouth = flip ? 17 : 11;
    hyWest = 12;
    hyEast = 12;
    const botRoadY = 24;

    paintRoadRect(vxNorth, 4, vxNorth + 1, hyWest + 1);
    paintRoadRect(westRoadMinX, hyWest, eastRoadMaxX, hyWest + 1);
    paintRoadRect(vxSouth, hyWest, vxSouth + 1, botRoadY + 1);
    paintRoadRect(5, botRoadY, eastRoadMaxX, botRoadY + 1);
    if (hasBottomExit) paintRoadRect(vxSouth, botRoadY, vxSouth + 1, roadBot);

    const seMaxX = hasRightExit ? W - 6 : eastRoadMaxX - 1;
    const swMinX = hasLeftExit ? 6 : 3;
    parcels.push({x0: 3, x1: vxNorth - 2, y0: 3, y1: hyWest - 1, southRoadY: hyWest, isNorth: true});
    parcels.push({x0: vxNorth + 3, x1: eastRoadMaxX - 1, y0: 3, y1: hyEast - 1, southRoadY: hyEast, isNorth: true});
    parcels.push({x0: swMinX, x1: vxSouth - 2, y0: hyWest + 3, y1: botRoadY - 2, southRoadY: botRoadY, isNorth: false});
    parcels.push({x0: vxSouth + 3, x1: seMaxX, y0: hyEast + 3, y1: botRoadY - 2, southRoadY: botRoadY, isNorth: false});
  } else if (topology === 'offcenter_avenue') {
    const westSide = random.next() < 0.5;
    hyWest = 12 + random.nextInt(2);
    hyEast = hyWest;
    const seMaxX = hasRightExit ? W - 6 : eastRoadMaxX - 1;
    const swMinX = hasLeftExit ? 6 : 3;

    if (westSide) {
      vxNorth = 11;
      vxSouth = 11;
      paintRoadRect(vxNorth, 4, vxNorth + 1, roadBot);
      paintRoadRect(westRoadMinX, hyWest, eastRoadMaxX, hyWest + 1);
    } else {
      vxNorth = 18;
      vxSouth = 17;
      paintRoadRect(vxNorth, 4, vxNorth + 1, hyWest + 1);
      paintRoadRect(vxSouth, hyWest, vxSouth + 1, roadBot);
      paintRoadRect(westRoadMinX, hyWest, eastRoadMaxX, hyWest + 1);
    }
    parcels.push({x0: 3, x1: vxNorth - 2, y0: 3, y1: hyWest - 1, southRoadY: hyWest, isNorth: true});
    parcels.push({x0: vxNorth + 3, x1: eastRoadMaxX - 1, y0: 3, y1: hyEast - 1, southRoadY: hyEast, isNorth: true});
    parcels.push({x0: swMinX, x1: vxSouth - 2, y0: hyWest + 3, y1: roadBot - 1, sideRoadX: vxSouth, isNorth: false});
    parcels.push({x0: vxSouth + 3, x1: seMaxX, y0: hyEast + 3, y1: roadBot - 1, sideRoadX: vxSouth + 1, isNorth: false});
  } else {
    const flip = random.next() < 0.5;
    vxNorth = flip ? 13 : 16;
    vxSouth = flip ? 16 : 13;
    hyWest = 12;
    hyEast = 12 + random.pick([0, 1, 2]);
    const hyMin = Math.min(hyWest, hyEast);
    const hyMax = Math.max(hyWest, hyEast);
    const botRoadY = 24;

    paintRoadRect(vxNorth, 4, vxNorth + 1, hyMax + 1);
    paintRoadRect(vxSouth, hyMin, vxSouth + 1, roadBot);
    paintRoadRect(westRoadMinX, hyWest, Math.max(vxNorth, vxSouth) + 1, hyWest + 1);
    paintRoadRect(Math.min(vxNorth, vxSouth), hyEast, eastRoadMaxX, hyEast + 1);
    paintRoadRect(5, botRoadY, eastRoadMaxX, botRoadY + 1);

    if (hyWest === hyEast && random.next() < 0.6) {
      const px0 = Math.min(vxNorth, vxSouth);
      const px1 = Math.max(vxNorth, vxSouth) + 1;
      paintRoadRect(px0, hyWest - 1, px1, hyWest + 2);
      plazaCenter = {x: Math.floor((px0 + px1) / 2), y: hyWest};
    }

    const seMaxX = hasRightExit ? W - 6 : eastRoadMaxX - 1;
    const swMinX = hasLeftExit ? 6 : 3;
    parcels.push({x0: 3, x1: vxNorth - 2, y0: 3, y1: hyWest - 1, southRoadY: hyWest, isNorth: true});
    parcels.push({x0: vxNorth + 3, x1: eastRoadMaxX - 1, y0: 3, y1: hyEast - 1, southRoadY: hyEast, isNorth: true});
    parcels.push({x0: swMinX, x1: vxSouth - 2, y0: hyWest + 3, y1: botRoadY - 2, southRoadY: botRoadY, isNorth: false});
    parcels.push({x0: vxSouth + 3, x1: seMaxX, y0: hyEast + 3, y1: botRoadY - 2, southRoadY: botRoadY, isNorth: false});
  }

  // 3. Exact 3D Gate Carvers for N / S / E / W — supports 1 OR 2 exits per side (1 per screen edge!),
  //    all with a clean 1-tile $b2 grass buffer!
  const gateNodes: Array<{x: number; y: number}> = [];

  const carveTopGate = (ex: {origPos: Pos; origType: ConnectionType}, gx: number) => {
    const sx = gx >= 16 ? 1 : 0;
    const tx = gx % 16;
    set(gx - 1, 0, 0x77, true); set(gx - 1, 1, 0x70, true); set(gx - 1, 2, 0x75, true);
    set(gx + 2, 0, 0x77, true); set(gx + 2, 1, 0x71, true); set(gx + 2, 2, 0x72, true);
    for (let y = 0; y <= 2; y++) {
      set(gx, y, 0xb3, false);
      set(gx + 1, y, 0xb2, false);
    }
    set(gx, 3, 0xb2, false);
    set(gx + 1, 3, 0xb2, false);
    paintRoadRect(Math.min(gx, vxNorth), 4, Math.max(gx + 1, vxNorth + 1), 4);
    gateNodes.push({x: gx + 1, y: 2});
    addScreenExit(sx, topEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sx, newType: 'edge:top'});
  };

  const carveBottomGate = (ex: {origPos: Pos; origType: ConnectionType}, gx: number) => {
    const sx = gx >= 16 ? 1 : 0;
    const tx = gx % 16;
    set(gx - 1, H - 2, 0xf0, false);
    set(gx + 2, H - 2, 0xf0, false); set(gx + 3, H - 2, 0xfc, false);
    set(gx - 1, H - 1, 0x70, true);
    set(gx + 2, H - 1, 0x70, true); set(gx + 3, H - 1, 0x73, true);
    paintRoadRect(Math.min(gx, vxSouth), roadBot, Math.max(gx + 1, vxSouth + 1), roadBot);
    for (let y = roadBot + 1; y < H; y++) {
      set(gx, y, y === H - 1 ? 0xb3 : 0xb2, false);
      set(gx + 1, y, 0xb2, false);
    }
    gateNodes.push({x: gx + 1, y: H - 2});
    addScreenExit((1 << 4) | sx, bottomEdge({left: tx, width: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (1 << 4) | sx, newType: 'edge:bottom'});
  };

  const carveRightGate = (ex: {origPos: Pos; origType: ConnectionType}, gy: number) => {
    const sy = Math.floor(gy / 15);
    const ty = gy % 15;
    set(W - 2, gy - 3, 0x77, true); set(W - 1, gy - 3, 0x77, true);
    set(W - 2, gy - 2, 0x71, true); set(W - 1, gy - 2, 0x71, true);
    set(W - 2, gy - 1, 0x72, true); set(W - 1, gy - 1, 0x72, true);
    for (let x = W - 2; x < W; x++) {
      set(x, gy, 0xb2, false);
      set(x, gy + 1, 0xb2, false);
    }
    set(W - 2, gy + 2, 0xf0, false); set(W - 1, gy + 2, 0xfc, false);
    set(W - 2, gy + 3, 0x70, true);  set(W - 1, gy + 3, 0x73, true);
    set(W - 2, gy + 4, 0x70, true);  set(W - 1, gy + 4, 0x74, true);
    const connX = topology === 'center_island' ? 26 : W - 5;
    paintRoadRect(connX, Math.min(hyEast, gy), W - 4, Math.max(hyEast + 1, gy + 1));
    set(W - 3, gy, 0xb2, false);
    set(W - 3, gy + 1, 0xb2, false);
    gateNodes.push({x: W - 2, y: gy});
    addScreenExit((sy << 4) | 1, rightEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: (sy << 4) | 1, newType: 'edge:right'});
  };

  const carveLeftGate = (ex: {origPos: Pos; origType: ConnectionType}, gy: number) => {
    const sy = Math.floor(gy / 15);
    const ty = gy % 15;
    set(0, gy - 3, 0x77, true); set(1, gy - 3, 0x77, true);
    set(0, gy - 2, 0x71, true); set(1, gy - 2, 0x71, true);
    set(0, gy - 1, 0x72, true); set(1, gy - 1, 0x72, true);
    for (let x = 0; x <= 1; x++) {
      set(x, gy, 0xb2, false);
      set(x, gy + 1, 0xb2, false);
    }
    set(0, gy + 2, 0xfc, false); set(1, gy + 2, 0xf0, false);
    set(0, gy + 3, 0x73, true);  set(1, gy + 3, 0x70, true);
    set(0, gy + 4, 0x74, true);  set(1, gy + 4, 0x70, true);
    set(2, gy, 0xb2, false);
    set(2, gy + 1, 0xb2, false);
    paintRoadRect(3, Math.min(hyWest, gy), 4, Math.max(hyWest + 1, gy + 1));
    gateNodes.push({x: 1, y: gy});
    addScreenExit(sy << 4, leftEdge({top: ty, height: 2}));
    placedExits.push({origPos: ex.origPos, origType: ex.origType, newPos: sy << 4, newType: 'edge:left'});
  };

  if (topExits.length === 1) {
    carveTopGate(topExits[0], vxNorth === 15 ? 16 : vxNorth);
  } else if (topExits.length >= 2) {
    carveTopGate(topExits[0], Math.min(13, Math.max(5, vxNorth - 4)));
    carveTopGate(topExits[1], Math.max(17, Math.min(25, vxNorth + 4)));
  }

  if (bottomExits.length === 1) {
    carveBottomGate(bottomExits[0], vxSouth === 15 ? 14 : vxSouth);
  } else if (bottomExits.length >= 2) {
    carveBottomGate(bottomExits[0], Math.min(13, Math.max(5, vxSouth - 4)));
    carveBottomGate(bottomExits[1], Math.max(17, Math.min(25, vxSouth + 4)));
  }

  if (rightExits.length === 1) {
    carveRightGate(rightExits[0], Math.max(18, Math.min(21, hyEast + 5)));
  } else if (rightExits.length >= 2) {
    carveRightGate(rightExits[0], 7);
    carveRightGate(rightExits[1], Math.max(18, Math.min(21, hyEast + 5)));
  }

  if (leftExits.length === 1) {
    carveLeftGate(leftExits[0], Math.max(18, Math.min(21, hyWest + 5)));
  } else if (leftExits.length >= 2) {
    carveLeftGate(leftExits[0], 7);
    carveLeftGate(leftExits[1], Math.max(18, Math.min(21, hyWest + 5)));
  }

  // 4. Flexible cluster partitioner honoring explicit `shedCount` (0 or 1)!
  type ClusterKind = 'house+shed' | 'house+gabled' | 'double' | 'single';
  const shuffledDoors = random.shuffle([...doorSpecs]);
  const clusters: Array<{kind: ClusterKind; doors: ProceduralDoorSpec[]}> = [];

  const takeShedDoor = (): ProceduralDoorSpec => {
    const explicitIdx = shuffledDoors.findIndex(d => d.isShed);
    if (explicitIdx >= 0) return shuffledDoors.splice(explicitIdx, 1)[0];
    const idx = shuffledDoors.findIndex(d => !d.signTile);
    return idx >= 0 ? shuffledDoors.splice(idx, 1)[0] : shuffledDoors.pop()!;
  };

  const wantShed = shedCount != null ? shedCount > 0 : (isLeaf || random.next() < 0.45);
  if (wantShed && shuffledDoors.length >= 2) {
    const shedSpec = takeShedDoor();
    const hostSpec = shuffledDoors.shift()!;
    clusters.push({kind: 'house+shed', doors: [hostSpec, shedSpec]});
  }

  const targetMaxClusters = parcels.length;
  const pairKinds: ClusterKind[] = random.shuffle(['house+gabled', 'double']);
  let pairIdx = 0;

  while (
    shuffledDoors.length >= 2 &&
    (clusters.length + shuffledDoors.length > targetMaxClusters ||
      (clusters.length === 0 && shuffledDoors.length >= 5 && random.next() < 0.85))
  ) {
    const kind = pairKinds[pairIdx % pairKinds.length];
    pairIdx++;
    clusters.push({kind, doors: [shuffledDoors.shift()!, shuffledDoors.shift()!]});
  }
  while (shuffledDoors.length > 0) {
    clusters.push({kind: 'single', doors: [shuffledDoors.shift()!]});
  }
  if (clusters.length > parcels.length) return undefined;

  const clusterNeedW = (k: ClusterKind) =>
    k === 'house+gabled' ? 9 : k === 'house+shed' ? 8 : k === 'double' ? 7 : 5;
  const clusterNeedH = (k: ClusterKind) => (k === 'house+gabled' ? 8 : 6);

  const parcelOrder = random.shuffle(parcels.map((_, i) => i));
  const parcelClusters = new Map<number, typeof clusters[number]>();
  const sortedClusters = [...clusters].sort(
    (a, b) => (clusterNeedW(b.kind) * 10 + clusterNeedH(b.kind)) - (clusterNeedW(a.kind) * 10 + clusterNeedH(a.kind)),
  );
  const usedParcels = new Set<number>();
  for (const cl of sortedClusters) {
    const needW = clusterNeedW(cl.kind);
    const needH = clusterNeedH(cl.kind);
    const pick = parcelOrder.find(pi => {
      if (usedParcels.has(pi)) return false;
      const p = parcels[pi];
      return (p.x1 - p.x0 + 1) >= needW && (p.y1 - p.y0 + 1) >= needH;
    });
    if (pick == null) return undefined;
    usedParcels.add(pick);
    parcelClusters.set(pick, cl);
  }

  const allDoorNodes: Array<{x: number; y: number}> = [];
  const houseShadowCols: Array<{x: number; y0: number; y1: number}> = [];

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
        if (sx < W - 2 && !blocked[sy * W + sx] && grid[sy * W + sx] === 0xb2) {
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
      out.push({dgx, dgy, isShed: Boolean(house.isShed)});
    }
    return out;
  };

  const setFlower = (x: number, y: number, tile: number) => {
    if (x < 3 || x > W - 4 || y < 3 || y >= southWallTop) return;
    const cur = grid[y * W + x];
    if (cur === 0xb4 || cur === 0xb5 || blocked[y * W + x]) return;
    set(x, y, tile, true);
  };

  // 5. Draw & place each cluster inside its parcel
  const houseStyles = random.shuffle(['red', 'red', 'green', 'red'] as const);
  let styleIdx = 0;
  let fencedYardsPlaced = 0;

  for (let pi = 0; pi < parcels.length; pi++) {
    const p = parcels[pi];
    const cl = parcelClusters.get(pi);
    const availW = p.x1 - p.x0 + 1;
    const availH = p.y1 - p.y0 + 1;

    if (!cl) {
      const stamp = random.pick([CLEAN_LAKE_STAMP, CLEAN_RINGED_WELL, CLEAN_GARDEN_SMALL]);
      const sw = stamp[0].length;
      const sh = stamp.length;
      if (availW >= sw && availH >= sh) {
        const sx = p.x0 + Math.floor((availW - sw) / 2);
        const sy = p.y0 + Math.floor((availH - sh) / 2);
        stampScenicTiles(grid, blocked, W, sx, sy, stamp);
      }
      continue;
    }

    const placedDoorsInParcel: Array<{dgx: number; dgy: number; isShed: boolean}> = [];
    let clusterX0 = p.x0;
    let clusterX1 = p.x0;
    let clusterBotY = p.y0;

    if (cl.kind === 'house+shed') {
      const hostW = Math.min(7, Math.max(5, availW - 3));
      const hostStyle = houseStyles[styleIdx++ % houseStyles.length];
      const hostRoofRows = availH >= 8 ? 3 : 2;
      const host = drawProceduralHouse({
        style: hostStyle,
        w: hostW,
        roofRows: hostRoofRows,
        doors: [cl.doors[0]],
        stoneFoundation: random.next() < 0.25,
        distressed: random.next() < 0.4,
        random,
      });
      const shed = drawProceduralShed(cl.doors[1]);
      const totalW = host.w + shed.w;
      const px = p.x0 + Math.floor(Math.max(0, availW - totalW) / 2);
      const minHostY = Math.max(p.y0, p.y0 + shed.h + 1 - host.h);
      const hostY = p.isNorth ? minHostY : Math.max(minHostY, p.y1 - host.h - 1);
      const shedY = hostY + host.h - shed.h - 1;
      if (shedY < p.y0 || hostY + host.h > p.y1 + 1) return undefined;

      placedDoorsInParcel.push(...stampDrawnHouse(host, px, hostY, false));
      const fx = px + totalW;
      const useFlushFence = fx <= p.x1 && !blocked[shedY * W + fx] && grid[shedY * W + fx] === 0xb2;
      placedDoorsInParcel.push(...stampDrawnHouse(shed, px + host.w, shedY, !useFlushFence));

      if (useFlushFence) {
        for (let fy = Math.max(p.y0, shedY); fy <= Math.min(p.y1, hostY + host.h); fy++) {
          if (grid[fy * W + fx] === 0xb4 || grid[fy * W + fx] === 0xb5 || blocked[fy * W + fx]) continue;
          const isShedWallRow = fy >= shedY + 3 && fy <= shedY + 5;
          set(fx, fy, isShedWallRow ? 0x7f : 0x3d, true);
        }
      }

      const fby = hostY + host.h;
      for (let x = px; x < px + host.w; x++) {
        if (placedDoorsInParcel.some(d => d.dgx === x)) continue;
        if (isGoa && placedDoorsInParcel.some(d => d.dgx + 1 === x)) continue;
        setFlower(x, fby, 0x5b);
      }
      clusterX0 = px;
      clusterX1 = px + totalW - 1;
      clusterBotY = fby;
    } else if (cl.kind === 'house+gabled') {
      const hostW = Math.min(6, Math.max(5, availW - 4));
      const host = drawProceduralHouse({
        style: 'green',
        w: hostW,
        roofRows: 2,
        doors: [cl.doors[0]],
        distressed: random.next() < 0.35,
        random,
      });
      // Gabled sits 1 row further south than host -> protruding in front, so unshadowed left wall!
      const gabled = drawProceduralHouse({
        style: 'gabled',
        w: 4,
        doors: [cl.doors[1]],
        leftShadowed: false,
        distressed: random.next() < 0.4,
        random,
      });
      const totalW = host.w + gabled.w;
      const px = p.x0 + Math.floor(Math.max(0, availW - totalW) / 2);
      const gabledY = p.isNorth ? p.y0 : Math.max(p.y0, p.y1 - gabled.h);
      const hostY = gabledY + gabled.h - host.h - 1;
      if (hostY < p.y0 || gabledY + gabled.h > p.y1 + 1) return undefined;

      placedDoorsInParcel.push(...stampDrawnHouse(host, px, hostY, false));
      placedDoorsInParcel.push(...stampDrawnHouse(gabled, px + host.w, gabledY, true));

      const hostBot = hostY + host.h;
      const gabledBot = gabledY + gabled.h;
      for (let x = px; x < px + host.w - 1; x++) {
        if (placedDoorsInParcel.some(d => d.dgx === x)) continue;
        setFlower(x, hostBot, 0x5b);
      }
      if (!placedDoorsInParcel.some(d => d.dgx === px + host.w - 1)) {
        setFlower(px + host.w - 1, hostBot, 0x5c);
      }
      for (let x = px + host.w - 1; x < px + totalW; x++) {
        if (placedDoorsInParcel.some(d => d.dgx === x)) continue;
        if (isGoa && placedDoorsInParcel.some(d => d.dgx + 1 === x)) continue;
        setFlower(x, gabledBot, 0x5b);
      }
      clusterX0 = px;
      clusterX1 = px + totalW - 1;
      clusterBotY = gabledBot;
    } else if (cl.kind === 'double') {
      const hw = Math.min(8, Math.max(7, availW - 1));
      const style = houseStyles[styleIdx++ % houseStyles.length];
      const house = drawProceduralHouse({
        style,
        w: hw,
        roofRows: Math.min(3, Math.max(2, availH - 5)),
        doors: cl.doors,
        stoneFoundation: random.next() < 0.35,
        distressed: random.next() < 0.35,
        random,
      });
      const px = p.x0 + Math.floor(Math.max(0, availW - house.w) / 2);
      const py = p.isNorth ? p.y0 : Math.max(p.y0, p.y1 - house.h - 1);
      placedDoorsInParcel.push(...stampDrawnHouse(house, px, py, true));

      const fby = py + house.h;
      for (let x = px; x < px + house.w; x++) {
        if (placedDoorsInParcel.some(d => d.dgx === x)) continue;
        if (isGoa && placedDoorsInParcel.some(d => d.dgx + 1 === x)) continue;
        setFlower(x, fby, 0x5b);
      }
      clusterX0 = px;
      clusterX1 = px + house.w - 1;
      clusterBotY = fby;
    } else {
      const hw = Math.min(7, Math.max(5, Math.min(availW, 5 + random.nextInt(3))));
      const style = houseStyles[styleIdx++ % houseStyles.length];
      const house = drawProceduralHouse({
        style,
        w: hw,
        roofRows: Math.min(3, Math.max(2, availH - 5)),
        doors: [cl.doors[0]],
        stoneFoundation: random.next() < 0.3,
        distressed: random.next() < 0.45,
        random,
      });
      const px = p.x0 + Math.floor(Math.max(0, availW - house.w) / 2);
      const py = p.isNorth ? p.y0 : Math.max(p.y0, p.y1 - house.h - 1);
      placedDoorsInParcel.push(...stampDrawnHouse(house, px, py, true));

      const fby = py + house.h;
      for (let x = px; x < px + house.w; x++) {
        if (placedDoorsInParcel.some(d => d.dgx === x)) continue;
        if (isGoa && placedDoorsInParcel.some(d => d.dgx + 1 === x)) continue;
        setFlower(x, fby, 0x5b);
      }
      clusterX0 = px;
      clusterX1 = px + house.w - 1;
      clusterBotY = fby;
    }

    for (const d of placedDoorsInParcel) {
      if (d.isShed) continue;
      if (p.southRoadY != null) {
        for (let y = d.dgy + 1; y <= p.southRoadY; y++) {
          set(d.dgx, y, 0xb4, false);
        }
      } else if (p.sideRoadX != null) {
        const walkY = Math.min(roadBot, Math.max(d.dgy + 2, clusterBotY + 1));
        for (let y = d.dgy + 1; y <= walkY; y++) {
          set(d.dgx, y, 0xb4, false);
        }
        const x0 = Math.min(d.dgx, p.sideRoadX);
        const x1 = Math.max(d.dgx, p.sideRoadX);
        for (let x = x0; x <= x1; x++) {
          if (!blocked[walkY * W + x]) set(x, walkY, 0xb4, false);
        }
      }
    }

    if (fencedYardsPlaced < 2 && random.next() < 0.65) {
      const fy = p.southRoadY != null ? p.southRoadY - 1 : clusterBotY + 2;
      if (fy > clusterBotY && fy < southWallTop - 1) {
        const fx0 = Math.max(p.x0, clusterX0);
        const fx1 = Math.min(p.x1, clusterX1 + 1);
        const fenceMask: boolean[] = [];
        for (let x = fx0; x <= fx1; x++) {
          const nearDoor = placedDoorsInParcel.some(d => !d.isShed && Math.abs(x - d.dgx) <= 1);
          fenceMask.push(!nearDoor && !blocked[fy * W + x] && grid[fy * W + x] === 0xb2);
        }
        let placedCount = 0;
        let run = 0;
        for (let i = 0; i <= fenceMask.length; i++) {
          if (i < fenceMask.length && fenceMask[i]) {
            run++;
          } else {
            if (run >= 2) {
              for (let k = i - run; k < i; k++) {
                set(fx0 + k, fy, 0x3d, true);
                placedCount++;
              }
            }
            run = 0;
          }
        }
        if (placedCount >= 2 && clusterX0 - 1 >= p.x0) {
          const lx = clusterX0 - 1;
          for (let y = Math.max(p.y0 + 1, clusterBotY - 4); y <= fy; y++) {
            if (!blocked[y * W + lx] && grid[y * W + lx] === 0xb2) {
              set(lx, y, 0x3d, true);
            }
          }
        }
        if (placedCount >= 2) fencedYardsPlaced++;
      }
    }
  }

  // 6. Shadowed flowers ($5e) & shadowed fence ($7f) in house right-side $b3 shadow columns
  for (const sc of houseShadowCols) {
    if (random.next() < 0.55) {
      const maxLen = sc.y1 - sc.y0 + 1;
      const tile = random.next() < 0.7 ? 0x5e : 0x7f;
      const count = tile === 0x7f ? Math.min(maxLen, 2 + random.nextInt(2)) : Math.min(maxLen, 1 + random.nextInt(3));
      if (tile === 0x7f && count < 2) continue;
      for (let i = 0; i < count; i++) {
        const sy = sc.y1 - i;
        if (!blocked[sy * W + sc.x] && grid[sy * W + sc.x] === 0xb3) {
          set(sc.x, sy, tile, true);
        }
      }
    }
  }

  // 7. Stamp 1-2 verified smooth convex organic meadows ($c4..$cc)
  let meadowsPlaced = 0;
  for (const stamp of random.shuffle([...MEADOW_STAMPS])) {
    if (meadowsPlaced >= 2) break;
    const sh = stamp.length;
    const sw = stamp[0].length;
    const findCandidates = (strictRoads: boolean): Array<{x: number; y: number}> => {
      const cands: Array<{x: number; y: number}> = [];
      for (let y = 4; y <= southWallTop - sh - 1; y++) {
        for (let x = 3; x <= W - 4 - sw; x++) {
          let ok = true;
          for (let dy = -1; dy <= sh && ok; dy++) {
            for (let dx = -1; dx <= sw && ok; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 2 || nx >= W - 2 || ny < 3 || ny >= southWallTop) { ok = false; break; }
              const idx = ny * W + nx;
              if (dy >= 0 && dy < sh && dx >= 0 && dx < sw) {
                if (blocked[idx] || grid[idx] !== 0xb2) ok = false;
              } else {
                const t = grid[idx];
                if (blocked[idx] || t === 0xb3 || (t >= 0xc4 && t <= 0xcc)) ok = false;
                if (strictRoads && (t === 0xb4 || t === 0xb5)) ok = false;
              }
            }
          }
          if (ok) cands.push({x, y});
        }
      }
      return cands;
    };
    const candidates = findCandidates(true);
    const chosen = candidates.length > 0 ? candidates : findCandidates(false);
    if (chosen.length > 0) {
      const spot = random.pick(chosen);
      for (let dy = 0; dy < sh; dy++) {
        for (let dx = 0; dx < sw; dx++) {
          set(spot.x + dx, spot.y + dy, stamp[dy][dx], false);
        }
      }
      meadowsPlaced++;
    }
  }

  // 8. Place a cozy well ($3c/$b6)
  let placedWell = false;
  if (plazaCenter) {
    for (const [ox, oy] of [[-2, 2], [2, 2], [-2, -2], [2, -2]]) {
      const wx = plazaCenter.x + ox;
      const wy = plazaCenter.y + oy;
      if (wx >= 3 && wx <= W - 5 && wy >= 4 && wy < southWallTop - 1) {
        const idx = wy * W + wx;
        if (!blocked[idx] && !blocked[idx + 1] && grid[idx] === 0xb2 && grid[idx + 1] === 0xb2) {
          set(wx, wy, 0x3c, true);
          set(wx + 1, wy, 0xb6, false);
          placedWell = true;
          break;
        }
      }
    }
  }
  if (!placedWell) {
    const wellCands: Array<{x: number; y: number}> = [];
    for (let y = 14; y < southWallTop - 1; y++) {
      for (let x = 4; x < W - 5; x++) {
        const idx = y * W + x;
        if (!blocked[idx] && !blocked[idx + 1] && grid[idx] === 0xb2 && grid[idx + 1] === 0xb2 &&
            !blocked[idx - W] && !blocked[idx + W] && !blocked[idx - 1] && !blocked[idx + 2]) {
          wellCands.push({x, y});
        }
      }
    }
    if (wellCands.length > 0) {
      const spot = random.pick(wellCands);
      set(spot.x, spot.y, 0x3c, true);
      set(spot.x + 1, spot.y, 0xb6, false);
    }
  }

  // 9. Lower-edge fence strips
  if (southWallTop - 2 >= 25) {
    const fy = southWallTop - 2;
    for (const [fx0, fx1] of [[4, 9], [19, 24]]) {
      if (random.next() < 0.65) {
        let clear = true;
        for (let x = fx0 - 1; x <= fx1 + 1; x++) {
          if (blocked[fy * W + x] || grid[fy * W + x] !== 0xb2 ||
              (grid[(fy + 1) * W + x] === 0xb2 && fy + 1 === southWallTop)) {
            clear = false;
            break;
          }
        }
        if (clear) {
          for (let x = fx0; x <= fx1; x++) set(x, fy, 0x3d, true);
        }
      }
    }
  }

  // 10. Grass/flower accents ($de / $c3), never directly above walk-behind roofs/chimneys
  for (let y = 3; y < southWallTop; y++) {
    for (let x = 3; x < W - 3; x++) {
      const idx = y * W + x;
      if (blocked[idx] || grid[idx] !== 0xb2) continue;
      const below1 = y + 1 < H ? grid[(y + 1) * W + x] : 0;
      const below2 = y + 2 < H ? grid[(y + 2) * W + x] : 0;
      if (ROOF_OR_CHIMNEY_TILES.has(below1) || ROOF_OR_CHIMNEY_TILES.has(below2)) continue;
      if (random.next() < 0.08) {
        grid[idx] = random.next() < 0.6 ? 0xde : 0xc3;
      }
    }
  }

  // 11. Verify full 4-neighbor walkable connectivity
  if (!verifyTownConnectivity(grid, blocked, W, H, [...gateNodes, ...allDoorNodes], isWalkable)) {
    return undefined;
  }

  // 12. Collect clean walkable NPC plaza tiles
  const walkablePlazas: Array<{pos: Pos; tile: number}> = [];
  for (let y = 4; y < southWallTop - 1; y++) {
    for (let x = 3; x < W - 3; x++) {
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
