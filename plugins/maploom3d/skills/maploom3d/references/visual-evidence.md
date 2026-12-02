# Reconstruct what a pedestrian sees

Start with a route and a short list of things a person would recognize. For each landmark, seek a view along the approach, a frontal view and a reverse or side view. Coverage on the principal street can conceal the entrance a walker actually uses.

## Find independent views

- `discover.py` queries Panoramax by extent for street/sequence IDs, capture time, direction where present, original-image links and license. It queries Wikimedia Commons for nearby geotagged files, pixel dimensions, creator and license. Check the direction and vantage manually. Some coordinates describe the subject instead of the camera. Follow adjacent sequence frames, linked Commons categories and the photographer’s location galleries to cover unseen sides. [Panoramax](https://panoramax.fr/) · [Wikimedia Commons](https://commons.wikimedia.org/)
- Search for HD walking, cycling and transit videos using the street, station, junction, local spelling, a nearby landmark, and a search in the local language. The collector returns Internet Archive video leads. Also search official visitor tours, city or university media channels, transit-operator cab views, broadcaster archives, YouTube and local photographers. For Mapillary or other street-view services, use the official viewer/API within its terms. Mark a text match as unverified until the route and frames can be matched to the map. [Internet Archive](https://archive.org/details/movies) · [Mapillary](https://www.mapillary.com/)
- Search local development applications, design-review packets, architectural elevations, transit stop inventories, accessibility plans, heritage records and municipal orthophotos. These can establish a doorway position, material, tree species or platform edge where street imagery lacks a view. Compare capture dates to reconstruction or demolition dates. Aerial photographs help with roof form and landscaping; façade finish and recess depth need oblique or eye-level evidence.

## Turn a source into a modeling decision

For each adopted reference, add an entry under `visualEvidence` in the working research report. Keep unverified candidates separate. An entry can be as small as this schema example. Its values are illustrative.

```json
{
  "feature": "OSM way or a stable project landmark ID",
  "aspect": "south entrance from the east pavement",
  "sourceURL": "permanent item or sequence URL",
  "captureDate": null,
  "vantage": {"latLon": null, "headingDeg": null},
  "video": {"start": "00:02:14", "end": "00:02:21", "observedPixels": [1920, 1080]},
  "observation": "Two steps end at the recessed doors. A ramp approaches from the left.",
  "inference": "Recess depth estimated from the side view.",
  "rights": {"creator": null, "license": null, "use": "reference only"}
}
```

Open promising originals at full resolution; labels such as “4K” are search hints. With a local video supplied or licensed for frame extraction, read the actual dimensions with `ffprobe` and extract only useful timestamps. Preserve the original aspect, date and URL with each frame. Example for a confirmed seven-second façade pass:

```sh
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate -of json walk.mp4
ffmpeg -ss 00:02:14 -i walk.mp4 -frames:v 1 south-door-134s.png
```

For a web-only source, record a timestamped link and the observed feature. Before shipping media or derived textures, record the creator, applicable license, attribution, permitted adaptations and any share-alike obligations. Keep unidentified or restricted media out of shipped assets. Place visible credit and asset-to-license mappings in the release. Model geometry from permitted observations. Where two sources disagree, use the one whose position and survey date match the target. Mark any remaining estimates.

Align reference and model by known corners and the same viewing direction. Compare silhouette, number and rhythm of bays, parapet height, material color in shade, pavement width and sightline through openings. Return to the generating geometry or lighting when multiple landmarks share a mismatch. Store comparison screenshots from the reference route and time of day.
