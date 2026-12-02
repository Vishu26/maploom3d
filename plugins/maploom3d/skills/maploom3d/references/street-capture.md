# Build street-level materials from photographs and footage

Use the view from the actual street. Put the surveyed model, OSM outlines, overhead imagery and bare-earth DEM in one coordinate frame before projecting a window or doorway. The viewer uses east, up and south in metres. Heights in the controls below are relative to the scene’s `terrain.datumOffsetM`. Run a baseline build to inspect `world.json`. `surveyBuildings` contains the measured vertices and the OSM IDs each part replaces.

## Measured envelopes

Use `--dutch-buildings` with an AHN ground raster in metres NAP to fetch all 3DBAG pages for a Dutch site. Elsewhere, use `--cityjson survey.city.json --city-credit 'Publisher, license' --city-source URL` for a local CityJSON survey. Set `--city-crs` for a missing horizontal CRS. Apply `--city-z-offset` only for a known vertical-datum conversion. The importer reads polygon interiors and roof and wall semantics, chooses the highest supplied building LoD, and replaces matched footprint geometry. Inspect whether the survey captured spires, dormers, shop windows, eaves and arcades. Supplement truncated structures with evidence-based, embedded GLBs using `--landmarks`.

## Project an image or a video frame

Install `numpy`, `Pillow` and `rasterio` in the build environment. Video inputs also need `ffmpeg` on PATH, or set `MAPLOOM_FFMPEG` to the executable. The delivered simulator runs without these tools. Pass `--street-views views.json` to `build.py`. A view may cover several adjacent, nearly coplanar buildings. Use a second view for corners or returns. Coordinates in an image refer to the full image after applying EXIF orientation. Record the native decoded video dimensions. The Delft tour distributes a 1920 × 1080 file under a title mentioning 4K.

A planar example for a local clip follows. Use four identifiable points on one surveyed plane in the order top left, top right, bottom right, bottom left. Match each pixel control to its own world control. `buildings` accepts OSM or CityJSON IDs. `validPolygon` limits use to unobscured pixels. An optional source-sized grayscale `mask` can exclude irregular obstructions such as trees, pedestrians and scaffolding. The compiler samples the original image through the perspective transform and packs the result into mipmapped atlases.

```json
[
  {
    "name": "South shopfronts",
    "file": "walk.webm",
    "seconds": 902,
    "type": "plane",
    "source": "https://commons.wikimedia.org/wiki/File:Walking_in_DELFT_-_Netherlands_-_4K_60fps_(UHD).webm",
    "credit": "POPtravel, CC BY 3.0",
    "date": "2019-07-16",
    "buildings": ["way/254138752"],
    "worldCorners": [[6.4,9.75,32.33],[-0.84,9.75,36.98],[-0.84,-0.55,36.98],[6.4,-0.55,32.33]],
    "pixelCorners": [[242,350],[554,428],[554,768],[242,798]],
    "validPolygon": [[234,352],[550,410],[560,640],[240,640]],
    "pixelsPerMetre": 55
  }
]
```

For a still, use its local image file and omit `seconds`. For a stitched cylindrical panorama, set `type` to `cylinder`, give the camera `origin` in scene metres, `horizonY` and vertical `focalPx` in image pixels, and at least three `controls` of `[east,south,imageColumn]` distributed around the camera. Columns increase clockwise. Check other window corners and both sides of the panorama seam. Level and cylindrically reproject an equirectangular source before using this mode. Mask skyline or transient objects where they enter a surveyed wall. Put broad captures first and sharper closeups last. The baker checks footprint occlusion and oblique angles before assigning a panorama to a wall. It reports how many wall patches each source reached. Inspect the remaining untextured walls on the walking route.

Use `excludePolygons` for obstructions inside the valid area. Each polygon is a list of `[column,row]` pairs in the oriented source image. Earlier views can still fill the excluded pixels. The baker estimates how many source pixels cover a metre horizontally and vertically on each wall. Omit `pixelsPerMetre` for automatic sizing, or supply it as an upper limit. The street-view entries in `sources.json` report the native image size and estimated median usable pixels per metre. Check the wall from sidewalk distance before choosing a sharper view or a different projection.

For complex depth such as arcades or sculpture, use overlapping sharp views from several moving camera positions. Extract frames at known times and remove near-duplicates, motion blur and moving subjects. In a photogrammetry tool such as COLMAP, inspect camera registration, tie the reconstruction to at least three non-collinear measured points, and check an independent length. Decimate a copy for the browser, bake normals and texture the mesh, then export a textured, metre-scaled GLB. Photographic projections onto flat walls preserve surface appearance. Recesses, archways and freestanding details need geometry and, where walkable, corresponding collision openings.

## Ground and light

Examine the lowest part of a nearby street photograph. Identify the paving bond, joint width, repeat in metres and compass direction. Rectify an unobstructed trapezoid using ground control, remove exposure gradients and feather the tile's edges. Use a measured normal map where available; identify any relief inferred from brightness. `--paving paving.json` takes local `color` and OpenGL `normal` image paths, `repeatM: [width,height]`, `bearing` clockwise from north along texture U, the source URL, credit, and `regions` as polygons of `[east,south]`. The renderer shades the detail on the terrain itself and uses the overhead photograph for wider color variation. The Delft ground uses a close crop of the August 2026 Markt photograph. Its alternating bands repeat approximately every 3.88 m in the aerial image.

Set `--lighting-time` to an ISO timestamp with an offset and `--start-view EAST SOUTH BEARING` for the comparison view. Inspect skin and cloth in sun and open shade, feet on the paving during a stride, the daylight color in glass, roof silhouettes and the edges of foreground materials. A capture's baked shadows can conflict with the simulated sun. Use a diffuse or overcast source, de-light the texture, or retain a capture-matched time of day. Repeat from a different viewpoint with a photograph or timestamp that was withheld from texture generation.
