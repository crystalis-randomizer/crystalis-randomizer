import {Config} from '../config';
import {FlagSet} from '../flagset';
import {Random} from '../random';
import {Rom} from '../rom';
import {iters} from '../util';

const DEFAULT_CONSUMABLE_IDS = [0x1d, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x26];

export function shuffleMimics(rom: Rom, flags: FlagSet, random: Random) {
  // 1. Gather all chests, existing mimics, and consumable chests.
  const chests: number[] = [];
  const mimics: number[] = [];
  const consumableChests: number[] = [];
  const consumableBaseIds: number[] = [];
  const usedMimicIds = new Set<number>();

  for (const location of rom.locations) {
    if (!location.used) continue;
    for (const spawn of location.spawns) {
      if (!spawn.isChest()) continue;
      const slot = rom.slots[spawn.id];
      if (slot >= 0x70) {
        mimics.push(spawn.id);
        usedMimicIds.add(slot);
      } else {
        const itemget = rom.itemGets[slot];
        const item = rom.items[itemget?.itemId];
        if (item && ((item.id >= 0x1d && item.id <= 0x24) || item === rom.items.OpelStatue)) {
          consumableBaseIds.push(item.id);
          if (!spawn.isInvisible()) consumableChests.push(spawn.id);
        }
        if (!flags.config.placement.shuffleMimicsWithKeyItems && item?.unique) {
          continue;
        }
      }
      if (spawn.isInvisible()) continue;
      chests.push(spawn.id);
    }
  }

  // 2. Determine target mimic count.
  const {mimics: mode, mimicCount} = flags.config.placement;
  const maxMimics = Math.min(16, mimics.length + consumableChests.length, chests.length);
  let targetCount = mimicCount;
  if (mode === Config.Randomization.RANDOM && chests.length > 0) {
    // Bias per-chest probability by mimicCount / chests.length.
    const prob = mimicCount / chests.length;
    targetCount = 0;
    for (let i = 0; i < chests.length; i++) {
      if (random.next() < prob) targetCount++;
    }
  }
  targetCount = Math.max(0, Math.min(maxMimics, targetCount));

  // 3. Adjust mimic count up or down before shuffling.
  const pool = consumableBaseIds.length ? consumableBaseIds : DEFAULT_CONSUMABLE_IDS;
  if (targetCount < mimics.length) {
    // Convert excess mimic chests into random consumables.
    random.shuffle(mimics);
    while (mimics.length > targetCount) {
      const removed = mimics.pop()!;
      rom.slots[removed] = random.pick(pool);
    }
  } else if (targetCount > mimics.length) {
    // Convert random non-invisible consumable chests into additional mimics.
    random.shuffle(consumableChests);
    let nextMimicId = 0x70;
    while (mimics.length < targetCount && consumableChests.length > 0) {
      while (usedMimicIds.has(nextMimicId)) nextMimicId++;
      if (nextMimicId >= 0x80) break;
      const chestId = consumableChests.pop()!;
      rom.slots[chestId] = nextMimicId;
      usedMimicIds.add(nextMimicId);
      mimics.push(chestId);
    }
  }

  // 4. Shuffle the eligible chests and swap mimics into them.
  random.shuffle(chests);
  rom.slots.setMimicCount(mimics.length);
  // NOTE: spread the result since otherwise zip is lazy.
  [...iters.zip(mimics, chests, (i, j) => rom.slots.swap(i, j))];
}
