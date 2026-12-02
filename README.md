# Maploom3D

Build a walkable 3D simulation of a real place with Codex or Claude Code. Give it a landmark, neighborhood, or latitude and longitude. It combines surveyed terrain and building geometry with calibrated photography, frames from walking tours, and aerial imagery to build a playable third-person scene. The workflow grew out of the Washington University campus simulator. [Walk through WashU](https://vishu26.github.io/washusim/)

## Walk through the Delft example

The repository includes a playable reconstruction of the Markt. From the repository root run `python3 -m http.server 8000 --bind 127.0.0.1` and open **http://127.0.0.1:8000/examples/delft/**. Select **Play** to enter the square. It includes the Stadhuis, the Nieuwe Kerk lantern and spire, photographed shopfronts, local brick paving and a skinned pedestrian with recorded walking and running motion. [Delft sources and reconstruction notes](examples/delft/README.md)

![Third-person view facing the Stadhuis across the Markt in Delft](examples/delft/walkthrough.jpg)

## Install from GitHub

Register this repository as a plugin marketplace and install `maploom3d`.

**Codex**

```sh
codex plugin marketplace add Vishu26/maploom3d
codex plugin add maploom3d@maploom3d
```

**Claude Code**

```sh
claude plugin marketplace add Vishu26/maploom3d
claude plugin install maploom3d@maploom3d
```

In a fresh session, try this prompt. In Codex, mention `$maploom3d`. In Claude Code, invoke `/maploom3d:maploom3d`.

> Build a walkable model of the Markt in Delft, Netherlands, extending 200 metres in each direction. Find the best bare-earth survey and LiDAR for the square. Use street photos and walking footage to model the approach to the Nieuwe Kerk. Show me the scene and identify the details that are still estimates.

The build skill takes that request through source research, construction and visual inspection. It visits street-level viewpoints and repairs visible problems before handing over the first scene. [Build skill](plugins/maploom3d/skills/maploom3d/SKILL.md)

## Refine a scene

Give the agent a scene and describe anything you want changed. You can attach a screenshot, name a street corner or describe the appearance you want. For an open-ended pass, just name the scene.

| | Targeted requests alongside the agent's own review | Open-ended pass |
|---|---|---|
| Codex | `$refine ./delft Sharpen the shop signs on the Markt and fix flicker on the church steps.` | `$refine ./delft` |
| Claude Code | `/maploom3d:refine ./delft Sharpen the shop signs on the Markt and fix flicker on the church steps.` | `/maploom3d:refine ./delft` |

The agent checks your requests first, inspects the route for other defects, makes the repairs, and compares matching before-and-after views. Say “only fix the church steps” to limit a pass. You can add a request while work is in progress or run the skill again later. Each pass records your requests, the agent's own findings, what was verified and what still needs work. The journal and captures live beside the generated scene in `.<scene-name>.maploom3d/`. [Refine skill](plugins/maploom3d/skills/refine/SKILL.md)

For standalone use, copy both directories from `plugins/maploom3d/skills/` into `.agents/skills/` (Codex) or `.claude/skills/` (Claude Code) in your project. Keep `maploom3d/` and `refine/` next to each other so they can share the reconstruction and capture tools. [Codex skills](https://developers.openai.com/codex/skills/) · [Claude Code plugins](https://code.claude.com/docs/en/plugins)

## What you get

- **A source search.** Geographic catalog queries cover OpenTopography, ArcGIS open-data catalogs, USGS 3DEP in the US, Dutch AHN ground tiles and regional STAC APIs you supply. The agent follows local government, planning, mapping agency and survey leads, checks native resolution, point density, acquisition dates, datum and gaps, and documents its selections. [Survey workflow](plugins/maploom3d/skills/maploom3d/references/surveys.md)
- **Overhead textures across dates.** The workflow looks for the sharpest local orthophoto or satellite acquisition and the latest clear view. The generator keeps older detail where the site is stable, projects approved current imagery onto changed roofs and ground, and records the capture dates and credits. [Imagery workflow and bake command](plugins/maploom3d/skills/maploom3d/references/overhead.md)
- **Street-level evidence.** Panoramax sequences, geotagged Commons files and Internet Archive video leads give the agent a starting point. The baker projects selected photos, panoramas and FFmpeg-extracted video frames onto visible walls and combines them in local texture atlases. The workflow follows local-language tours, transit photos, heritage archives and elevations. It ties observations to building sides, camera positions and video timestamps, and records rights before media becomes a texture. [Visual evidence workflow](plugins/maploom3d/skills/maploom3d/references/visual-evidence.md)
- **A portable scene.** The generator bakes OSM footprints with courtyards, paths, roads, water, green space, mapped trees and street furniture, plus survey or fallback terrain. You start in the WashU-style title screen and walk or cycle as an unbranded Microsoft Rocketbox character with 2K skin, hair and clothing maps, blended locomotion and pedal and foot placement. The shared camera, solar lighting, sky reflections, circular minimap and location search travel with every place. The agent uses local evidence to replace generalized roofs and façades with measured landmarks and checks them at eye level. [Reconstruction](plugins/maploom3d/skills/maploom3d/references/reconstruction.md) · [World building](plugins/maploom3d/skills/maploom3d/references/world.md)

## Run the tools directly

From a clone, use Python 3.9 or later. Discovery and the fallback build use the standard library. Install `rasterio`, `numpy` and `Pillow` for survey and image ingestion. Video inputs use FFmpeg. [Photographic façades, surveyed buildings and ground materials](plugins/maploom3d/skills/maploom3d/references/street-capture.md)

```sh
skill=plugins/maploom3d/skills/maploom3d
python3 "$skill/scripts/discover.py" --center 52.0117 4.3592 --country NL \
  --jurisdiction 'Delft, Netherlands' --radius 200 --out delft-research.json
```

Inspect `surveyCandidates`, `overheadCandidates` and `visualCandidates`. Confirm the selected DTM covers the route and crop or mosaic it as `terrain.tif`. The report records catalog failures and outstanding local searches. Fill in `selection` and `visualEvidence` as you review sources.

```sh
python3 "$skill/scripts/build.py" --center 52.0117 4.3592 --radius 200 \
  --name 'Markt, Delft' --dem terrain.tif --dem-credit 'Your verified survey attribution' \
  --survey-report delft-research.json --out delft
python3 -m http.server 8000 --bind 127.0.0.1 --directory delft
```

Open `http://127.0.0.1:8000/` and select **Play**. Walk or turn with WASD or arrows, switch to the bicycle with **B**, change between first and third person with **T**, and open the searchable map with **M**. Touch devices have a joystick, drag-to-look and on-screen controls. To preview the area before obtaining a fine survey, omit `--dem` and `--dem-credit`. That fetches Mapzen terrain and labels it in `sources.json`.

Named places work with `--place 'Markt, Delft, Netherlands'` in either script. If the name has multiple matches, the script lists coordinates and accepts `--match N`. Local OSM exports, HGT or GeoTIFF support offline builds. Each build writes to a new directory. Each live input is cached with provenance; use a new `--cache` directory to refresh a survey. Both scripts expose their full options with `--help`.

## License and data

Maploom3D's code and instructions are MIT licensed. The example photography, data and adapted assets carry their individual credits and licenses in the example. The Rocketbox avatar and animations carry Microsoft’s MIT notice. The bundled Three.js r160 runtime carries the upstream MIT notice. Reusable material and foliage scans are credited to Poly Haven (CC0). Generated scenes preserve OpenStreetMap and terrain credits. Survey rasters, photography, footage and derived assets retain their own licenses. [Viewer credits](plugins/maploom3d/skills/maploom3d/assets/viewer/CREDITS.txt) · [MIT license](LICENSE) · [Three.js notice](plugins/maploom3d/skills/maploom3d/assets/viewer/vendor/THREE-LICENSE.txt) · [OpenStreetMap data](https://www.openstreetmap.org/copyright) · [Terrain providers](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
