"""Bundle local landmark meshes and photographic title cards into a static build."""
import json
import math
from pathlib import Path
import shutil
import struct


def number(value):
    return type(value) in (float, int) and math.isfinite(value)


def pair(value):
    return isinstance(value, list) and len(value) == 2 and all(number(v) for v in value)


def bundle_dressing(args, scene, manifest, staged):
    if args.title_photo:
        suffix = args.title_photo.suffix.lower()
        if suffix not in ('.jpg', '.jpeg', '.png', '.webp') or not args.photo_credit:
            raise ValueError('Supply a JPG, PNG or WebP title photo with --photo-credit.')
        scene['titlePhoto'] = 'title' + suffix
        shutil.copyfile(args.title_photo, staged / scene['titlePhoto'])
        manifest['titlePhotoCredit'] = args.photo_credit
    if not args.landmarks:
        return
    building_ids = {area['id'] for area in scene['areas'] if area['kind'] == 'building'}
    replaced = set()
    models = json.loads(args.landmarks.read_text(encoding='utf-8'))
    if not isinstance(models, list):
        raise ValueError('Landmarks must be a JSON array.')
    (staged / 'landmarks').mkdir()
    for index, item in enumerate(models):
        if not isinstance(item, dict) or not pair(item.get('at')) or not all(isinstance(item.get(k),str) and item[k].strip() for k in ('file','name','credit')):
            raise ValueError(f'Landmark {index} needs a local GLB file, name, credit and at [east, south] in metres.')
        file = args.landmarks.parent / item['file']
        data = file.read_bytes()
        if len(data) < 20 or data[:4] != b'glTF' or struct.unpack_from('<II',data,4) != (2,len(data)) or data[16:20] != b'JSON':
            raise ValueError(f'{file.name} must be a glTF 2 binary with embedded resources.')
        gltf = json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
        if any('uri' in r and not r['uri'].startswith('data:') for r in gltf.get('buffers',[]) + gltf.get('images',[])):
            raise ValueError(f'{file.name} uses external files. Embed textures and buffers before building.')
        ids, openings = item.get('replaces', []), item.get('passages', [])
        if not isinstance(ids,list) or not all(isinstance(i,str) and i in building_ids and i not in replaced for i in ids):
            raise ValueError(f'Unknown or already replaced footprint at landmark {index}.')
        if not isinstance(openings,list) or any(not isinstance(p,list) or len(p)<3 or not all(map(pair,p)) for p in openings):
            raise ValueError('A passage is a polygon of at least three local [east, south] points.')
        if (openings and not ids) or not all(number(item.get(k,0)) for k in ('yaw','lift')):
            raise ValueError('Passages need a replaced footprint. Rotation and height offset must be finite.')
        replaced.update(ids)
        target = f'landmarks/{index}.glb'
        (staged / target).write_bytes(data)
        model = dict(name=item['name'], file=target, at=item['at'], replaces=ids, passages=openings,
                     yaw=item.get('yaw',0), lift=item.get('lift',0))
        scene.setdefault('landmarks', []).append(model)
        manifest.setdefault('landmarks', []).append(dict(name=item['name'], credit=item['credit'], replaces=ids))


def bundle_paving(args,scene,manifest,staged):
    if not args.paving:return
    spec=json.loads(args.paving.read_text());points=spec.get('regions',[])
    if not pair(spec.get('repeatM')) or min(spec['repeatM'])<=0 or not number(spec.get('bearing',0)) or not points or not all(len(r)>=3 and all(map(pair,r)) for r in points):
        raise ValueError('Paving needs repeatM in metres and one or more local polygons.')
    if not spec.get('credit') or not spec.get('source'):raise ValueError('Paving needs a source and license credit.')
    target=staged/'paving';target.mkdir();asset={k:spec[k] for k in ('regions','repeatM','bearing') if k in spec}
    for key in ('color','normal'):
        src=args.paving.parent/spec[key]
        if src.suffix.lower() not in ('.png','.jpg','.webp','.jpeg'):raise ValueError('Use web-compatible paving textures.')
        file='paving/'+key+src.suffix.lower();shutil.copyfile(src,staged/file);asset[key]=file
    scene['paving']=asset;manifest['paving']={k:spec[k] for k in ('credit','source','repeatM')}
