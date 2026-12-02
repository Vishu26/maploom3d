<p align="center"><img src="plugins/maploom3d/assets/icon.png" width="64" height="64" alt=""></p>

<h1 align="center">Maploom3D</h1>

<p align="center">Build a walkable 3D model of a real place with Codex or Claude Code.</p>

<p align="center"><a href="#install">Install</a> &nbsp;·&nbsp; <a href="#build-and-refine">Build and refine</a> &nbsp;·&nbsp; <a href="#walk-through-delft">Walk through Delft</a></p>

![Two views across the Markt toward Delft’s town hall. The photograph on the left shows its stone façade and clock tower. The simulation on the right shows a pedestrian facing the same landmark across the striped paving.](examples/delft/comparison.jpg)

<p align="center"><em>The Markt, Delft. Street photograph by Szilas (left) and a capture from the playable scene (right).</em> <a href="examples/delft/README.md#credits">Image credits</a></p>

## Install

Choose your host, run its two commands, then open a fresh session in your project.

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

<details>
<summary>Install the two skills directly in a project</summary>

Copy `maploom3d/` and `refine/` from `plugins/maploom3d/skills/` into `.agents/skills/` for Codex or `.claude/skills/` for Claude Code. Keep the two directories next to each other so they can share the reconstruction and capture tools. [Codex skills](https://developers.openai.com/codex/skills/) · [Claude Code plugins](https://code.claude.com/docs/en/plugins)

</details>

## Build and refine

| | Codex | Claude Code |
| --- | --- | --- |
| Build a place | `$maploom3d` | `/maploom3d:maploom3d` |
| Refine a scene | `$refine` | `/maploom3d:refine` |

**For a first build**, give the build skill a place name or coordinates and describe where you want to walk. The agent finds local sources, builds the scene, walks the route in a browser and repairs visible defects before delivery. [Build workflow](plugins/maploom3d/skills/maploom3d/SKILL.md)

> Build the Markt in Delft, Netherlands, extending 200 metres from the square. I want to walk from the town hall to the Nieuwe Kerk. Use street photos and walking footage for the shopfronts along the way.

**For another pass**, give the refine skill the scene directory. You can describe a change, attach a screenshot or let the agent choose what to improve. [Refine workflow](plugins/maploom3d/skills/refine/SKILL.md)

> `$refine ./delft` Sharpen the shop signs on the north side of the Markt and fix the flicker on the church steps.

The agent checks your requests first and also inspects the route for issues it finds independently. Say “only fix the steps” to narrow the scope. You can add requests mid-pass or run the skill again later. Matched before-and-after views and a record of verified and outstanding items live beside the scene in `.<scene-name>.maploom3d/`.

## Walk through Delft

The repository includes a playable example. Cross the Markt on foot or by bicycle to see the reconstructed Stadhuis, the Nieuwe Kerk spire and shopfronts textured from street photographs. [Reconstruction notes and source coverage](examples/delft/README.md)

From the repository root, start the local server.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open **[the Delft scene](http://127.0.0.1:8000/examples/delft/)** and select **Play**.

| Move and turn | Walk or cycle | Switch perspective | Open the map |
| --- | --- | --- | --- |
| <kbd>WASD</kbd> or arrows | <kbd>B</kbd> | <kbd>T</kbd> | <kbd>M</kbd> |

On touchscreens, use the joystick to move and drag to look around.

## How a place takes shape

| Layer | What Maploom3D uses |
| --- | --- |
| **Terrain and heights** | The agent compares local government surveys, LiDAR and bare-earth elevation models by resolution, date, datum and coverage. Catalogs include USGS 3DEP, Dutch AHN and OpenTopography. [Survey discovery](plugins/maploom3d/skills/maploom3d/references/surveys.md) |
| **Streets and buildings** | OpenStreetMap supplies footprints, courtyards, paths, water, trees and amenities. Where measured geometry is available, it supplies building heights and roof planes. [Geometry and reconstruction](plugins/maploom3d/skills/maploom3d/references/reconstruction.md) |
| **Aerial imagery** | A sharp orthophoto can preserve paving and roof detail for years. The agent checks a recent satellite or aerial view and updates areas where it confirms a change. [Overhead imagery](plugins/maploom3d/skills/maploom3d/references/overhead.md) |
| **Street-level detail** | Geotagged photographs, Panoramax sequences, local archives and timestamped walking footage show what a pedestrian sees. Registered images become façade and paving textures. [Visual sources](plugins/maploom3d/skills/maploom3d/references/visual-evidence.md) · [Photo projection](plugins/maploom3d/skills/maploom3d/references/street-capture.md) |

The browser viewer brings these layers together with a third-person character, walking and cycling controls, a searchable map, and sunlight calculated for the place and time. Source records distinguish measured surfaces from estimates. [Viewer and visual checks](plugins/maploom3d/skills/maploom3d/references/world.md)

<details>
<summary><strong>Run the discovery and build scripts directly</strong></summary>

Use Python 3.9 or later. Discovery and a fallback build use the standard library. Survey and image inputs need `rasterio`, `numpy` and `Pillow`. Video inputs also need FFmpeg.

```sh
skill=plugins/maploom3d/skills/maploom3d
python3 "$skill/scripts/discover.py" --center 52.0117 4.3592 --country NL \
  --jurisdiction 'Delft, Netherlands' --radius 200 --out delft-research.json
```

Review `surveyCandidates`, `overheadCandidates` and `visualCandidates`. Record the chosen sources in `selection` and `visualEvidence`. The report also lists catalog failures and outstanding local searches. For the build below, crop or mosaic your selected bare-earth survey to `terrain.tif` and supply its attribution.

```sh
python3 "$skill/scripts/build.py" --center 52.0117 4.3592 --radius 200 \
  --name 'Markt, Delft' --dem terrain.tif --dem-credit 'Your verified survey attribution' \
  --survey-report delft-research.json --out delft
python3 -m http.server 8000 --bind 127.0.0.1 --directory delft
```

Open `http://127.0.0.1:8000/` and select **Play**. To preview the area with Mapzen terrain, omit `--dem` and `--dem-credit`. The generator records the terrain source in `sources.json`.

Both scripts accept `--place 'Markt, Delft, Netherlands'` in place of coordinates and `--match N` to choose among results. Local OSM exports and HGT or GeoTIFF inputs support offline builds. Each build writes a new directory. Live inputs are cached with provenance. Set a fresh `--cache` directory to refresh them, or run either script with `--help` for all options.

</details>

## License and credits

Maploom3D’s code and skills use the MIT license. Three.js and Microsoft’s Rocketbox character include their MIT notices. Material and foliage scans come from Poly Haven (CC0). The Delft photographs, surveying data and derived assets have individual credits and licenses, and generated scenes retain OpenStreetMap and terrain attributions. [MIT license](LICENSE) · [Viewer credits](plugins/maploom3d/skills/maploom3d/assets/viewer/CREDITS.txt) · [Delft data and photography](examples/delft/README.md#credits)
