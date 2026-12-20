# Franchise arena replacement artwork specs

Commit baseline: property renderer on `feature/home-xp-progression`.
Projection: fixed 3200×2000 master canvas. Do not change anchors to force art.

## Contract

| Stage | Arch slug | Cohesive asset id | Suppress when present |
|------:|-----------|-------------------|------------------------|
| 1–10 | all arenas | **required** `arch.a0N.building` | `apron`, `apron_front`, `floor`, `roof_frame`, `shell_back`, `shell_front`, all `court.*`, all `interior.*` |

- File path (presentation): `/images/franchise-property/hd/arch/a0N-<slug>/building.webp`
- Registry / presentation key: `arch.a0N.building`
- Format: WebP, **straight alpha**, stylized 2D (no photo textures)
- One cohesive transparent building plate per stage
- Stages 1–3 include their courts in the building plate — do not also draw `court.*`
- Stage 4 is the first enclosed roof (L3 → L4 reveal)
- Green landscaped `apron` / `apron_front` are retired; concrete plaza + paved entrance walkway live in `env.base`
- External facilities stay
- Until the file exists, the live layered shell/floor/court stack remains the fallback

`presentScene` implements this via `ENCLOSED_ARENA_FROM_ARCH = 1`, `cohesiveArenaAssetId()`, and `COHESIVE_ARENA_RECTS`.

## Exact footprints (content bounds / visible artwork)

Use these as the **rect** for `arch.a0N.building` (master px). Prefer matching the visible silhouette; transparent padding outside the silhouette is OK but should stay inside this box.

| Stage | Filename | Anchor rect `[x, y, w, h]` | Notes |
|------:|----------|----------------------------|-------|
| 1 | `arch/a01-neighborhood-gym/building.webp` | `[1354, 789, 486, 332]` | Exposed court + shell |
| 2 | `arch/a02-community-center/building.webp` | `[1266, 729, 652, 429]` | Exposed court |
| 3 | `arch/a03-high-school-arena/building.webp` | `[1204, 666, 774, 529]` | Exposed court |
| 4 | `arch/a04-college-fieldhouse/building.webp` | `[1153, 607, 872, 615]` | **Enclosed roof** |
| 5 | `arch/a05-division-one-arena/building.webp` | `[1104, 534, 964, 716]` | Enclosed |
| 6 | `arch/a06-minor-league-arena/building.webp` | `[1067, 484, 1039, 784]` | Enclosed |
| 7 | `arch/a07-professional-arena/building.webp` | `[1026, 435, 1114, 852]` | Enclosed |
| 8 | `arch/a08-luxury-arena/building.webp` | `[999, 396, 1167, 900]` | Enclosed |
| 9 | `arch/a09-championship-arena/building.webp` | `[982, 363, 1198, 942]` | Enclosed |
| 10 | `arch/a10-billionaires-arena/building.webp` | `[968, 323, 1220, 991]` | Enclosed |

## Presentation registry entry (after art lands)

```ts
'arch.a07.building': {
  file: '/images/franchise-property/hd/arch/a07-professional-arena/building.webp',
  rect: [1026, 435, 1114, 852],
},
```

Then re-run `npm run franchise:presentation` — the generator registers existing `building.webp` files and does not overwrite them.

## Consistency rules

1. Same isometric / fixed-camera projection as existing masters.
2. Ground contact must sit on the plaza — no floating.
3. Transparent outside the building silhouette.
4. Do not include parking, concessions, or street props in the building plate.
5. No grass rings, hedges, or rectangular green patches under the arena.
6. Preserve a clean paved entrance walkway from centered front doors to the pedestrian network.
