# From blockout to a recognizable place

Pick an approach-to-destination walk, such as a station exit through an arch into a square. Let the user’s target views prioritize the work. One accurately modeled anchor can change the reading of an entire block.

| Pass | Work on the scene | Inspect on foot |
| --- | --- | --- |
| Silhouette | Correct ridge direction, parapets, penthouses, overhangs, wall setbacks, grade and through-openings against survey and oblique views | Look along both street approaches and across the skyline |
| Street level | Align the actual doors, mullion and bay rhythm, canopies, wall plinths, curb ramps, stairs, stops, railings and place-specific markings | Compare what is visible from a pedestrian’s eye at each corner |
| Materials | Use rights-cleared photographic surfaces or measured PBR materials, locally scaled UVs, modest normal/roughness variation and appropriate glass response | Check siding, stone coursing and paving joints against a door or stair; inspect repeated patterns at walking speed |
| Ground cover | Drape source polygons over terrain, keep markings antialiased with mipmaps or distance fields, blend transitions, place trees and furniture from inventories | Walk a sloping edge and view stripes at a grazing angle; look for contact gaps and depth flicker |
| Lighting | Share a solar direction, sky radiance and environment reflection between materials, glazing and shadows. Compute sun position for local coordinates, date and time where needed. Balance direct sun, hemispheric sky, indirect shade and exposure in linear space. Keep albedo maps in sRGB and normals/roughness linear. | Compare the same place in sun, under a deep overhang and across glass. Bright overcast should soften shadows; an arcade should retain localized sky occlusion |
| Scale and performance | Instance repeated vegetation and props, batch static meshes, set near/far planes and shadow coverage per view, stream tiles on longer walks | Check a low-end browser, resize and high-DPI displays; verify frame time, draw calls and memory on an entire route |

The starter ships the WashU single-player title layout, travel controls, collision-aware chase camera, circular minimap, searchable destinations, atmospheric scattering, sky reflections and meter-scaled material scans. The pedestrian and cyclist wear unbranded everyday clothing. Select **Play**, use **B** to cycle, **T** to change perspective and **M** for the map. Specify `--timezone Europe/Amsterdam` for a local clock. The sun direction always uses the site coordinates and UTC instant. For repeatable tests use `?time=2026-06-15T12:00:00Z`. `--live-weather` optionally fetches cloud cover and temperature from Open-Meteo and uses its reported local time zone. Follow that service's terms when enabling it. [WashU reference](https://vishu26.github.io/washusim/) · [Weather terms](https://open-meteo.com/en/terms)

For each finished location, build recognizable landmark geometry, measured roof planes, correct openings, façade materials, verified planting and site-specific photographs. Keep the shared interface and camera behavior consistent. Use `--title-photo` with `--photo-credit` for a locally sourced opening view. Apply the [overhead imagery procedure](overhead.md) to roof and ground texture. Compare a clear afternoon, grazing light and night against the chosen place. Record reference photo, camera position, heading and findings for each comparison. Check a cold boot, touch controls and relative asset paths on a subdirectory host.

## Place a modeled landmark

Pass `--landmarks landmarks.json` to bundle local, meter-scale glTF 2 `.glb` meshes with embedded textures. Positions and passage rings use world meters from the site origin, X east and Z south. At zero rotation the GLB's local axes match the world's. Positive yaw is degrees about +Y. `lift` offsets the base above sampled ground. Supply the OSM footprint IDs whose starter mesh the model replaces. Collision keeps those footprints and removes the specified passage polygons. Match the mesh opening to its polygon and model the ground grade through it. For entrances with multiple levels, extend the walk height and ceiling functions as well. A purely decorative object can omit `replaces`.

```json
[
  {"name":"Market hall","file":"models/hall.glb","at":[12,-22],"yaw":15,"lift":0,"replaces":["way/123"],"passages":[[[8,-23],[16,-23],[16,-20],[8,-20]]],"credit":"Model author, survey and image reference, license"}
]
```

Check the generated `world.json` for the site's actual footprint IDs. A glTF world transform baked in national-grid coordinates must be moved to the stated local origin before export. Ride the full approach after replacing an extrusion. A detailed façade that closes off the real walkway still needs correction.
