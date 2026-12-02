"""Convert a small OSM XML extract to an east/up/south, metre-based scene."""
import math
import re
import xml.etree.ElementTree as ET
from collections import Counter


class Site:
    def __init__(self, lat, lon, radius):
        if not (-90 < lat < 90 and -180 <= lon <= 180 and 50 <= radius <= 1250):
            raise ValueError('Use WGS84 coordinates and a radius of 50–1250 metres.')
        self.lat, self.lon, self.radius = lat, lon, radius
        self.north = math.pi * 6371008.8 / 180
        self.east = self.north * math.cos(math.radians(lat))
        if abs(lat) + radius / self.north >= 90 or radius / self.east > 2:
            raise ValueError('For a polar cap use a local polar projection. See the geography guide.')

    def point(self, lat, lon):
        return [round(((lon - self.lon + 180) % 360 - 180) * self.east, 2),
                round((self.lat - lat) * self.north, 2)]

    def geo(self, x, z):
        return self.lat - z / self.north, (self.lon + x / self.east + 180) % 360 - 180

    def boxes(self):
        south, west = self.geo(-self.radius, self.radius)
        north, east = self.geo(self.radius, -self.radius)
        pairs = [(west, east)] if west < east else [(west, 180), (-180, east)]
        return [(w, south, e, north) for w, e in pairs]


def metres(value):
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(m|metres|meters|ft|feet|')?\s*", value or '', re.I)
    if match:
        return float(match[1]) * (0.3048 if (match[2] or '').lower() in ('ft', 'feet', "'") else 1)


def height(tags):
    value = metres(tags.get('height'))
    if value and value <= 1200:
        return round(value, 2), 'osm-height'
    try:
        levels = float(tags.get('building:levels', ''))
        if 0 < levels <= 250:
            return round(levels * 3.1, 2), 'levels-estimate'
    except ValueError:
        pass
    return (3.2 if tags.get('building') in ('garage', 'garages', 'shed', 'hut') else 7.0), 'typology-estimate'


def kind(tags, closed=True):
    if tags.get('building') not in (None, 'no'):
        return 'building'
    if tags.get('natural') == 'water' or tags.get('waterway') == 'riverbank' or tags.get('landuse') == 'reservoir':
        return 'water'
    if tags.get('landuse') in ('grass', 'forest', 'meadow', 'recreation_ground') or tags.get('leisure') in ('park','garden','pitch') or tags.get('natural') == 'wood':
        return 'green'
    if tags.get('amenity') == 'parking' or (tags.get('highway') and tags.get('area') == 'yes'):
        return 'paved'
    if tags.get('highway') or tags.get('waterway'):
        return 'line'


def rings(parts):
    pending = [list(ids) for ids in parts if len(ids) >= 2]
    closed = []
    while pending:
        chain = pending.pop()
        while chain[0] != chain[-1]:
            for i, other in enumerate(pending):
                if chain[-1] == other[0] or chain[-1] == other[-1]:
                    pending.pop(i)
                    chain.extend((other if chain[-1] == other[0] else other[::-1])[1:])
                    break
            else:
                break
        if len(chain) >= 4 and chain[0] == chain[-1]:
            closed.append(chain[:-1])
    return closed


def contains(point, ring):
    x, z = point
    inside = False
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if (a[1] > z) != (b[1] > z) and x < (b[0]-a[0]) * (z-a[1]) / (b[1]-a[1]) + a[0]:
            inside = not inside
    return inside


def decode(blobs, site):
    nodes, ways, relations, points = {}, {}, {}, {}
    for blob in blobs:
        root = ET.fromstring(blob)
        if root.tag != 'osm' or root.find('remark') is not None:
            raise ValueError('Incomplete OSM response. Supply a complete .osm export or retry later.')
        for el in root:
            key = el.get('id')
            tags = {t.get('k'): t.get('v') for t in el.findall('tag')}
            if el.tag == 'node':
                pos = site.point(float(el.get('lat')), float(el.get('lon')))
                nodes[key] = pos
                typ = ('tree' if tags.get('natural') == 'tree' else 'bench' if tags.get('amenity') == 'bench' else 'lamp' if tags.get('highway') == 'street_lamp' else None)
                if typ and max(map(abs, pos)) <= site.radius:
                    points[key] = {'kind': typ, 'at': pos, 'id': 'node/'+key}
                    if typ == 'tree':
                        points[key].update({'leafType': tags.get('leaf_type'), 'height': metres(tags.get('height'))})
            elif el.tag == 'way':
                ways[key] = ([n.get('ref') for n in el.findall('nd')], tags)
            elif el.tag == 'relation' and tags.get('type') == 'multipolygon':
                relations[key] = ([(m.get('ref'), m.get('role') or 'outer') for m in el.findall('member') if m.get('type') == 'way'], tags)

    areas, lines, used, skipped = [], [], set(), Counter()

    def add_area(key, tags, outer, holes):
        if len(set(map(tuple, outer))) < 3:
            return
        xs, zs = zip(*outer)
        r = site.radius
        if min(xs) > r or max(xs) < -r or min(zs) > r or max(zs) < -r:
            return
        item = {'id': key, 'kind': kind(tags), 'outer': outer, 'holes': holes}
        if tags.get('name'):
            item['name'] = tags['name']
        if item['kind'] == 'building':
            item['height'], item['heightSource'] = height(tags)
            item['roof'] = tags.get('roof:shape', 'unknown')
            if tags.get('ref:bag'):item['registryId']=tags['ref:bag']
        areas.append(item)

    for key, (members, tags) in relations.items():
        if not kind(tags) or kind(tags) == 'line':
            continue
        # Cropped XML exports can contain partial relations. Never close missing geometry by guessing.
        members = [(w, role) for w, role in members if role in ('outer','inner')]
        if any(w not in ways for w, _ in members):
            skipped['incomplete-relations'] += 1
            continue
        groups = {}
        for role in ('outer', 'inner'):
            parts = [ways[w][0] for w, r in members if r == role]
            joined = rings(parts)
            if sum(map(len, joined)) != sum(len(p)-1 for p in parts) or any(n not in nodes for ring in joined for n in ring):
                break
            groups[role] = [[nodes[n] for n in ring] for ring in joined]
        if len(groups) != 2 or not groups['outer']:
            skipped['incomplete-relations'] += 1
            continue
        for outer in groups['outer']:
            add_area('relation/'+key, tags, outer, [h for h in groups['inner'] if contains(h[0], outer)])
        used.update(w for w, _ in members if kind(ways[w][1]) == kind(tags))

    for key, (ids, tags) in ways.items():
        feature = kind(tags)
        if not feature or key in used or len(ids) < 2:
            continue
        if any(n not in nodes for n in ids):
            skipped['incomplete-ways'] += 1
            continue
        path = [nodes[n] for n in ids]
        if feature == 'line':
            road = tags.get('highway', 'waterway')
            if tags.get('tunnel') not in (None, 'no') or road in ('construction','proposed'):
                continue
            width = metres(tags.get('width')) or {'footway':2,'path':1.8,'steps':2,'cycleway':2.5,'service':4,'waterway':3,'pedestrian':5}.get(road,6)
            lines.append({'id':'way/'+key,'kind':road,'width':round(min(70,max(.5,width)),2),'path':path})
        elif ids[0] == ids[-1]:
            add_area('way/'+key, tags, path[:-1], [])
    return {'areas': areas, 'lines': lines, 'points': list(points.values())}, dict(skipped)
