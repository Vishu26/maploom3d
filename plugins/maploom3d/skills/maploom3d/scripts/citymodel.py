"""Bring survey-derived CityJSON roofs, wall planes and courtyards into the walking scene."""
import json
import math
from urllib import parse

from geography import contains


def survey_pages(args, site, sources):
    if args.cityjson:
        for file in args.cityjson:
            yield json.loads(sources.read(file,args.city_source or file.name,'CityJSON survey'))
    elif args.dutch_buildings:
        from rasterio.warp import transform
        box=site.boxes()[0]
        xs,ys=transform('EPSG:4326','EPSG:28992',[box[0],box[0],box[2],box[2]],[box[1],box[3],box[1],box[3]])
        bbox=','.join(map(str,(math.floor(min(xs)),math.floor(min(ys)),math.ceil(max(xs)),math.ceil(max(ys)))))
        url='https://api.3dbag.nl/collections/pand/items?'+parse.urlencode({'bbox':bbox,'limit':100})
        seen=set()
        while url:
            if url in seen:raise ValueError('3DBAG pagination repeated a page.')
            seen.add(url)
            page=json.loads(sources.fetch(url,'3DBAG LoD 2.2'));yield page
            url=next((l['href'] for l in page.get('links',[]) if l['rel']=='next'),None)
            if url and parse.urlsplit(url).netloc!='api.3dbag.nl':raise ValueError('Unexpected 3DBAG page origin.')


def surfaces(geometry):
    kind=geometry['type'];bounds=geometry['boundaries'];sem=geometry.get('semantics',{});values=sem.get('values')
    def flatten(bound,labels,depth):
        if depth:
            for i,item in enumerate(bound):yield from flatten(item,labels[i] if labels is not None else None,depth-1)
        else:
            tag=sem['surfaces'][labels]['type'] if labels is not None else None
            yield tag,bound
    if kind in ('Solid','MultiSolid','CompositeSolid','MultiSurface','CompositeSurface'):
        yield from flatten(bounds,values,{'Solid':2,'MultiSolid':3,'CompositeSolid':3}.get(kind,1))


def import_survey(args,site,scene,sources,manifest):
    if not (args.cityjson or args.dutch_buildings):return
    try:from rasterio.warp import transform
    except ImportError as exc:raise ValueError('Measured CityJSON buildings require rasterio.') from exc
    terrain=scene['terrain'];by_registry={a['registryId']:a for a in scene['areas'] if a.get('registryId')}
    areas=scene['areas'];parts=[];seen=set();replaced=set()
    for page in survey_pages(args,site,sources):
        header=page.get('metadata',{}) if 'features' in page else page
        tr=header.get('transform',{});scale=tr.get('scale',[1,1,1]);bias=tr.get('translate',[0,0,0]);crs=args.city_crs or header.get('metadata',{}).get('referenceSystem')
        if not crs:raise ValueError('CityJSON needs metadata.referenceSystem or --city-crs.')
        if not args.dutch_buildings and not args.city_credit:raise ValueError('Supply --city-credit for local CityJSON.')
        for feature in page.get('features',[page]):
            verts=feature.get('vertices',[])
            if not verts:continue
            ordinates=[[v[i]*scale[i]+bias[i] for v in verts] for i in range(3)]
            lon,lat=transform(crs,'EPSG:4326',*ordinates[:2]);xz=[site.point(y,x) for x,y in zip(lon,lat)]
            objects=feature['CityObjects']
            for key,obj in objects.items():
                if obj.get('type') not in ('Building','BuildingPart') or key in seen:continue
                geom=max((g for g in obj.get('geometry',[]) if g['type'] in ('Solid','MultiSolid','CompositeSolid','MultiSurface','CompositeSurface') and float(g.get('lod',0))>=1),key=lambda g:float(g['lod']),default=None)
                if geom is None:continue
                vertices=[];lookup={};walls=[];roofs=[];feet=[]
                for tag,rings in surfaces(geom):
                    if not rings or len(rings[0])<3:continue
                    face=[]
                    for ring in rings:
                        indices=[]
                        for i in ring:
                            if i not in lookup:
                                lookup[i]=len(vertices);x,z=xz[i];vertices.append([x,round(ordinates[2][i]+args.city_z_offset-terrain['datumOffsetM'],2),z])
                            indices.append(lookup[i])
                        face.append(indices)
                    if tag=='GroundSurface':feet.append(face)
                    elif tag=='WallSurface':walls.append(face)
                    elif tag=='RoofSurface':roofs.append(face)
                    else:
                        a=[vertices[i] for i in face[0]]
                        nx,ny,nz=[sum((p[(k+1)%3]-q[(k+1)%3])*(p[(k+2)%3]+q[(k+2)%3]) for p,q in zip(a,a[1:]+a[:1])) for k in range(3)]
                        if abs(ny)<.45*math.hypot(nx,nz):walls.append(face)
                        elif ny>0:roofs.append(face)
                        else:feet.append(face)
                if not (walls or roofs):continue
                xs,_,zs=zip(*vertices);r=site.radius
                if min(xs)>r or min(zs)>r or max(xs)<-r or max(zs)<-r:continue
                seen.add(key);parent=(obj.get('parents') or [key])[0];registry=parent.rsplit('.',1)[-1]
                match=by_registry.get(registry);replaces=[]
                for foot in feet:
                    outlines=[[[vertices[i][0],vertices[i][2]] for i in ring] for ring in foot];outer=outlines[0];holes=outlines[1:]
                    if not match:
                        center=[sum(pt[k] for pt in outer)/len(outer) for k in (0,1)]
                        match=next((a for a in areas if a['kind']=='building' and a['id'].startswith(('way/','relation/')) and contains(center,a['outer']) and not any(contains(center,h) for h in a['holes'])),None)
                    if not match:areas.append({'kind':'building','id':key,'outer':outer,'holes':holes,'heightSource':'survey','height':round(max(v[1] for v in vertices)-min(v[1] for v in vertices),2),'surveyed':True,'registrySurvey':True})
                if match:match['surveyed']=match['registrySurvey']=True;replaces=[match['id']];replaced.add(match['id'])
                parts.append({'id':key,'replaces':replaces,'v':vertices,'w':walls,'r':roofs})
    if not parts:raise ValueError('No surveyed buildings overlap the scene. Check the horizontal CRS, extent and LoD.')
    scene['surveyBuildings']=parts
    manifest['cityModel']={'parts':len(parts),'replacedFootprints':len(replaced),'verticalOffsetM':args.city_z_offset,
        'source':args.city_source or ('https://3dbag.nl/' if args.dutch_buildings else None),
        'credit':args.city_credit or '3DBAG by 3DGI and TU Delft, CC BY 4.0. https://docs.3dbag.nl/en/copyright/'}
