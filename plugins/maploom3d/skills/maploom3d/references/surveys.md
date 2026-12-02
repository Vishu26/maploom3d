# Find the strongest terrain and point-cloud evidence

A national product can be the best source at one site and several generations behind a municipal flight at the next. Select ground and point clouds independently. The two best products can come from different publishers and years.

## Search the footprint

1. Resolve the city, county/province, country, local spelling and neighborhood. Include a buffer beyond the walk for terrain seams, upstream grades and buildings cut by the boundary. `discover.py` accepts `--country NL --jurisdiction "Delft, Netherlands"` to avoid a reverse lookup. Inspect `catalogChecks` for errors, empty hits or truncated pages. `moreResultsAvailable` means the catalog returned a first page. Narrow by jurisdiction or follow pagination on the most relevant providers.
2. The collector queries OpenTopography including federated records, spatial ArcGIS search, USGS 3DEP DEM and LiDAR in the US, and the Dutch national AHN ground tile index in the Netherlands. Supply additional regional STAC APIs with repeated `--stac https://…` options. Geographic search usually intersects a catalog bounding box. Confirm the tile polygon and coverage of the actual walk.
3. Search the municipality, county, regional GIS, water/flood authority, transport authority, national mapping agency, university and local survey project pages. Search in the local language for both the raster and original point clouds. Look for downloadable GeoTIFF/COG, LAS/LAZ, COPC or EPT, the collection report and tile index. A map preview or hillshade alone does not supply elevation samples. Examples of discovery entrances include NOAA Digital Coast, Canada's Open Maps / HRDEM, England's Environment Agency National LIDAR Programme, IGN France LiDAR HD, Dutch AHN, Spain's PNOA and state or municipal open data portals. [NOAA Digital Coast](https://coast.noaa.gov/dataviewer/) · [IGN LiDAR HD](https://geoservices.ign.fr/lidarhd) · [England survey archive](https://environment.data.gov.uk/survey) · [AHN point clouds](https://www.ahn.nl/ahn-puntenwolkviewer) · [OpenTopography](https://portal.opentopography.org/datasets)
4. Compare each serious candidate using the fields below. Seek another independent local or national source for gaps. Stop when the credible publishers for this jurisdiction have been checked and remaining leads would not improve coverage, accuracy or the target epoch. Record unavailable or access-limited catalogs, remaining gaps, and the global fallback where it is actually needed.

| Field | Ground surface | Building and canopy evidence |
| --- | --- | --- |
| Product | Explicit bare-earth DTM, hydro-flattened if appropriate | Classified point returns, source cloud, or surface raster paired with compatible DTM |
| Fit | Tile union covers the route, including approach; inspect the valid-data mask | Tile intersects roofs and supplies enough returns across the smallest roof feature |
| Detail | Native horizontal spacing, vertical RMSE, breaklines | Points/m², ground/building classes, scan pattern, noise and flight season |
| Time and alignment | Acquisition dates per tile, horizontal CRS, units and vertical datum | Compare to footprint and photos from the same epoch; check offsets on road/roof controls |
| Reuse | Publisher, metadata and asset URLs, license and attribution | Check access and derivative/redistribution terms independently |

Choose among usable products by actual coverage, ground classification, alignment, vertical accuracy, native detail and fit to the target year. A 0.25 m upsample of a 10 m DEM loses to a genuine 1 m ground survey. A 20 points/m² point cloud is not a 20 cm raster. A newer canopy DSM can be worse for walking than an older bare-earth DTM. Record the best included source and the strongest rejected alternative with reasons under `selection.ground` and `selection.pointCloud`. Keep the untouched metadata and input hashes alongside the scene.

## Bring a surveyed DTM into the scene

Install `rasterio` in a project environment for `--dem`. Crop a cloud-optimized raster with a small halo before hashing or importing it. For multiple tiles, mosaic them first after checking CRS, vertical units and datum. These optional GDAL commands use a source in a single known CRS and a WGS84 bounding box.

```sh
gdalbuildvrt survey.vrt ground-tile-*.tif
gdalwarp -te_srs EPSG:4326 -te WEST SOUTH EAST NORTH -r bilinear survey.vrt terrain.tif
```

Inspect `gdalinfo terrain.tif` for bounds, NoData, pixel size, units and CRS. The builder samples the GeoTIFF into the same metric coordinate frame as the footprints. It caps a single starter mesh at 513 × 513 vertices and records its actual spacing separately from source spacing. Tile the renderer to preserve native detail on large sites. Pass `--vertical-scale 0.3048` for international feet, after checking source units. For surveyed feet or differing vertical datums, use the specified unit/datum transformation. Confirm control elevations at more than one point.

For voids, inspect the mask for buildings, water and tile seams. Prefer neighboring or compatible overlapping DTM data. For a bounded gap within one continuous surface, `--dem-fill-distance-m METRES` explicitly opts into interpolation and reports the number of affected samples. Keep measured elevations on either side of stairs, walls, channels and bridges. If most of a landmark or crossing is interpolated, record that limitation and model its local controls from a survey, cross-section or photographs.

The keyless fallback uses Mapzen's public Skadi HGT tiles. The output reports the tile sampling interval in arcseconds, the render grid spacing in metres, the origin elevation and provider attributions. Source survey precision and native ground sampling vary by region. [Terrain Tiles on AWS Open Data](https://registry.opendata.aws/terrain-tiles/) · [Provider attributions](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
