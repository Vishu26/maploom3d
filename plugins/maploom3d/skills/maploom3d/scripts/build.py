#!/usr/bin/env python3
"""Bake a small real place into a portable Three.js walking scene. Python 3.9+."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import struct
import sys
import tempfile
from urllib import error, parse, request
import xml.etree.ElementTree as ET

from street import bake_streets
from citymodel import import_survey
from geography import Site, decode
from dressing import bundle_dressing, bundle_paving
from imagery import bake_imagery
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ASSETS = Path(__file__).resolve().parents[1] / 'assets' / 'viewer'
AGENT = 'Maploom3D/1.0 (+https://github.com/Vishu26/maploom3d)'
NOMINATIM = 'https://nominatim.openstreetmap.org/search'
OSM = 'https://api.openstreetmap.org/api/0.6/map'
SKADI = 'https://s3.amazonaws.com/elevation-tiles-prod/skadi'


def stamp(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec='seconds')


class Sources:
    def __init__(self, cache):
        self.cache = cache
        self.records = []

    def read(self, file, source, layer):
        data = file.read_bytes()
        self.records.append({'layer': layer, 'source': source, 'snapshotTime': stamp(file.stat().st_mtime),
                             'sha256': hashlib.sha256(data).hexdigest()})
        return data

    def fetch(self, url, layer):
        self.cache.mkdir(parents=True, exist_ok=True)
        file = self.cache / hashlib.sha256(url.encode()).hexdigest()
        if not file.exists():
            req = request.Request(url, headers={'User-Agent': AGENT})
            try:
                with request.urlopen(req, timeout=45) as response:
                    data = response.read(40_000_001)
            except (error.URLError, TimeoutError) as exc:
                raise ValueError(f'{layer} download failed ({exc}). For offline input see --help.') from exc
            if not data or len(data) > 40_000_000:
                raise ValueError(f'{layer} response empty or too large. Use a smaller area or a local extract.')
            # Publish complete files in a shared cache even if another build is running.
            with tempfile.NamedTemporaryFile(dir=self.cache, delete=False) as temp:
                temp.write(data)
            os.replace(temp.name, file)
        return self.read(file, url, layer)


def locate(args, sources):
    if args.center:
        return args.center, args.name or f'{args.center[0]:.5f}, {args.center[1]:.5f}'
    url = NOMINATIM + '?' + parse.urlencode({'q': args.place, 'format': 'jsonv2', 'limit': 5})
    choices = json.loads(sources.fetch(url, 'place lookup'))
    if not choices:
        raise ValueError('No matching place. Add a city and country or give --center LAT LON.')
    if (len(choices) > 1 and args.match is None) or not 1 <= (args.match or 1) <= len(choices):
        choices_text = '\n'.join(f'  {i}. {p["display_name"]} ({p["lat"]}, {p["lon"]})' for i,p in enumerate(choices,1))
        raise ValueError('Choose the intended result with --match NUMBER or give coordinates:\n'+choices_text)
    p = choices[(args.match or 1)-1]
    return (float(p['lat']), float(p['lon'])), args.name or p['display_name'].split(',')[0]


def tile_name(lat, lon):
    return f'{"N" if lat>=0 else "S"}{abs(lat):02d}{"E" if lon>=0 else "W"}{abs(lon):03d}'


def elevation(site, sources, args):
    if args.dem:
        from raster import sample_dem
        with args.dem.open('rb') as f:
            digest = hashlib.sha256()
            for chunk in iter(lambda: f.read(1048576), b''):
                digest.update(chunk)
        sources.records.append({'layer':'survey DEM','source':args.dem_source or args.dem.name,
                                'credit':args.dem_credit,'sha256':digest.hexdigest()})
        return sample_dem(args.dem,site,args.grid_m,args.vertical_scale,args.dem_fill_distance_m)
    if args.flat:
        return {'size': 2, 'values': [0]*4, 'datumOffsetM': 0, 'mode': 'flat estimate'}
    tiles, values = {}, []
    size = min(161, max(9, 2 * math.ceil(site.radius/20) + 1))
    for row in range(size):
        for col in range(size):
            x,z = [(2*i/(size-1)-1)*site.radius for i in (col,row)]
            lat,lon = site.geo(x,z)
            south,west = math.floor(lat), math.floor(lon)
            name = tile_name(south,west)
            if name not in tiles:
                if args.hgt_dir:
                    file = args.hgt_dir / (name+'.hgt')
                    raw = sources.read(file,file.name,'local elevation')
                else:
                    raw = gzip.decompress(sources.fetch(f'{SKADI}/{name[:3]}/{name}.hgt.gz','terrain'))
                n = math.isqrt(len(raw)//2)
                if len(raw) != n*n*2 or n < 2:
                    raise ValueError(f'Invalid signed 16-bit square HGT tile {name}.')
                tiles[name] = n,raw
            n,raw = tiles[name]
            u,v = (lon-west)*(n-1), (1-(lat-south))*(n-1)
            i,j = min(n-2,int(u)),min(n-2,int(v))
            ax,az = u-i,v-j
            total = weight = 0.0
            for dx,dz,w in ((0,0,(1-ax)*(1-az)),(1,0,ax*(1-az)),(0,1,(1-ax)*az),(1,1,ax*az)):
                val = struct.unpack_from('>h', raw, 2*((j+dz)*n+i+dx))[0]
                if val != -32768:
                    total += val*w
                    weight += w
            if weight < 1e-8:
                raise ValueError('Elevation coverage has a void. Supply local HGT tiles or use --flat for a labeled estimate.')
            values.append(round(total/weight,2))
    base = values[len(values)//2]
    return {'size':size,'values':[round(v-base,2) for v in values], 'datumOffsetM':base,
            'mode':'local HGT' if args.hgt_dir else 'Mapzen terrain tiles',
            'sourceGridArcseconds':{name:round(3600/(tile[0]-1),4) for name,tile in tiles.items()},
            'sceneSpacingM':round(2*site.radius/(size-1),2)}


def build(args):
    if args.lighting_time:
        lighting_time=datetime.fromisoformat(args.lighting_time.replace('Z','+00:00'))
        if lighting_time.tzinfo is None:raise ValueError('--lighting-time needs a time zone offset or Z.')
    if args.timezone:
        try:
            ZoneInfo(args.timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Unknown IANA time zone: {args.timezone}") from exc
    if not 16<=args.ortho_max_pixels<=8192:raise ValueError('--ortho-max-pixels must be between 16 and 8192.')
    out = args.out.absolute()
    if out.exists() or out.is_symlink():
        raise ValueError(f'Output already exists. Choose a new directory: {out}')
    sources = Sources(args.cache)
    (lat,lon), name = locate(args,sources)
    site = Site(lat,lon,args.radius)
    if args.osm:
        blobs = [sources.read(file,file.name,'local OSM XML') for file in args.osm]
    else:
        urls = [OSM+'?bbox='+','.join(f'{v:.8f}' for v in box) for box in site.boxes()]
        blobs = [sources.fetch(url,'OpenStreetMap') for url in urls]
    scene,skipped = decode(blobs,site)
    terrain = elevation(site,sources,args)
    counts = Counter(a['kind'] for a in scene['areas'])
    counts.update({'lines':len(scene['lines']),'pointFeatures':len(scene['points'])})
    manifest = {'title':name,'centerLatLon':[lat,lon],'radiusM':site.radius,'boundsWSEN':site.boxes(),
                'axes':'metres; +X east, +Y up, +Z south','featureCounts':dict(counts),
                'heightSources':dict(Counter(a['heightSource'] for a in scene['areas'] if a['kind']=='building')),
                'terrain':{k:v for k,v in terrain.items() if k!='values'},'skippedGeometry':skipped,'inputs':sources.records,
                'cartography':'OSM data © OpenStreetMap contributors, ODbL 1.0; https://www.openstreetmap.org/copyright',
                'notes':['OSM heights without an explicit height tag are estimates. Survey and landmark coverage is recorded below.']}
    if not any(counts.values()):
        manifest['notes'].append('No supported mapped features in this extract. The terrain is still browseable.')
    scene.update({'title':name,'timeZone':args.timezone,'liveWeather':args.live_weather,'lightingTime':args.lighting_time,'centerLatLon':[lat,lon],'radius':site.radius,'terrain':terrain})
    if args.start_view:
        x,z,bearing=args.start_view
        if not all(map(math.isfinite,args.start_view)) or max(abs(x),abs(z))>=site.radius:raise ValueError('Start view must be inside the site and finite.')
        scene['startView']=[x,z,bearing]
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as staging:
        staged = Path(staging)/'scene'
        shutil.copytree(ASSETS,staged)
        import_survey(args,site,scene,sources,manifest)
        bundle_paving(args,scene,manifest,staged)
        bundle_dressing(args,scene,manifest,staged)
        bake_streets(args,scene,manifest,staged)
        modeled={oid for landmark in scene.get('landmarks',[]) for oid in landmark['replaces']}
        manifest['buildingCoverage']={
            'mappedFootprints':counts['building'],
            'surveyParts':manifest.get('cityModel',{}).get('parts',0),
            'authoredLandmarks':len(scene.get('landmarks',[])),
            'fallbackFootprints':sum(a['kind']=='building' and a['id'] not in modeled and not a.get('registrySurvey') for a in scene['areas'])}

        bake_imagery(args,site,scene,manifest,staged)
        (staged/'world.json').write_text(json.dumps(scene,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
        (staged/'sources.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        if args.survey_report:
            report = json.loads(args.survey_report.read_text(encoding='utf-8'))
            (staged/'survey-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        staged.rename(out)
    print(f'{name}: {dict(counts)}. Terrain: {terrain["mode"]}. Wrote {out}')
    print('Preview with: python3 -m http.server 8000 --bind 127.0.0.1 --directory "'+str(out)+'"')


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    loc = p.add_mutually_exclusive_group(required=True)
    loc.add_argument('--place',help='Place name, city and country (one cached Nominatim lookup)')
    loc.add_argument('--center',nargs=2,type=float,metavar=('LAT','LON'),help='WGS84 degrees')
    p.add_argument('--match',type=int,help='One-based result from an ambiguous --place search')
    p.add_argument('--name',help='Title to show in the viewer')
    p.add_argument('--radius',type=int,default=300,help='Half-width of the square, in metres (50–1250; default 300)')
    p.add_argument('--out',type=Path,required=True,help='New output directory')
    p.add_argument('--cache',type=Path,default=Path.home()/'.cache'/'maploom3d',help='Directory for reusable source snapshots')
    p.add_argument('--osm',type=Path,nargs='+',help='Use local OSM XML extract(s) in place of a live request')
    dem = p.add_mutually_exclusive_group()
    dem.add_argument('--flat',action='store_true',help='Use explicitly estimated flat ground')
    dem.add_argument('--hgt-dir',type=Path,help='Directory of local WGS84 signed big-endian NXXEYYY.hgt elevation tiles')
    dem.add_argument('--dem',type=Path,help='Local bare-earth GeoTIFF/VRT with CRS. Requires rasterio.')
    p.add_argument('--dem-source',help='Public URL or source identifier for the selected DEM')
    p.add_argument('--dem-credit',help='Survey attribution, license and vertical datum for the scene credits')
    p.add_argument('--grid-m',type=float,help='Requested survey mesh spacing in metres; capped at 513 samples per side')
    p.add_argument('--dem-fill-distance-m',type=float,default=0,help='Explicitly interpolate small survey voids within this distance; default 0')
    p.add_argument('--vertical-scale',type=float,default=1,help='DEM vertical unit to metres (default 1)')
    p.add_argument('--survey-report',type=Path,help='Include the discovery report with the generated scene')
    p.add_argument('--lighting-time',help='ISO timestamp with timezone to match a reference capture. In the viewer ?time=live follows the current time.')
    p.add_argument('--live-weather',action='store_true',help='Opt into Open-Meteo current weather, subject to its terms; the default scene runs offline')
    p.add_argument('--ortho',type=Path,help='Local georeferenced 8-bit RGB detail image (GeoTIFF or VRT)')
    p.add_argument('--ortho-source',help='Source URL or public identifier for the detail image')
    p.add_argument('--ortho-date',help='Acquisition date or epoch, YYYY, YYYY-MM or YYYY-MM-DD')
    p.add_argument('--ortho-credit',help='Publisher, product and license for the detail image')
    p.add_argument('--ortho-use',choices=['roofs','ground','both'],default='both',help='Surfaces to receive plan-view imagery')
    p.add_argument('--ortho-max-pixels',type=int,default=4096,help='Maximum texture dimension 16–8192 (default 4096)')
    p.add_argument('--recent-ortho',type=Path,help='Georeferenced current RGB imagery to apply inside a reviewed change mask')
    p.add_argument('--recent-date',help='Acquisition epoch of the update image')
    p.add_argument('--recent-source',help='Source URL or identifier of the update image')
    p.add_argument('--recent-credit',help='Publisher, product and license of the update image')
    p.add_argument('--change-mask',type=Path,help='Georeferenced raster: positive pixels replace detail with the current image; zero retains detail')
    p.add_argument('--start-view',nargs=3,type=float,metavar=('EAST','SOUTH','BEARING'),help='Starting point in local metres and bearing clockwise from north')
    p.add_argument('--timezone',help='IANA time zone for the local clock, e.g. Europe/Amsterdam; default UTC')
    p.add_argument('--title-photo',type=Path,help='Local rights-cleared image for the title screen')
    p.add_argument('--photo-credit',help='Attribution for the title photograph')
    city=p.add_mutually_exclusive_group()
    city.add_argument('--cityjson',type=Path,nargs='+',help='CityJSON or 3DBAG paginated CityJSONFeature collections, LoD 1 or higher')
    city.add_argument('--dutch-buildings',action='store_true',help='Fetch 3DBAG surveyed roofs and wall planes. Use a DTM in metres NAP.')
    p.add_argument('--paving',type=Path,help='Tiled ground scan or rectified close-up, normal map, physical scale and footprint polygons')
    p.add_argument('--street-views',type=Path,help='Reviewed photo and timestamped video projection manifest; see references/street-capture.md')
    p.add_argument('--city-crs',help='Horizontal CRS override for local CityJSON')
    p.add_argument('--city-z-offset',type=float,default=0,help='Metres added to CityJSON heights to align its vertical datum with the DEM')
    p.add_argument('--city-source',help='Public URL for the CityJSON survey')
    p.add_argument('--city-credit',help='Survey owner and redistribution license')
    p.add_argument('--landmarks',type=Path,help='JSON list of embedded GLB models and their local anchors; see the world guide')
    return p


if __name__ == '__main__':
    cli = parser()
    args = cli.parse_args()
    if args.match is not None and (args.center is not None or args.match < 1):
        cli.error('--match requires --place and a positive result number')
    if not math.isfinite(args.dem_fill_distance_m) or args.dem_fill_distance_m<0:
        cli.error('--dem-fill-distance-m must be nonnegative and finite')
    if args.grid_m is not None and (not math.isfinite(args.grid_m) or args.grid_m <= 0):
        cli.error('--grid-m must be positive and finite')
    try:
        build(args)
    except (OSError, ValueError, EOFError, ET.ParseError) as exc:
        cli.exit(1, f'maploom3d: {exc}\n')
