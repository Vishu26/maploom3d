# Markt, Delft

From the repository root, run the following command and open **http://127.0.0.1:8000/examples/delft/**. Select **Play** to walk into the square.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

The scene covers 95 metres in each direction from 52.0117085° N, 4.3591943° E. It includes 202 surveyed building parts, two reconstructed landmarks and 238 wall patches projected from street captures. The 0.5 m bare-earth grid has gaps under buildings. The generator filled those from nearby ground within 40 m. [Measurements and source ledger](sources.json) · [Survey and imagery decisions](survey-report.json)

The five close street photographs provide roughly 63–103 usable pixels per metre at their median wall patches. The wide panorama measures roughly 13 pixels per metre at its median patch. Fronts that rely on it can look blurry at the curb. The side-street entrance visible from the third viewpoint has incomplete façade coverage. The Stadhuis side and rear finishes and the unseen sides of the Nieuwe Kerk spire are estimates. [Registered views and masks](controls/street.json)

## Inspect or refine the walk

Use `$refine examples/delft` in Codex or `/maploom3d:refine examples/delft` in Claude Code. Add a landmark, a screenshot or a description of what should change. The bundled scene uses the plugin’s shared viewer. Three repeatable viewpoints cover the town hall, the Nieuwe Kerk and the shopfronts. Run this from the repository root with the server running to capture all three. Install Python Playwright and its Chromium browser, or pass `--chrome` with the path to an installed Chrome.

```sh
python3 plugins/maploom3d/skills/maploom3d/scripts/capture.py \
  --url http://127.0.0.1:8000/examples/delft/ \
  --stations examples/delft/controls/stations.json --out delft-review
```

For a rebake, the controls include the registered street photos and video frame, metre-scaled paving, landmark placement and the reviewed roof-change mask. To reuse the street controls, download the original media from each entry’s `source` and save it beside `street.json` under its `file` name. For the Panoramax records use the `hd` image asset at its original size. Keep the two PDOK imagery epochs and the AHN ground raster separate. Source URLs, original dates, scales, credits and input hashes are in the ledger. [Street controls](controls/street.json) · [Ground controls](controls/ground.json) · [Landmarks](controls/landmarks.json) · [Reconstruction guide](../../plugins/maploom3d/skills/maploom3d/references/street-capture.md)

## Credits

- OpenStreetMap contributors supplied the mapped features under ODbL 1.0. Rijkswaterstaat supplied the AHN DTM under CC0. The measured building surfaces are from 3DBAG, 3DGI and TU Delft, CC BY 4.0. [OpenStreetMap](https://www.openstreetmap.org/copyright) · [AHN](https://www.ahn.nl/) · [3DBAG](https://docs.3dbag.nl/en/copyright/)
- Landelijke Voorziening Beeldmateriaal / PDOK supplied the 2024 and 2026 high-resolution RGB orthophotos under CC BY. A November 2026 Copernicus Sentinel-2 L2A acquisition provided a 10 m district-scale change check. The newer orthophoto supplied the replacement pixels on the reviewed roof. [Imagery sources and selection](survey-report.json)
- The Stadhuis mesh and front texture adapt W. Bulach’s photograph and the 3DBAG envelope under CC BY-SA 4.0. The upper Nieuwe Kerk uses Olavfin's public-domain elevation. [Stadhuis photograph](https://commons.wikimedia.org/wiki/File:00_8536_Delft_-_Niederlande.jpg) · [Nieuwe Kerk elevation](https://commons.wikimedia.org/wiki/File:Kirka_Delft.jpg)
- The wall atlases adapt Cor2701’s Markt panorama (CC BY 3.0), POPtravel’s 1920 × 1080 walking-tour frame at 15:02 (CC BY 3.0), Olavfin’s elevation, and five 4032 × 3024 Panoramax photographs by Robot8A (CC BY-SA 4.0). The images were cropped, masked and projected onto surveyed surfaces. The adapted wall atlases and the walkthrough screenshot are distributed under CC BY-SA 4.0. The original media and their individual credits are linked in the controls. [Street sources](controls/street.json) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- Szilas supplied the title photograph and the source for the rectified ground tile, CC BY 4.0. Ground relief is estimated from the photo. Microsoft supplied the Rocketbox character. Poly Haven supplied additional surface and foliage materials. The README comparison pairs a crop of this photograph with a crop of the walkthrough screenshot. The comparison is distributed under CC BY-SA 4.0. [Markt photograph](https://commons.wikimedia.org/wiki/File:2026-08-07_Delft_32.jpg) · [Viewer credits](../../plugins/maploom3d/skills/maploom3d/assets/viewer/CREDITS.txt)
