# Design Notes & Long-Term TODOs

This document captures architectural notes and design ideas for larger planned features and subtle edge cases.

---

## 1. Conditional Modules & Map-Schema Folding Limitations

The current module-stacking engine (`mergePresetLayers` in `src/js/ui/presets.ts`) expands conditional modules into inline ternary expressions (`condition ? (...) : (...)`) with per-module variable scoping (`_m<n>_`).

**Known limitation for map-typed fields** (such as planned `placement.bury` / `placement.early`):
- Imagine four mutually-exclusive modules — *"Early Wind Sword"*, *"Early Fire Sword"*, *"Early Water Sword"*, and *"Early Thunder Sword"* — where each module places its chosen sword in an early sphere and buries the other three swords in later spheres, and a preset randomly loads exactly one of them.
- Front-loaded scalar ternary folding (`cond ? A : B`) does not naturally generalize to whole-map merges where keys are conditionally added/overridden across mutually-exclusive modules.
- Possible future directions:
  - Per-key ternary folding for map entries (with a sentinel/empty value when absent), or
  - Runtime module evaluation in `ConfigGenerator.evaluate()` (evaluating module conditions during seed generation rather than eagerly folding everything into a flat `ConfigGenerator` for display).
- Current stance: acceptable limitation for now; scalar/boolean/enum/number conditional modules already cover the common cases well.

---

## 2. Sphere-Pushing (`placement.bury` & `placement.early`)

Goal: allow constraining specific items to late spheres (`bury`, minimum sphere) or early spheres (`early`, maximum sphere) without causing excessive shuffle retries.

**Strategy for assumed-fill (`src/js/logic/graph.ts`)**:
- Assumed-fill places items back-to-front (`has = all`, pop item, place into reachable slot):
  1. **Item order bias**: boost weight of `bury` items so they are placed **first** (when deep slots are reachable), and penalize weight of `early` progression items so they are placed **last** (when only shallow slots remain reachable).
  2. **Per-item slot weight polarity**: amplify `+weights.slots[slot]` for `bury` items, and invert to `-weights.slots[slot]` for `early` items.
  3. **Non-progression `early` items** (e.g., Rabbit Boots, Power Ring, Warrior Ring): place directly after `fillInternal` using `analyzeSpheres` into open slots with `sphere <= target` before `fillNonProgression` runs (zero retry penalty).
  4. **Soft backoff on retries**: relax target spheres gradually with `attempt` (as `buryFlightStartSphere` already does at `graph.ts:275`) so tight combinations still roll cleanly.

---

## 3. High-Resolution Speed & 64-Direction Movement (`speed` branch)

`items.speed_boots_speed` (and smoother enemy/projectile speed variation) is limited by the vanilla engine's small discrete speed table and 8/16-direction quantization.
- Prior prototype on the `speed` branch expanded movement to **64 directions** and finer-grained speeds, but hit CPU performance limits (lag in heavy boss fights like Sabera 2 and Draygon 2) due to trajectory displacement math.
- Future work: explore precomputed lookup tables / fixed-point table indexing (trading ROM bank space in expanded PRG for O(1) displacement lookups) to eliminate per-frame multiplication/trig overhead, after which `items.speed_boots_speed` and richer enemy speed tuning become much more compelling.

---

## 4. `towns.heal_stom` (Saving Stom in Shyron)

Based on the community meme of saving Stom when Mado attacks Shyron by giving him an Opel Statue:
- Requires an NPC spawn/dialog + item-use patch in Shyron (post-massacre) allowing the player to use an Opel Statue on Stom to revive him.
- Needs a reward design: either a unique non-progression item or an optional progression item.
- If an optional progression item is rewarded (requiring an Opel Statue), this interacts with `placement.all_reachable = false` (guaranteeing a path to Draygon 2 without requiring every single check in the world to be reachable, potentially dropping out of progression placement once the win condition is reachable and dumping remaining progression items into the non-progression pool).

---

## 5. Overworld, Mountain, and Town Map Shuffle

### Overworld Shuffle (Valley of Wind, Cordel Plains, etc.)
Proposed constructive generator:
1. **3×3 per-screen grid**: represent each screen as a 3×3 grid (center, 4 edges, 4 corners) where adjacent screens share their edge and corner values.
2. **Initial state**: plains in the interior, mountains around the outermost perimeter edges/corners.
3. **Water features**: if the map requires a river/lake, carve it first and place bridges.
4. **Mountain shaping**: randomly "encroach" perimeter mountains inward and/or nucleate interior mountain islands on corners until an interesting silhouette emerges (while preserving connectivity between all required exits).
5. **Exits & decoration**: place cave entrances, town exits, and map-edge transitions, then decorate plain tiles with grass, forest, swamp, etc. appropriate to the tileset.
6. **Split maps**: Cordel Plains (East/West) is split across two location maps and needs coordinated boundary/exit handling.

### Mountain Shuffle (Mt. Sabre West/North, Mt. Hydra)
- Harder due to elevation/slope constraints, Mt. Sabre North spanning two screens vertically, and tight coupling with the interwoven cave networks.

### Town Shuffle
- Hardest tier (NPC paths, house entrances, shop layouts, triggers, and cutscenes), deferred until after overworld and mountain generators are proven.
