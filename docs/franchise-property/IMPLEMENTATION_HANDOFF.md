# Franchise property — implementation handoff

**Date:** 2026-12-19 (audit)  
**Branch context:** `feature/home-xp-progression` (includes Phase One foundation + lab scale-test / compact experiments)  
**Registry signature (authoritative in code + generated docs):** `151j5mp`  
**Scope of this doc:** verified requirements, asset classification, missing art, wiring status, conflicts, and a concrete sequence to ship the **actual Franchise tab** property.  
**Not in scope:** code changes, new artwork, deploy, production data.

---

## 1. Authoritative written requirements (complete design + progression)

These sources **together** define the intended Franchise property. Prefer them over lab experiments.

| Priority | Source | What it covers |
|---|---|---|
| **A (canonical art + layout)** | `docs/franchise-property/FRANCHISE_ART_MANIFEST.md` | Full art system: master canvas 3200×2000, orthographic 50° / yaw 0°, lighting/shadows, permanent zones, 10 nested arenas, interior classes S/M/L/XL, stage milestones for all 10 categories, Franchise Levels 1–50, file tree, Level 1 prototype (58 files), QA checklist, Appendix A |
| **A (machine registry)** | `docs/franchise-property/asset-registry.json` | 204 registry entries / 202 unique files, rects, anchors, z-order, paths, signature `151j5mp` |
| **A (spatial diagrams)** | `docs/franchise-property/FRANCHISE_LEVEL_1_LAYOUT.png` (+ `.svg`) | Level 1 site plan + camera view; Neighborhood Gym; reserved zones; focus rect |
| **A** | `docs/franchise-property/FRANCHISE_LEVEL_50_LAYOUT.png` (+ `.svg`) | Max developed site plan + camera view; Billionaire’s Arena; all zones at max |
| **A (code truth for coords)** | `lib/tradeup/franchiseProperty/` (`projection.ts`, `sitePlan.ts`, `facilities.ts`, `franchiseLevel.ts`, `registry.ts`, `scene.ts`, `construction.ts`, `layout.ts`) | Projection math, zone boxes, stage tables, scene builder, construction director, phone layout planner |
| **B (economy / server)** | Existing tycoon economy + `tycoon_*` RPCs (unchanged by Phase One art work) | Ownership, `$25M` entry, upgrade costs/income, arena thresholds aligned to Franchise Level table |
| **C (packaged export)** | Desktop `Franchise-Art-Specifications.zip` | Snapshot of docs + `lib/tradeup/franchiseProperty` sources for external artists (same content as repo docs/lib at packaging time) |

### Requirements that must not be diluted

From the manifest §0 / §5 / §8 / §17 (verified by reading the file):

1. **One continuous property**, one **fixed camera**, layered transparent sprites on a shared master canvas.
2. **Architecture** = total upgrades only; 10 nested arenas centred on fixed court `(120, 47)`.
3. **Facilities** = this player’s purchases only; each category owns a **permanent reserved location**; facilities **never move, shrink, or disappear**.
4. Exterior stages are **full zone tiles** (smaller stages still occupy the same registered rect; unused area is finished landscaping **in the same tile**).
5. In-between levels add **detail props**; at stage thresholds, props are **absorbed into the new stage plate** (or persisted without duplicates) — logical absorb contracts exist in `detailContinuity.ts`; **visual tests still pending**.
6. Level 1 prototype = **58 files** before producing the other nine architectures.

---

## 2. Picture / asset classification

### Visual references (not gameplay art)

| Path | Class |
|---|---|
| `docs/franchise-property/FRANCHISE_LEVEL_1_LAYOUT.png` / `.svg` | Technical site + camera diagram |
| `docs/franchise-property/FRANCHISE_LEVEL_50_LAYOUT.png` / `.svg` | Technical site + camera diagram |
| `docs/franchise-property/guides/*.png` (33 files) | **Registration guides** (footprint / volume / anchor overlays for generators) |
| `docs/franchise-property/scale-test/*.png` | Lab screenshots (framing experiments) |
| `C:\Users\swang\Downloads\Franchise-Scale-Test\Scale.png` | External **scale preview** (court+floor composite; phone CSS sizes). **Do not import into gameplay** |
| `C:\Users\swang\Downloads\Franchise-Scale-Test\combined.png` | External **combined preview**. **Do not import into gameplay** |
| `C:\Users\swang\Downloads\Franchise-Scale-Test\Auto.md` | Copy of agent instructions for the scale-test task |

### Finished / near-finished artwork (installed, scale-test)

| Path | Class | Notes |
|---|---|---|
| `public/images/franchise-property/court/hardwood.webp` | Runtime art (half-size) | Marked `ready` in **code** registry |
| `design/franchise-property/masters/court/hardwood.png` | Master PNG | Matches registry rect `1428,920,344,143` |
| `public/images/franchise-property/arch/a01-neighborhood-gym/floor.webp` | Runtime art | Marked `ready` in **code** |
| `design/franchise-property/masters/arch/a01-neighborhood-gym/floor.png` | Master PNG | Rect `1359,861,481,260` |

**Cannot fully verify without artist QA:** whether hardwood/floor foreshortening truly matches 50° orthographic guides (files read as near top-down wood textures). Treat as **installed scale-test plates** pending registration correction workflow (§9 of manifest).

### Temporary mockups (lab only — not final, not in registry)

| Path | Class |
|---|---|
| `components/tradeup/franchiseProperty/LabMockups.tsx` | SVG gym shell (open front) + parking stage 1/2 with stalls/cars; `data-final-asset="false"` |
| Dev lab toggles `labMockups` on `PropertySceneView` | Used only under `/dev/franchise-property` |

### Live Franchise tab art (legacy — different system)

| Path | Class |
|---|---|
| `public/images/franchise/arena-basic.png` | Celebration / arena tier painting |
| `public/images/franchise/arena-premium.png` | Same |
| `public/images/franchise/arena-elite.png` | Same |
| Wired by `lib/tradeup/tycoon/assets.ts` → `FranchiseScreen` | **Not** the layered property renderer |

### Package inventory

| Package | Location | Contents |
|---|---|---|
| Franchise-Art-Specifications.zip | `C:\Users\swang\OneDrive\Desktop\Franchise-Art-Specifications.zip` | Manifest, diagrams, guides, registry JSON, `lib/tradeup/franchiseProperty/*` |
| Franchise-Scale-Test (folder + zip) | `C:\Users\swang\Downloads\Franchise-Scale-Test` (+ `.zip`) | Two masters + two WebPs + Scale/combined previews + Auto.md |

---

## 3. Missing artwork (vs registry / manifest)

**Total required unique files:** 202 (`asset-registry.json` / manifest §18).  
**Present on disk under `public/images/franchise-property/` and `design/.../masters/`:** **2** (court + a01 floor).  
**Missing:** **200** unique files.

### Highest priority missing (Level 1 prototype — 58 files)

Everything in manifest §20 **except** `court.hardwood` and `arch.a01.floor`, including at least:

- `env.base`, `env.foreground`
- Remaining a01 layers: `apron`, `shell_back`, `roof_frame`, `shell_front`, `apron_front`
- Exterior P0: parking/concessions/tickets/global/merchandise **s0 + s1** (and P1 **s2** where listed)
- Interior S class stage 1–2 for capacity, sponsors, suites, broadcast, entertainment
- All 10 props, FX sheets, 10 icons

### Beyond Level 1

- Architectures a02–a10 (6 layers each)
- Interior classes M/L/XL for all interior categories/stages
- Remaining exterior stages through max
- Full prop/FX/icon set if not completed in prototype

### Registry status drift (verified)

| Source | `court.hardwood` / `arch.a01.floor` status |
|---|---|
| `lib/tradeup/franchiseProperty/registry.ts` (runtime) | `ready` |
| `docs/franchise-property/asset-registry.json` | still `pending` for all 204 entries |

Regenerate docs (`npm run franchise:property-docs`) after intentional status updates so JSON/manifest stay aligned.

---

## 4. What is connected where

### Actual Franchise tab (`FranchiseScreen` / hub)

- **Connected today:** tycoon economy UI, upgrade grid, bank/collect, arena **progress text**, celebrate flow using **3 legacy arena PNGs** (`TYCOON_ARENA_IMAGES`).
- **Not connected:** `PropertySceneView`, `lib/tradeup/franchiseProperty` scene graph, WebP property layers, lab mockups, compact layout.

### Property renderer (shared components/lib)

- `components/tradeup/franchiseProperty/PropertySceneView.tsx` — layered DOM sprites + optional debug wireframes + optional lab SVG mockups + framing modes.
- `lib/tradeup/franchiseProperty/*` — projection, site plan, facilities, registry, scene, construction, layout, framing, detail continuity, **compactLayout (experiment)**.
- Feature flag: `isFranchisePropertyV2Enabled()` — **always false in production** (`featureFlag.ts`).

### Dev lab only

- Route: `/dev/franchise-property` (`app/dev/franchise-property/page.tsx`) — 404 in production builds.
- Lab UI: `components/dev/FranchisePropertyLab.tsx` — presets, compact vs production framing, parking/concessions replay, diagnostics toggle, SVG mockups.
- Checks: `npm run check:franchise-property` (spatial, ownership, construction, framing, compact collision, etc.).

---

## 5. Conflicts: recent experiments vs original spec

Treat the following as **unapproved experiments**, not replacements for the original specification.

| Experiment | Where | Conflict with original spec |
|---|---|---|
| **Compact layout** (stage-1 parking/concessions on apron beside gym; later stages **relocate** across service lanes) | `lib/tradeup/franchiseProperty/compactLayout.ts`, lab UI | Violates **permanent facility locations** and **growth in place within the reserved zone tile**. Spec: parking stays in X 6–64 / Y 50–104 for all stages; smaller stages are landscaping within that rect, not a move to X 74–96. |
| **Compact starting-view remapping** of exterior layers + prop slots | `applyCompactLayout` | Same — remaps world boxes for visualization only; must not become production scene truth. |
| **Lab SVG mockups** | `LabMockups.tsx` | Useful for judging scale/replay; **not** registry art; must not be shipped as final. |
| **Auto-framed starting view** (`fitFocus` / gym-tight when no exterior owned) | `framing.ts`, `projection.fitFocus` | Compatible with product UX **if** focus still never crops purchased **production** footprints. Conflicts only if compact footprints replace reserved zones. |
| **Hourly income display** (called out in earlier Phase One notes) | Product brief vs older “no rate” UI rule | Policy conflict for Franchise chrome — **not verified resolved** in this audit; confirm with product before coding. |
| **Court foreshortening** | Installed hardwood/floor vs 50° guides | **Unverified** — may need registration correction or regenerate if plates are too “top-down.” |

### Detail preservation (verified logic, unverified art)

- Spec + `detailContinuity.ts`: at stage thresholds, detail props reset to 0 and must be **absorbed into the new stage artwork** (policy `absorb`; `visualTest: pending`).
- Parking L3→L4: **2× parked-car** absorbed into stage 2 plate.  
- Concessions L2→L3: **1× umbrella-table** absorbed into stage 2 plate.  
- Lab mockup for parking stage 2 draws two “kept” cars for judgment only — **does not** satisfy finished-art continuity.

---

## 6. Concrete implementation sequence (actual Franchise screen)

Separate **artwork creation** from **coding**. Do not ship compact relocation.

### Phase 0 — Decisions (human / product) — cannot be invented here

1. Confirm **production framing**: fixed full-property focus only vs allowed auto-zoom that still uses **production zone rects**.
2. Confirm **hourly income** display policy.
3. Confirm whether installed hardwood/floor pass 50° registration QA or need regen.
4. Explicitly **reject or shelve** compact relocation for production (recommended: shelve; keep lab-only behind flag).

### Phase 1 — Artwork (external generator) — no code required to start

1. Produce **Level 1 P0** masters per manifest §20 using `guides/*.png` as img2img registration references.  
2. Deliver PNG masters into `design/franchise-property/masters/...` at exact pixel sizes.  
3. Pipeline converts to half-size WebP under `public/images/franchise-property/...`.  
4. Validate in `/dev/franchise-property` with diagnostics on; apply `{dx,dy,scale}` corrections if ≤12 px / 3% (manifest §9).  
5. Complete **Level 1 P1** (props, icons, FX, stage-2 exteriors/interiors).  
6. Only then commission a02–a10 and M/L/XL interiors.

### Phase 2 — Coding (wire property into Franchise tab) — after enough P0 art

1. Keep `isFranchisePropertyV2Enabled` gating; enable for non-prod / staged rollout.  
2. In `FranchiseScreen` (or a child), mount `PropertySceneView` with **production** layout only (`layoutVariant="production"`), `labMockups={false}`.  
3. Drive scene from `sceneInputFromSnapshot(tycoonState)` + `ConstructionDirector` on confirmed upgrade RPCs (never animate on refresh).  
4. Use `planFranchiseLayout` for the 2×5 grid / no global header composition already specified.  
5. Replace or demote legacy 3-tier arena PNGs in the **main** property slot; celebration may keep tier art temporarily.  
6. Mark assets `ready` in registry as files land; regenerate `asset-registry.json` + manifest generated blocks.  
7. Add sound cues named in manifest when ready (`frx_build_*`).  
8. Do **not** call `applyCompactLayout` / `startingViewFocusCompact` in production paths.

### Phase 3 — Continuity + polish

1. Visual absorb tests for every stage threshold (start with parking 3→4, concessions 2→3).  
2. Court cutaway QA: `shell_front` must leave court visible (manifest + artLimits cutaway band y1029–1063).  
3. Add permanent `court.hoops` layer when approved (planned z 431; not yet in registry so signature stays stable until intentional bump).  
4. Prop readability: pennant/car may need larger silhouettes within existing slots (lab measurements).

### Phase 4 — Rollout

1. Staging / TestFlight with flag on.  
2. Production enable only when Level 1 prototype art + wiring pass physical iPhone QA.  
3. Lazy-load later architectures.

---

## 7. Exact paths cheat-sheet

```
docs/franchise-property/FRANCHISE_ART_MANIFEST.md
docs/franchise-property/asset-registry.json
docs/franchise-property/FRANCHISE_LEVEL_1_LAYOUT.{png,svg}
docs/franchise-property/FRANCHISE_LEVEL_50_LAYOUT.{png,svg}
docs/franchise-property/guides/<asset-id>.png
docs/franchise-property/IMPLEMENTATION_HANDOFF.md          ← this file
docs/franchise-property/scale-test/*.png                   ← lab screenshots only

lib/tradeup/franchiseProperty/*                           ← scene system
components/tradeup/franchiseProperty/PropertySceneView.tsx
components/tradeup/franchiseProperty/LabMockups.tsx       ← temporary
components/dev/FranchisePropertyLab.tsx
app/dev/franchise-property/page.tsx

design/franchise-property/masters/court/hardwood.png
design/franchise-property/masters/arch/a01-neighborhood-gym/floor.png
public/images/franchise-property/court/hardwood.webp
public/images/franchise-property/arch/a01-neighborhood-gym/floor.webp

public/images/franchise/arena-{basic,premium,elite}.png   ← live tab today
lib/tradeup/tycoon/assets.ts
components/tradeup/FranchiseScreen.tsx

Desktop: Franchise-Art-Specifications.zip
Downloads: Franchise-Scale-Test/ (+ .zip)
```

---

## 8. Cannot verify without you (or another pass)

1. **Artistic acceptance** of hardwood/floor vs 50° guides (needs eyes / registration lab).  
2. Whether product wants **auto-zoom** on the live tab or always full-property framing.  
3. Final decision on **hourly income** display.  
4. Whether any newer art exists **outside** this repo (Drive, ChatGPT exports, another machine) that was never copied into `design/` / `public/`.  
5. Contents of OneDrive Desktop ZIP beyond what was packaged earlier (assumed = docs + lib; not re-extracted in this audit).  
6. App Store / production user perception of replacing 3 arena paintings with layered property (product call).

---

## 9. One-line recommendation

**Ship the original permanent-zone layered property into `FranchiseScreen` behind the existing flag; finish Level 1 prototype art first; keep compact relocation and SVG mockups lab-only until/unless the written permanent-location rule is formally changed.**
