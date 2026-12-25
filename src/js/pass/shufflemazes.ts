import { FlagSet } from '../flagset';
import { CaveShuffle, CryptEntranceShuffle,
         WideCaveShuffle } from '../maze/cave.js';
// import {extendGoaScreens/*, shuffleGoa1*/} from '../maze/goa.js';
//import {shuffleSwamp} from '../maze/swamp.js';
//import {shufflePyramid} from '../maze/pyramid.js';
import { Random } from '../random';
import { Rom } from '../rom';
import { bridgeCaveShuffle } from '../maze/doublecave';
import { CycleCaveShuffle, TightCycleCaveShuffle } from '../maze/cyclecave';
import { RiverCaveShuffle, StyxRiverCaveShuffle, WaterfallRiverCaveShuffle,
         OasisCaveShuffle, OasisEntranceCaveShuffle } from '../maze/rivercave.js';
import { SwampShuffle, addSwampDoors } from '../maze/swamp';
import { SaberaPalaceShuffle } from '../maze/twostage';
import { LabyrinthShuffle, fixLabyrinthScreens } from '../maze/goa';
import { PyramidShuffle } from '../maze/pyramid';
import { wideArenaExits } from '../rom/screenfix';
import { KarmineBasementShuffle, karmine } from '../maze/karmine';
import { MazeShuffles } from '../maze/maze';
import {
  CordelOverworldShuffle,
  OverworldShuffle,
  WaterfallOverworldShuffle,
} from '../maze/overworld';
import {
  MtHydraShuffle,
  MtSabreNorthShuffle,
  MtSabreWestShuffle,
} from '../maze/mountain';
import {SeaShuffle} from '../maze/sea';
import {TowerShuffle} from '../maze/tower';
import {TownShuffle, getTownCapabilities} from '../maze/town';
import {ConnectionType} from '../rom/metascreendata';

export function shuffleMazes(rom: Rom, flags: FlagSet, random: Random) {
  // TODO - consolidate free flags?  Find a list of what's used...
  // [...new Set(rom.locations.flatMap(l => l.flags.map(f => f.flag)
  //           .filter(f => f != 0x200).map(x=>x.toString(16))))].sort()
  // Also map over triggers, dialogs - find what's set/cleared
  // Also 2f0 is co-opted as an "always true" trigger.
  // shufflePyramid(rom, random);
  // shuffleSwamp(rom, random);
  // shuffleGoa1(rom, random);
  const $ = rom.locations;

  if (flags.config.maps.dungeonMaps) {
    prepareScreens(rom, random);
  }

  const chaotic = Boolean(flags.config.maps.chaoticGeometry);
  const shuffles = new MazeShuffles(rom, random, chaotic);
  const bridgePair = (u: typeof $.SealedCave1, o: typeof $.SealedCave2, rev = false) =>
    chaotic ? [new CaveShuffle(u), new CaveShuffle(o)] : bridgeCaveShuffle(u, o, rev);
  if (flags.config.maps.dungeonMaps) shuffles.add(
    // new TownShuffle($.Leaf),
    // new OverworldShuffle($.ValleyOfWind),
    new CaveShuffle($.EastCave1),
    new CaveShuffle($.EastCave2),
    new CaveShuffle($.EastCave3),
    ...bridgePair($.SealedCave1, $.SealedCave2),
    new CaveShuffle($.SealedCave3),
    new CaveShuffle($.SealedCave4),
    new CaveShuffle($.SealedCave5),
    new CaveShuffle($.SealedCave6),
    new CaveShuffle($.SealedCave7),
    new CaveShuffle($.SealedCave8),
    new CaveShuffle($.WindmillCave),
    new CaveShuffle($.ZebuCave),
    // new OverworldShuffle($.CordelPlainWest, $.CordelPlainEast),
    // new TownShuffle($.Brynmaer),
    // new TownShuffle($.Amazones),
    new SwampShuffle($.Swamp),
    // new TownShuffle($.Oak),
    // new JoinedMountainShuffle($.MtSabreWest_Upper, $.MtSabreWest_Lower),
    new CaveShuffle($.MtSabreWest_Cave1),
    new CaveShuffle($.MtSabreWest_Cave2),
    new CaveShuffle($.MtSabreWest_Cave3),
    new CaveShuffle($.MtSabreWest_Cave4),
    new CaveShuffle($.MtSabreWest_Cave5),
    new CaveShuffle($.MtSabreWest_Cave6),
    new CycleCaveShuffle($.MtSabreWest_Cave7),
    // new SplitMountainShuffle($.MtSabreNorth_Main, $.MtSabreNorth_Middle),
    new CaveShuffle($.MtSabreNorth_Cave1),
    new CaveShuffle($.MtSabreNorth_Cave2),
    new CaveShuffle($.MtSabreNorth_Cave3),
    new CaveShuffle($.MtSabreNorth_Cave4),
    new CaveShuffle($.MtSabreNorth_Cave5),
    new CaveShuffle($.MtSabreNorth_Cave6),
    new CaveShuffle($.MtSabreNorth_Cave7),
    new CaveShuffle($.MtSabreNorth_Cave8),
    new CaveShuffle($.MtSabreNorth_Cave9),
    new CaveShuffle($.MtSabreNorth_LeftCell2),
    new CaveShuffle($.MtSabreNorth_SummitCave),
    // new OverworldShuffle($.WaterfallValleyNorth, $.WaterfallValleySouth),
    // new OverworldShuffle($.LimeTreeValley),
    new CaveShuffle($.KirisaPlantCave1),
    new CaveShuffle($.KirisaPlantCave2),
    new CaveShuffle($.KirisaPlantCave3),
    // new OverworldShuffle($.KirisaMeadow),
    new CaveShuffle($.FogLampCave1),
    new CaveShuffle($.FogLampCave2),
    new CaveShuffle($.FogLampCave3),
    new TightCycleCaveShuffle($.FogLampCaveDeadEnd),
    ...bridgePair($.FogLampCave5, $.FogLampCave4, true /*reversed*/),
    ...bridgePair($.FogLampCave7, $.FogLampCave6),
    // new TownShuffle($.Portoa),
    new CycleCaveShuffle($.WaterfallCave1),
    new CaveShuffle($.WaterfallCave2),
    new WideCaveShuffle($.WaterfallCave3),
    new WaterfallRiverCaveShuffle($.WaterfallCave4),
    new TowerShuffle($.Tower1, $.Tower2, $.Tower3, $.TowerOutsideMesia),
    // new SeaShuffle($.AngrySea),
    // new ChannelShuffle($.UndergroundChannel),
    // new TownShuffle($.ZombieTown),
    // new ChannelShuffle($.EvilSpiritIsland1),
    new RiverCaveShuffle($.EvilSpiritIsland2).requirePitDestination(),
    new CycleCaveShuffle($.EvilSpiritIsland3), // pit: $.EvilSpiritIsland2
    new RiverCaveShuffle($.EvilSpiritIsland4),
    new SaberaPalaceShuffle($.SaberaPalace1).requirePitDestination(),
    // // TODO - consider just making this into two separate maps?
    new CaveShuffle($.SaberaPalace2),
    new CaveShuffle($.SaberaPalace2_West),
    // // new SplitPitShuffle($.SaberaPalace2, $.SaberaPalace1),
    new CaveShuffle($.JoelSecretPassage),
    // new TownShuffle($.Joel),
    // new TownShuffle($.Swan),
    // new OverworldShuffle($.GoaValley),
    // new MountainShuffle($.MtHydra),
    new CaveShuffle($.MtHydra_Cave1),
    new CaveShuffle($.MtHydra_Cave2),
    new CaveShuffle($.MtHydra_Cave3),
    new CaveShuffle($.MtHydra_Cave4),
    new CaveShuffle($.MtHydra_Cave5),
    new CaveShuffle($.MtHydra_Cave6),
    new WideCaveShuffle($.MtHydra_Cave7),
    new CaveShuffle($.MtHydra_Cave8),
    new CaveShuffle($.MtHydra_Cave9),
    new CaveShuffle($.MtHydra_Cave10),
    new WideCaveShuffle($.Styx1).setUpEdgeType('c'),
    // // TODO - consider splitting this map, too!
    new StyxRiverCaveShuffle($.Styx2).requirePitDestination(),
    // //new StyxRiverCaveShuffle($.Styx2_East),
    // // new StyxRiverCaveShuffle($.Styx2),
    new CaveShuffle($.Styx3), // pit: $.Styx2
    // new TownShuffle($.Shyron),
    // new TownShuffle($.Goa),
    // new OverworldShuffle($.Desert1),
    new OasisCaveShuffle($.OasisCaveMain),
    new CaveShuffle($.DesertCave1),
    // new TownShuffle($.Sahara),
    new CaveShuffle($.DesertCave2),
    // new OverworldShuffle($.SaharaMeadow),
    // new OverworldShuffle($.Desert2),
    new CaveShuffle($.Pyramid_Branch),
    new PyramidShuffle($.Pyramid_Main),
    new CryptEntranceShuffle($.Crypt_Entrance),
    new WideCaveShuffle($.Crypt_Hall1).setUpEdgeType('c'),
    new CaveShuffle($.Crypt_DeadEndLeft),
    new CaveShuffle($.Crypt_DeadEndRight),
    new CaveShuffle($.Crypt_Branch), // down: Crypt_DeadEndLeft and DeadEndRight
    new CaveShuffle($.Crypt_Hall2), // down: $.Crypt_Branch
    new LabyrinthShuffle($.GoaFortress_Kelbesque),
    new RiverCaveShuffle($.GoaFortress_Sabera),
    new CaveShuffle($.GoaFortress_Mado1).requirePitDestination(),
    new CaveShuffle($.GoaFortress_Mado2), // downstairs: $.GoaFortress_Mado1
    new CaveShuffle($.GoaFortress_Mado3), // downstairs: $.GoaFortress_Mado1
    new CaveShuffle($.GoaFortress_Karmine1),
    new CaveShuffle($.GoaFortress_Karmine2),
    new CaveShuffle($.GoaFortress_Karmine4),
    new KarmineBasementShuffle($.GoaFortress_Karmine6),
    ...karmine($.GoaFortress_Karmine3, $.GoaFortress_Karmine5,
               $.GoaFortress_Kensu),
    new OasisEntranceCaveShuffle($.OasisCave_Entrance),
    //new KarmineUpstairsShuffle($.GoaFortress_Karmine3, $.GoaFortress_Karmine5),
    // new GoaKarmineShuffle($.GoaFortress_Karmine3, $.GoaFortress_Karmine5,
    //                       $.GoaFortress_Kensu, $.GoaFortress_Karmine6),
  );
  const exitOverrides = computeDynamicExitOverrides(rom, flags, random);
  const ov = (locId: number) => exitOverrides.get(locId);

  if (flags.config.maps.overworldMaps) shuffles.add(
    new OverworldShuffle($.ValleyOfWind, ov($.ValleyOfWind.id)),
    new CordelOverworldShuffle($.CordelPlainWest, $.CordelPlainEast, ov($.CordelPlainWest.id)),
    new WaterfallOverworldShuffle($.WaterfallValleyNorth, $.WaterfallValleySouth),
    new OverworldShuffle($.LimeTreeValley, ov($.LimeTreeValley.id)),
    new OverworldShuffle($.KirisaMeadow, ov($.KirisaMeadow.id)),
    new OverworldShuffle($.GoaValley, ov($.GoaValley.id)),
    new OverworldShuffle($.Desert1, ov($.Desert1.id)),
    new OverworldShuffle($.SaharaMeadow, ov($.SaharaMeadow.id)),
    new OverworldShuffle($.Desert2, ov($.Desert2.id)),
    new MtHydraShuffle($.MtHydra, chaotic),
    new MtSabreWestShuffle($.MtSabreWest_Lower, $.MtSabreWest_Upper, chaotic),
    new MtSabreNorthShuffle($.MtSabreNorth_Main, $.MtSabreNorth_Middle, chaotic),
    new SeaShuffle($.AngrySea),
  );
  if (flags.config.maps.townMaps) shuffles.add(
    new TownShuffle($.Leaf, {exitTypeOverrides: ov($.Leaf.id)}),
    new TownShuffle($.Brynmaer, {exitTypeOverrides: ov($.Brynmaer.id)}),
    new TownShuffle($.Oak, {exitTypeOverrides: ov($.Oak.id)}),
    new TownShuffle($.Amazones, {exitTypeOverrides: ov($.Amazones.id)}),
    new TownShuffle($.Portoa, {exitTypeOverrides: ov($.Portoa.id)}),
    new TownShuffle($.Joel, {exitTypeOverrides: ov($.Joel.id)}),
    new TownShuffle($.Swan, {exitTypeOverrides: ov($.Swan.id)}),
    new TownShuffle($.Shyron, {exitTypeOverrides: ov($.Shyron.id)}),
    new TownShuffle($.Goa, {exitTypeOverrides: ov($.Goa.id)}),
    new TownShuffle($.Sahara, {exitTypeOverrides: ov($.Sahara.id)}),
    new TownShuffle($.ZombieTown, {exitTypeOverrides: ov($.ZombieTown.id)}),
  );
  shuffles.shuffleAll();
  console.log(String(shuffles));
}

const EDGE_DIRS: readonly ConnectionType[] = ['edge:top', 'edge:bottom', 'edge:left', 'edge:right'];
const OPPOSITE_EDGE: Readonly<Record<string, ConnectionType>> = {
  'edge:top': 'edge:bottom',
  'edge:bottom': 'edge:top',
  'edge:left': 'edge:right',
  'edge:right': 'edge:left',
};

/**
 * Jointly rotates shared `edge:*` exit directions between pairs of shuffled
 * overworlds and/or towns (respecting per-side capacity limits on both ends).
 * Works both with and without Area Shuffle!
 */
function computeDynamicExitOverrides(
  rom: Rom,
  flags: FlagSet,
  random: Random,
): Map<number, Map<string, ConnectionType>> {
  const overrides = new Map<number, Map<string, ConnectionType>>();
  const $ = rom.locations;
  const maxPerSide = new Map<number, Record<string, number>>();

  if (flags.config.maps.overworldMaps) {
    for (const loc of [
      $.ValleyOfWind, $.CordelPlainWest, $.CordelPlainEast,
      $.LimeTreeValley, $.GoaValley, $.SaharaMeadow, $.Desert1, $.Desert2,
    ]) {
      const capTB = Math.min(2, Math.max(0, loc.meta.width - 2));
      const capLR = Math.min(2, Math.max(0, loc.meta.height - 2));
      maxPerSide.set(loc.id, {
        'edge:top': capTB,
        'edge:bottom': capTB,
        'edge:left': capLR,
        'edge:right': capLR,
      });
    }
  }
  if (flags.config.maps.townMaps) {
    for (const loc of [
      $.Leaf, $.Brynmaer, $.Oak, $.Amazones, $.Portoa,
      $.Joel, $.Swan, $.Shyron, $.Goa, $.Sahara, $.ZombieTown,
    ]) {
      const caps = getTownCapabilities(loc.id);
      if (caps) {
        maxPerSide.set(loc.id, {
          'edge:top': caps.edges.top.max,
          'edge:bottom': caps.edges.bottom.max,
          'edge:left': caps.edges.left.max,
          'edge:right': caps.edges.right.max,
        });
      }
    }
  }
  if (maxPerSide.size < 2) return overrides;

  const canonId = (id: number) => (id === $.CordelPlainEast.id ? $.CordelPlainWest.id : id);

  // Count current edge exits per side per canonical location.
  const counts = new Map<number, Record<string, number>>();
  const countOf = (id: number) => {
    const cid = canonId(id);
    let c = counts.get(cid);
    if (!c) {
      c = {'edge:top': 0, 'edge:bottom': 0, 'edge:left': 0, 'edge:right': 0};
      counts.set(cid, c);
    }
    return c;
  };
  const counted = new Set<string>();
  for (const locId of maxPerSide.keys()) {
    const loc = rom.locations[locId];
    for (const [pos, type] of loc.meta.exits()) {
      if (!OPPOSITE_EDGE[type]) continue;
      const k = `${canonId(locId)}:${pos}:${type}`;
      if (counted.has(k)) continue;
      counted.add(k);
      countOf(locId)[type]++;
    }
  }

  // Collect undirected edge-to-edge pairs where both endpoints are rotatable.
  const seenPairs = new Set<string>();
  const pairs: Array<{
    locA: number; posA: number; typeA: ConnectionType;
    locB: number; posB: number; typeB: ConnectionType;
  }> = [];
  for (const locId of maxPerSide.keys()) {
    const loc = rom.locations[locId];
    for (const [posA, typeA, [destLocPos, typeB]] of loc.meta.exits()) {
      if (!OPPOSITE_EDGE[typeA] || typeB !== OPPOSITE_EDGE[typeA]) continue;
      const locB = destLocPos >>> 8;
      const posB = destLocPos & 0xff;
      if (!maxPerSide.has(locB)) continue;
      const cidA = canonId(locId);
      const cidB = canonId(locB);
      if (cidA === cidB) continue; // skip self-loops
      const keyA = `${cidA}:${posA}:${typeA}`;
      const keyB = `${cidB}:${posB}:${typeB}`;
      const pairKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      pairs.push({locA: locId, posA, typeA, locB, posB, typeB});
    }
  }

  const setOverride = (locId: number, pos: number, origType: ConnectionType, nextType: ConnectionType) => {
    const cid = canonId(locId);
    const ids = cid === $.CordelPlainWest.id ? [$.CordelPlainWest.id, $.CordelPlainEast.id] : [locId];
    for (const id of ids) {
      let m = overrides.get(id);
      if (!m) overrides.set(id, m = new Map());
      m.set(`${pos}:${origType}`, nextType);
    }
  };

  for (const p of random.shuffle(pairs)) {
    if (random.next() >= 0.65) continue;
    const cA = countOf(p.locA);
    const cB = countOf(p.locB);
    const maxA = maxPerSide.get(p.locA)!;
    const maxB = maxPerSide.get(p.locB)!;
    const choices = EDGE_DIRS.filter(dirA => {
      if (dirA === p.typeA) return false;
      const dirB = OPPOSITE_EDGE[dirA];
      return cA[dirA] < maxA[dirA] && cB[dirB] < maxB[dirB];
    });
    if (!choices.length) continue;
    const newA = random.pick(choices);
    const newB = OPPOSITE_EDGE[newA];
    cA[p.typeA]--;
    cA[newA]++;
    cB[p.typeB]--;
    cB[newB]++;
    setOverride(p.locA, p.posA, p.typeA, newA);
    setOverride(p.locB, p.posB, p.typeB, newB);
  }

  return overrides;
}

export function prepareScreens(rom: Rom, random = new Random(1)) {
  wideArenaExits(rom);
  addSwampDoors(rom);
  fixLabyrinthScreens(rom, random);
}
