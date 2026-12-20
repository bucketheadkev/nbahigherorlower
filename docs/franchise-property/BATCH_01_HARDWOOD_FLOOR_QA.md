# Hardwood / floor vs registration guides (no files changed)

Checked 2026-12-19. Masters left untouched.

## Dimensions (pass)

| Asset | Master size | Guide size | Registry rect |
|---|---|---|---|
| `court.hardwood` | 344×143 | 344×143 | 344×143 @ (1428, 920) |
| `arch.a01.floor` | 481×260 | 481×260 | 481×260 @ (1359, 861) |

Pixel sizes match registry exactly.

## Projection / foreshortening (fail — recommend regen when locking shell)

| Asset | Guide expects | Master shows |
|---|---|---|
| `court.hardwood` | Orthographic **50°** ground footprint (foreshortened parallelogram inside the rect; green = COURT_BOX) | Near **top-down** full-bleed hardwood rectangle; markings read as plan view, not 50° plate |
| `arch.a01.floor` | Same 50° footprint for gym floor surround (green ground poly) | Flat navy wood texture filling the rect; little/no 50° foreshortening |

**Verdict:** Keep both files as scale-test placeholders. Do **not** treat them as registration-final for the Neighborhood Gym shell stack. Prefer regenerating both against their guides (and the style reference for materials only) when producing `shell_back` / `roof_frame` / `shell_front`.

## Style reference note

`design/franchise-property/references/neighborhood-gym-style.png` shows warm honey hardwood + orange paint + blue padding — use for **materials/color/lighting only**. Do not copy that image’s isometric geometry into masters; guides remain authoritative for silhouette and footprint.
