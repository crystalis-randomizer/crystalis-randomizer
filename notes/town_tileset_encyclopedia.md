# `$84` (`town`) Tileset Visual Encyclopedia & Placement Grammar

Canonical reference for procedural town generation (`src/js/maze/town.ts`), derived from direct scale-1 inspection of all 256 metatiles (`$00..$ff`) and all 11 vanilla towns (`Leaf`, `Brynmaer`, `Oak`, `Amazones`, `Portoa`, `Joel`, `Swan`, `Shyron`, `Goa`, `Sahara`, `Zombie Town`).

---

## 1. House Facades, Doors, Windows & Signs (`$00..$3f`, `$b0..$b1`, `$9a..$9c`, `$dd`)

### Standard White/Plaster House (3 wall rows + 2–4 roof rows)
- **Top facade row (under eaves)**:
  - `$05`: Left corner eave (unshadowed)
  - `$06`: Middle eave
  - `$07`: Right corner eave (clean)
  - `$15`: Right corner eave (distressed/cracked!)
  - `$16`: Shadowed left eave (used when a neighbor protrudes further south on the left!)
  - `$17`: Distressed right eave (used on taller/gabled facades)
  - **Shop / Inn Signs** (sit directly above the door `$3e` on the top facade row!):
    - `$36`: Scales (Pawn / Item shop)
    - `$37`: `INN`
    - `$38`: Shield/Helmet (Armor shop)
    - `$39`: Bag (Tool shop)
    - `$3b`: Bottle/Glass (Tavern / Pub)
- **Middle facade row (window / door-top row)**:
  - `$08`: Left wall edge (unshadowed, slight crack)
  - `$09`: Right wall edge
  - `$0d`: Arched window
  - `$0f`: Shadowed left wall edge (when neighbor to the left protrudes south!)
  - `$13`: Wall left of door (`$3e`)
  - `$14`: Wall right of door (`$3e`)
  - `$1c`: Heavy-shadowed left wall (when flush against taller house on left)
  - `$21`: Plain white wall / pillar (also used between double doors or on Portoa Palace!)
  - `$3e`: Door top half (ALWAYS paired with `$b1` directly below it!)
  - `$55`: Right wall edge directly right of a door (`$3e` at `w-2`)
- **Bottom facade row (foundation / door-bottom row)**:
  - `$0a`: Left foundation corner (unshadowed)
  - `$0b`: Middle plaster foundation
  - `$0c`: Right foundation corner
  - `$10`: Shadowed left foundation corner (matches `$0f` above!)
  - `$11`: Foundation left of door (`$b1`)
  - `$12`: Foundation right of door (`$b1`)
  - `$18`: Distressed right foundation corner
  - `$19`: Distressed left foundation corner
  - `$1d / $1e / $1f` (and `$20` shadowed left corner): Stone-brick foundation variant (left / mid / right) — use **consistently across ALL bottom tiles** of that house (including `$1e` flanking `$b1` doors and `$1f` at `w-1` even next to a door; never mix plaster `$11/$12/$56` with stone!)
  - `$56`: Right foundation directly right of a door (`$b1` at `w-2`, matches `$55` above!)
  - `$b1`: Door bottom half (walkable exit trigger! ALWAYS directly below `$3e`!)
- **Ruined / Zombie Town House Variants**:
  - `$9a`: Mossy/broken roof shingle
  - `$9b`: Broken door top
  - `$9c`: Cracked window
  - `$dd`: Boarded-up non-enterable door bottom

### Roofs
- **Red Shingle Roof**:
  - Top crest (walk-behind!): `$a3` (plain crest), `$03` (chimney top on `$a3`), `$e1` (flat crest), `$e2` (chimney top on `$e1`)
  - Upper slope (chimney base): placed at `chimX = w - 2` with `$58` (white chimney base) **directly below** `$03`/`$e2` at `(chimX, 1)` and `$04` (right roof shadow) at `(chimX + 1, 1)`!
  - Main slope: `$a4` (repeats 1–2 rows)
- **Green Shingle Roof**:
  - Top crest (walk-behind!): `$e0` (or `$5a` in strip towns)
  - Main slope: `$35` (repeats 2 rows), `$34` (lower ridge)
- **Gabled Side-Roof House (4 tiles wide, e.g. Leaf/Portoa Inn)**:
  - Row 0 (peak): `$e3`, `$e5` (with transparent corners!)
  - Row 1: `$e4`, `$e7`, `$e6`, `$e5`
  - Row 2: `$28`, `$29`, `$27`, `$27`
  - Row 3: `$26`, `$22`, `$23`, `$27`
  - Row 4: `$22`, `$24`, `$25`, `$23`
  - Row 5–7 (procedural facade — keep eave row clean & align window with door top):
    - Row 5: `$1a/$05`, `sign/$06`, `$06`, `$17/$07`
    - Row 6: `$0f/$08`, `$3e`, `$0d`, `$09`
    - Row 7: `$10/$0a`, `$b1`, `$12`, `$18/$0c`
- **Wooden Shed (3 tiles wide, ALWAYS attached flush to the right side of a house!)**:
  - Row 0 (chimney top): `$b2`, `$e8`, `$b2` (NEVER omit `$e8`!)
  - Row 1 (chimney + eaves): `$eb`, `$e9`, `$b2`
  - Row 2 (sloped roof): `$ed`, `$ea`, `$ec`
  - Row 3 (shed upper): `$2b`, `$2c`, `$2a`
  - Row 4 (shed mid): `$30`, `$31`, `$2d`
  - Row 5 (shed door): `$2f`, `$b0`, `$2e` (door `$b0` is solid/exit, NO cobblestone walkway leading to it!)
  - Right shadow: `$7f` (fence-shadowed) or `$b3` starting ONLY from Row 3 down (NEVER Row 2!)

---

## 2. Walls, Gates & Perimeter Rules (Walled Villages: Leaf, Joel, Goa)

- **North Wall (3 rows: `y = 0..2`)**:
  - `y=0`: `$67, $a0, $9f, $9e...$9e, $a0, $66`
  - `y=1`: `$67, $70, $73, $71...$71, $70, $70, $66`
  - `y=2`: `$67, $70, $74, $9d/$72...$72, $76, $70, $66`
- **West Wall (`x = 0..2`)**:
  - `x=0`: `$67`, `x=1`: `$70` (thin dark line on right!), `x=2`: `$b3` on grass / `$b5` on cobblestone road!
- **East Wall (`x = W-2..W-1`)**:
  - `x=W-2`: `$70` (has the thin dark line!), `x=W-1`: `$66`
- **South Wall**:
  - Leaf (hedgerow): `y=H-1`: `$67, $77, $fb...$fb, $77, $66`
  - Joel/Goa (2-row 3D stone wall!):
    - `y=H-2`: `$67, $77, $fb...` (top thickness!)
    - `y=H-1`: `$67, $71...$71, $77, $66`
- **Exact 3D Gates**:
  - **North Gate** (`gx, gx+1`):
    - `y=0`: `$77, $b3, $b2, $77`
    - `y=1`: `$70, $b3, $b2, $71`
    - `y=2`: `$75, $b3, $b2, $72`
  - **East Gate** (`gy, gy+1` on `x=W-2..W-1`):
    - `gy-3`: `$77, $77`; `gy-2`: `$71, $71`; `gy-1`: `$72, $72`
    - `gy+0`: `$b2, $b2`; `gy+1`: `$b2, $b2`; `gy+2`: `$f0, $fc`
    - `gy+3`: `$70, $73`; `gy+4`: `$70, $74`
  - **South Gate** (`gx, gx+1` on `y=H-2..H-1`):
    - `y=H-2`: `$f0, $b2, $b2, $f0, $fc` (surrounded by `$fb`)
    - `y=H-1`: `$70, $b3, $b2, $70, $73` (surrounded by `$71`)
  - **West Gate** (symmetric counterpart to East Gate for area shuffle!)

---

## 3. Mountains & Cliffs (`$60..$6f`, `$a5..$a8`, `$b9..$bc`)

- `$60 / $61`: North-facing cliff rims (east / west slope)
- `$62 / $63`: Solid cliff interiors (east / west slope)
- `$64 / $65`: South-facing rounded cliff bottoms (left / right)
- `$66 / $67`: **Dark-edged vertical cliff faces** — used ONLY when flush against a house or temple (east wall `$66`, west wall `$67`)!
- `$68 / $69`: **Mandatory transition tiles** between dark-edged `$66/$67` (next to house) and grass-edged `$6a/$6b`!
- `$6a / $6b`: **Grass-bordered vertical cliff edges** (east wall `$6a`, west wall `$6b`)
- `$6c / $6d`: **Concave bottom cliff corners** (SE `$6c` connects `$6a` → `$60`; SW `$6d` connects `$6b` → `$61`)
- `$6e / $6f`: **Convex cliff corners** (for small organic mountain insets!)
- `$b9 / $ba / $bb / $bc`: Grass-side diagonal cliff overhang corners (NW / NE / SW / SE)
- `$a5 / $a6 / $a7 / $a8`: Zombie Town overhanging rocky cliff base

---

## 4. Terrain, Roads, Flowerbeds, Fences, Water & Bridges

- **Ground & Roads**:
  - `$b2`: Plain grass / sand
  - `$b3`: Left-half shadow on grass (ALWAYS 1 tile right of a house or west wall — NEVER replace with `$b4` road!)
  - `$b4`: Cobblestone road
  - `$b5`: Left-shadowed cobblestone road (where road meets west wall!)
  - `$b6`: Top-left corner shadow on grass (directly right of well `$3c` or top of bridge)
  - `$de / $c3`: Subtle flowers / grass tufts
- **Auto-Tiled Meadow / Dirt (`$c4..$cf`)**:
  - `$c4` NW, `$c5` N, `$c6` NE, `$c7` SW, `$c8` S, `$c9` SE, `$ca` W, `$cb` E, `$cc` center
  - `$cd / $ce / $cf`: Shadowed left edge when directly right of a house!
- **Flowerbeds (`$5b..$5e`) vs. Wooden Fences (`$3d`)**:
  - `$5b`: Horizontal flowerbed with brown planter rim (used in front of houses and bent around staggered attached houses!)
  - `$5c`: Vertical continuous flower hedge (joins seamlessly into `$5b` at a vertical house jog, or lines Portoa's SW island edge!)
  - `$5d`: Bottom end of vertical flower hedge (with planter rim)
  - `$5e`: Shadowed vertical flowerbed (placed in the `$b3` shadow column flush right of houses!)
  - `$7f`: Shadowed fence (placed in the `$b3` shadow column flush right of wooden sheds or houses, joining `$3d` above/below!)
  - `$3d`: Wooden fence post/rail (ONLY in contiguous horizontal or vertical runs of ≥2 tiles — NEVER isolated 1-tile stubs!)
- **Water / Lakes (`$80..$89`)**:
  - `$80` NW, `$81` N, `$82` NE, `$83` SW, `$84` S, `$85` SE, `$86` W, `$87` E, `$88` deep center, `$89` right-side water shimmer
  - Rule: every water cell's 4-neighbor mask determines its exact `$80..$88` shore tile! Never place `$83` directly next to `$88` without matching `$86`/`$84`!
- **Portoa Bridges & Shorelines (`$90..$97`, `$d3..$db`, `$7a..$7c`)**:
  - Horizontal bridge: `$92` top/bot rails, `$d3` deck, stops strictly at water edge (NEVER overlaps flower hedges `$5c` or houses!), with `$00/$93/$97` underside arch on west and `$00/$00/$89` shadow on east.
  - Vertical timber bridge: `$91` top cap, `$90` rails, `$db/$d4` deck, `$78` bottom cap (stops strictly at land edge!).

---

## 5. Layout & Gameplay Invariants (Mandatory!)

1. **House Spacing**: Houses must either be **flush-touching (`gap = 0`)** or **at least 2 tiles apart (`gap >= 2`)** — NEVER a 1-tile gap!
2. **House Shadows**:
   - Every standalone house (and the rightmost house of a flush cluster) gets a 1-tile `$b3` (or `$cd/$ce/$cf` on dirt) drop shadow on its right side — therefore **NEVER run a `$b4` vertical road directly 1 tile right of a house**!
   - When two houses touch (`gap = 0`) and the left house protrudes further south, the right house's left wall uses shadowed tiles (`$16/$0f/$10`); if flush or protruding further south, unshadowed (`$05/$08/$0a`) — and the vertical jog is joined with a bent `$5c/$5b` flowerbed!
3. **Walk-Behind Roof Clipping**: Any roof crest row (`$a3`, `$e0..$e7`) puts the player on the background sprite layer. **NEVER place a road, stair landing, or walkable path directly above a walk-behind roof** unless blocked by a wall or fence so the player cannot clip behind it!
4. **Sheds**: Always attached flush to the right side of a house, with complete `$e8/$e9` chimney, blocked behind, right shadow starting 1 row below the eaves, and NO cobblestone walkway leading to the shed door.
5. **Special NPCs**:
   - **Goa**: Stationary guards (`$80/$81`) anchored at `(0, +1)` and `(+1, +1)` in front of their relocated doors (keeping `dgx+1` flowerbed-free).
   - **Amazones**: Elder guard (`$25`) + 3× `$bc` triggers at exact offsets from Elder door.
   - **Shyron / Zombie Town**: Co-located living/dead and human/zombie NPC pairs kept on identical tiles.
