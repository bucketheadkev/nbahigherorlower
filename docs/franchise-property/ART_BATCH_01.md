# ART_BATCH_01 — Level 1 Neighborhood property (starting scene + P0)

**Date:** 2026-12-19  
**Registry signature:** `151j5mp`  
**Canonical specs:** `FRANCHISE_ART_MANIFEST.md`, `asset-registry.json`, `FRANCHISE_LEVEL_1_LAYOUT.png`  
**Layout rule:** **permanent production facility locations only** (no compact relocation).  
**Scope of this batch:** Manifest **P0** (26 files) — the minimum set required to assemble and judge a complete Level 1 Neighborhood Gym property.  
**Style reference (materials / color / lighting / character only — not geometry):** `design/franchise-property/references/neighborhood-gym-style.png`  
**Out of scope:** P1 (icons, props, stage-2 plates, extra FX), architectures a02–a10, code/renderer wiring, mockups, deploy.

---

## 1. What “starting scene” means

At Franchise Level 1 with **zero category upgrades**, the runtime scene (`buildPropertyScene`) always stacks:

| Layer group | Asset IDs |
|---|---|
| Environment | `env.base`, `env.foreground` |
| Architecture a01 (all 6) | `arch.a01.apron`, `shell_back`, `floor`, `roof_frame`, `shell_front`, `apron_front` |
| Court | `court.hardwood` |
| Exterior stage 0 (dressing) | `ext.parking.lot.s0`, `ext.concessions.food.s0`, `ext.ticket_sales.gate.s0`, `ext.merchandise.retail.s0`, `ext.global_expansion.plaza.s0` |

That is **14 starting-scene assets**. Interiors and exterior stage 1 are **not** on at 0 upgrades, but they are still **P0** in the manifest (“minimum to judge the Level 1 look”) and belong in this first production batch so first purchases have matching art.

**Do not drop** any P0 file. Do not invent alternate parking/concessions footprints near the apron.

---

## 2. Shared style / projection (every asset)

Copy these into every generation prompt:

1. **Canvas system:** Shared master **3200 × 2000**. Each asset is delivered at its **exact master pixel size** below. Runtime will ship WebP at 0.5× later (not your job in this batch).
2. **Projection:** Orthographic (parallel), **pitch 50°**, **yaw 0°** (front-on from the boulevard). Verticals stay vertical. No vanishing points, no isometric 30°, no fisheye, no tilt-shift, no depth-of-field blur. Uniform sharp focus.
3. **Scale:** 1 m wide ≈ 12 px; 1 m deep ≈ 9.19 px; 1 m tall ≈ 7.71 px (master).
4. **Lighting:** Warm late-morning sun ≈ 5600 K from **front-left at 55°**. Fill ≈ cool sky 35%. Cast shadows **back and slightly left** (~0.45× height back, ~0.10× height left). Soft edges, blue-grey (never pure black). **Shadow must stay inside this asset’s rect.** Contact AO where objects meet ground.
5. **Palette / materials:** 1B Run world — cobalt blue, white, basketball orange, money green, navy structure. Neighborhood Gym: **warm red brick**, painted steel trusses, charming not run-down.
6. **Format:** PNG-32, sRGB, straight alpha. Dilate colour 2 px under transparent edges. No people/faces in focus. No real brands, team names, or logos (abstract / blank signage only).
7. **Zone tiles:** Opaque inside the zone ground footprint; feather ~12 master px at outer edge into transparency so they blend with `env.base`. Stages of the **same zone must share identical outer edges**.
8. **Unbuilt land:** Finished park / lawn / planting — **never** dirt lots, construction grids, or “coming soon” signs.
9. **Registration:** Use the guide PNG as img2img reference when present. Guide colours: **green** = ground footprint, **blue** = max volume, **red cross** = front-centre ground anchor.
10. **Site references (composition, not pixel art):**  
    - `docs/franchise-property/FRANCHISE_LEVEL_1_LAYOUT.png`  
    - Permanent zones (world m): parking X 6–64 Y 50–104; concessions X 176–234 Y 56–104; tickets front entrance; merchandise X 176–234 Y 12–50; global X 6–64 Y 12–40; arena reservation X 70–170 Y 12–82 with gym at centre court (120, 47).

### Deliverable paths

| Role | Path pattern |
|---|---|
| Master PNG (this batch output) | `design/franchise-property/masters/<relative>.png` |
| Runtime WebP (later pipeline) | `public/images/franchise-property/<relative>.webp` |
| Registration guide | `docs/franchise-property/guides/<asset-id>.png` |

---

## 3. Recommended paint order (dependencies)

1. **`env.base`** — establishes sky, roads, boulevard, service lanes, lot ground colour.  
2. **QA existing** `court.hardwood` + `arch.a01.floor` against guides (50° foreshortening). Regenerate if they fail.  
3. **`arch.a01.apron`** — park lawn for the whole arena reservation.  
4. **`arch.a01.shell_back` → roof_frame → shell_front → apron_front`** — gym massing with cutaway; front facade low enough that court stays visible.  
5. **All five exterior `.s0` tiles** — finished landscaping in permanent zone rects.  
6. **Matching exterior `.s1` tiles** — same outer edges as s0; structure grows **in place** inside the zone.  
7. **Interior S class `.s1` plates** — after shell/floor/roof plane exist; paint full seating (do not pre-cut for facade).  
8. **`env.foreground`** — boulevard trees/lamps last so it composites over the street edge.  
9. **FX sheets** — independent; can parallel after style lock.

---

## 4. Asset inventory

**Status legend:** `EXISTS` = master + public WebP on disk (scale-test). `MISSING` = must produce.  
**Guide legend:** path if present; `NONE` if missing from `guides/`.

### 4A — Starting scene (always on at L1 / 0 upgrades) — 14 assets

| # | Status | Asset ID | Master size (px) | Canvas offset x,y | z | Master output | Runtime (later) | Guide | Visual description |
|---|---|---|---|---|---|---|---|---|---|
| 1 | MISSING | `env.base` | **3200×2000** | 0, 0 | 0 | `design/franchise-property/masters/env/base.png` | `public/images/franchise-property/env/base.webp` | `docs/franchise-property/guides/env.base.png` | Opaque full canvas. Sky + soft distant skyline (bleed above focus). Lot ground, service road (north), service lanes flanking arena, sidewalk, boulevard (south), perimeter planting. Warm daytime. Roads permanent; never covered by facilities. |
| 2 | MISSING | `ext.global_expansion.plaza.s0` | **740×536** | 188, 392 | 300 | `…/masters/exterior/global_expansion/plaza_s0.png` | `…/exterior/global_expansion/plaza_s0.webp` | `docs/franchise-property/guides/ext.global_expansion.plaza.s0.png` | Left-back Global Plaza zone: finished flagpole park / lawn landscaping. No tower yet. Full zone tile. |
| 3 | MISSING | `ext.merchandise.retail.s0` | **716×474** | 2252, 546 | 310 | `…/masters/exterior/merchandise/retail_s0.png` | `…/exterior/merchandise/retail_s0.webp` | `docs/franchise-property/guides/ext.merchandise.retail.s0.png` | Right-wing Merchandise zone: finished garden / lawn dressing. No cart yet. Full zone tile. |
| 4 | MISSING | `arch.a01.apron` | **1201×722** | 999, 666 | 400 | `…/masters/arch/a01-neighborhood-gym/apron.png` | `…/arch/a01-neighborhood-gym/apron.webp` | `docs/franchise-property/guides/arch.a01.apron.png` | Ground-only (≤ 0.5 m): lawn, paths, planting for entire arena reservation + plaza. Outdoor half-court / park feel. No walls. |
| 5 | MISSING | `arch.a01.shell_back` | **492×335** | 1348, 786 | 410 | `…/masters/arch/a01-neighborhood-gym/shell_back.png` | `…/arch/a01-neighborhood-gym/shell_back.webp` | `docs/franchise-property/guides/arch.a01.shell_back.png` | Neighborhood Gym back + side walls, BOH mass. Red brick. Nothing in front of the court back line. Open toward camera so court can show. |
| 6 | EXISTS* | `arch.a01.floor` | **481×260** | 1359, 861 | 420 | `…/masters/arch/a01-neighborhood-gym/floor.png` | `…/arch/a01-neighborhood-gym/floor.webp` | `docs/franchise-property/guides/arch.a01.floor.png` | Interior floor surround inside walls. Court drawn separately on top. *QA vs 50° guide before treating as final.* |
| 7 | EXISTS* | `court.hardwood` | **344×143** | 1428, 920 | 430 | `…/masters/court/hardwood.png` | `…/court/hardwood.webp` | `docs/franchise-property/guides/court.hardwood.png` | Regulation hardwood, long axis left–right, shared by all architectures. *QA vs 50° guide; regenerate if too top-down.* |
| 8 | MISSING | `arch.a01.roof_frame` | **492×335** | 1348, 786 | 470 | `…/masters/arch/a01-neighborhood-gym/roof_frame.png` | `…/arch/a01-neighborhood-gym/roof_frame.webp` | `docs/franchise-property/guides/arch.a01.roof_frame.png` | Open painted-steel truss cutaway roof. No closed roof. Rigging cables drop to S-class rig plane at court centre. |
| 9 | MISSING | `arch.a01.shell_front` | **489×92** | 1351, 1029 | 500 | `…/masters/arch/a01-neighborhood-gym/shell_front.png` | `…/arch/a01-neighborhood-gym/shell_front.webp` | `docs/franchise-property/guides/arch.a01.shell_front.png` | Front (south) facade: entrance, roll-up side door, hand-painted wall sign (no real brands). Height ≤ ~7 m so bowl/court stay visible over it. |
| 10 | MISSING | `arch.a01.apron_front` | **1208×314** | 992, 1074 | 505 | `…/masters/arch/a01-neighborhood-gym/apron_front.png` | `…/arch/a01-neighborhood-gym/apron_front.webp` | `docs/franchise-property/guides/arch.a01.apron_front.png` | Trees, lamps, planters between facade and plaza edge (≤ 6 m). Drawn over facade base. |
| 11 | MISSING | `ext.parking.lot.s0` | **718×637** | 210, 880 | 600 | `…/masters/exterior/parking/lot_s0.png` | `…/exterior/parking/lot_s0.webp` | `docs/franchise-property/guides/ext.parking.lot.s0.png` | **Permanent** front-left parking zone: finished lawn / tree-row landscaping. No pavement yet. Full zone tile (same rect as s1/s2). |
| 12 | MISSING | `ext.concessions.food.s0` | **708×520** | 2260, 997 | 610 | `…/masters/exterior/concessions/food_s0.png` | `…/exterior/concessions/food_s0.webp` | `docs/franchise-property/guides/ext.concessions.food.s0.png` | **Permanent** front-right concessions zone: picnic lawn / garden dressing. No stand yet. Full zone tile. |
| 13 | MISSING | `ext.ticket_sales.gate.s0` | **683×200** | 1253, 1317 | 630 | `…/masters/exterior/ticket_sales/gate_s0.png` | `…/exterior/ticket_sales/gate_s0.webp` | `docs/franchise-property/guides/ext.ticket_sales.gate.s0.png` | Front entrance ticketing zone: finished landscaping / path to plaza. No booth yet. Full zone tile. |
| 14 | MISSING | `env.foreground` | **3200×341** | 0, 1598 | 800 | `…/masters/env/foreground.png` | `…/env/foreground.webp` | `docs/franchise-property/guides/env.foreground.png` | Street trees, lamps, hedges along near boulevard (Y ≥ 118 m, ≤ 6 m tall). Must not cover ticketing or parking. |

### 4B — First-purchase plates (P0; needed to judge Level 1 look) — 10 assets

Same permanent rects as matching s0. Structure grows **in place**; unused area stays landscaping matching s0 outer edge.

| # | Status | Asset ID | Master size | Offset x,y | z | Master output | Guide | Visual description |
|---|---|---|---|---|---|---|---|---|
| 15 | MISSING | `ext.global_expansion.plaza.s1` | 740×536 | 188, 392 | 300 | `…/exterior/global_expansion/plaza_s1.png` | `guides/ext.global_expansion.plaza.s1.png` | Local branding monument / small plaza signage inside Global zone. Full zone tile. |
| 16 | MISSING | `ext.merchandise.retail.s1` | 716×474 | 2252, 546 | 310 | `…/exterior/merchandise/retail_s1.png` | `guides/ext.merchandise.retail.s1.png` | Merchandise cart in Merchandise zone. Full zone tile. |
| 17 | MISSING | `int.s.arena_capacity.bowl.s1` | 450×264 | 1372, 843 | 440 | `…/interior/s/arena_capacity/bowl_s1.png` | `guides/int.s.arena_capacity.bowl.s1.png` | Basic wooden benches in S-class bowl. Paint complete (including front rows facade will hide). Shared by arches 1–2. |
| 18 | MISSING | `int.s.sponsorships.bowl.s1` | 451×274 | 1371, 833 | 450 | `…/interior/s/sponsorships/bowl_s1.png` | `guides/int.s.sponsorships.bowl.s1.png` | Small abstract advertising banners (no real brands). |
| 19 | MISSING | `int.s.luxury_suites.upper.s1` | 451×271 | 1371, 818 | 460 | `…/interior/s/luxury_suites/upper_s1.png` | `guides/int.s.luxury_suites.upper.s1.png` | Reserved seating / upper reserved area (not enclosed boxes yet). |
| 20 | MISSING | `int.s.broadcasting.rig.s1` | 454×292 | 1368, 815 | 480 | `…/interior/s/broadcasting/rig_s1.png` | `guides/int.s.broadcasting.rig.s1.png` | Courtside camera equipment hanging at S rig plane. |
| 21 | MISSING | `int.s.entertainment.rig.s1` | 455×300 | 1367, 807 | 490 | `…/interior/s/entertainment/rig_s1.png` | `guides/int.s.entertainment.rig.s1.png` | Basic arena lighting on the same rig plane. |
| 22 | MISSING | `ext.parking.lot.s1` | 718×637 | 210, 880 | 600 | `…/exterior/parking/lot_s1.png` | `guides/ext.parking.lot.s1.png` | Small paved parking area **inside** permanent parking rect; remainder landscaping. Identical outer edge to s0. |
| 23 | MISSING | `ext.concessions.food.s1` | 708×520 | 2260, 997 | 610 | `…/exterior/concessions/food_s1.png` | `guides/ext.concessions.food.s1.png` | Small popcorn stand in permanent concessions rect. ≤ 10 m tall. Identical outer edge to s0. |
| 24 | MISSING | `ext.ticket_sales.gate.s1` | 683×200 | 1253, 1317 | 630 | `…/exterior/ticket_sales/gate_s1.png` | `guides/ext.ticket_sales.gate.s1.png` | Small ticket booth at front entrance. ≤ 9 m. Identical outer edge to s0. |

### 4C — Construction FX (P0) — 2 assets

| # | Status | Asset ID | Master size | Master output | Guide | Visual description |
|---|---|---|---|---|---|---|
| 25 | MISSING | `fx.dust-sheet` | **2048×256** | `design/franchise-property/masters/fx/dust-sheet.png` | **NONE** | 8-frame horizontal sheet, **256×256 per frame**. Warm beige construction dust puff. Transparent BG. |
| 26 | MISSING | `fx.sparkle-sheet` | **2048×256** | `design/franchise-property/masters/fx/sparkle-sheet.png` | **NONE** | 8-frame completion sparkle, white/gold, additive-friendly on dark and light ground. |

---

## 5. Counts

| Set | Total | Exists | Missing |
|---|---|---|---|
| Starting scene (4A) | 14 | 2* | 12 |
| First-purchase P0 (4B) | 10 | 0 | 10 |
| FX (4C) | 2 | 0 | 2 |
| **Batch P0 total** | **26** | **2*** | **24** |

\*Existing court + floor still need 50° registration QA.

---

## 6. Missing guides / visual references

| Gap | Impact | Workaround for generator |
|---|---|---|
| **No guides for `fx.dust-sheet`, `fx.sparkle-sheet`** | FX only | Follow size/frame notes above; no site registration |
| **Installed hardwood/floor vs 50° guides** | See package QA note | Prefer regenerating when producing shell stack if QA rejects foreshortening |
| **Style reference geometry** | Must not be copied | `references/neighborhood-gym-style.png` is materials/lighting/character only; guides + manifest own geometry |
| **Compact-layout lab mockups** | Must **not** be used as references | They relocate parking/concessions; violate permanent zones |

### Present and should be attached per asset

All P0 site assets have guides under `docs/franchise-property/guides/` (24 of 26; FX excluded). Attach Level 1 layout + style reference for world feel; never copy style-ref geometry.

---

## 7. Explicitly not in this batch

- P1: icons, props, stage-2 exteriors/interiors, `fx.light-bloom`, `fx.scaffold-small`  
- Architectures a02–a10  
- `court.hoops` (planned, not in registry yet)  
- Compact / apron-adjacent facility placements  
- Lab SVG mockups as “final” art  

Next batch after this: **ART_BATCH_02** = remaining Level 1 prototype P1 (32 files) per manifest §20.

---

## 8. Acceptance checklist (per file)

1. Exact listed pixel size; nothing painted outside the rect.  
2. Orthographic 50° / yaw 0°; verticals vertical.  
3. Shadows inside rect; lighting matches §2.  
4. Transparent BG (except opaque `env.base`).  
5. Zone s0/s1 pairs share identical outer edges.  
6. Parking / concessions / tickets / merchandise / global sit in **production** permanent rects only.  
7. `shell_front` leaves court visible (low facade).  
8. No people in focus; no real brands.  
9. Saved to the exact master path listed.  
