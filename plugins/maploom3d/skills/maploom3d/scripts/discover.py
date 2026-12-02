#!/usr/bin/env python3
"""Find terrain surveys, overhead imagery, street photos and video leads around a named place or coordinates."""
import argparse
from collections import Counter
from datetime import datetime, timezone
from html import unescape
import json
from pathlib import Path
import re
from urllib.parse import quote, urlencode
import xml.etree.ElementTree as ET

from build import Sources, locate
from geography import Site

PDOK_RGB = 'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0'
PLANETARY = 'https://planetarycomputer.microsoft.com/api/stac/v1'
PDOK = 'https://service.pdok.nl/rws/actueel-hoogtebestand-nederland/atom/dtm_05m.xml'

def clean(value):
    return unescape(re.sub('<[^>]+>', '', str(value or ''))).strip()


def query(base, parameters):
    return base+'?'+urlencode(parameters,doseq=True)


def intersects(a,b):
    return a[0]<=b[2] and a[2]>=b[0] and a[1]<=b[3] and a[3]>=b[1]


def product(label):
    s = label.lower()
    if re.search(r'point cloud|pointcloud|puntenwolk|lidar point|\.la[sz]\b|copc',s): return 'point cloud'
    if re.search(r'\bdsm\b|surface model',s): return 'surface raster'
    if re.search(r'\bdtm\b|terrain model|bare.earth|maaiveld',s): return 'ground raster'
    return 'survey lead'


def resolution(title):
    match=re.search(r'(?<![\w.])(\d+(?:[.,]\d+)?)\s*(cm|m|meters?|metres?)\b',title,re.I)
    if match:
        return float(match[1].replace(',','.')) * (.01 if match[2].lower()=='cm' else 1)


class Discovery:
    def __init__(self, sources):
        self.sources=sources
        self.log=[]
        self.surveys=[]
        self.visuals=[]
        self.imagery=[]

    def search(self, provider, url, handler, *, xml=False):
        try:
            blob=self.sources.fetch(url,provider)
            data=ET.fromstring(blob) if xml else json.loads(blob)
            if not xml and data.get('error'):
                raise ValueError(str(data['error'])[:240])
            results=list(handler(data))
            for row in results:
                row['provider']=provider
                (self.imagery if 'imageryType' in row else self.visuals if 'medium' in row else self.surveys).append(row)
            more=False if xml else bool(data.get('continue') or data.get('nextStart',-1)>0 or
                   data.get('total',0)>len(results) or data.get('response',{}).get('numFound',0)>len(results) or
                   any(l.get('rel')=='next' for l in data.get('links',[])))
            self.log.append({'provider':provider,'url':url,'status':'searched','returned':len(results),'moreResultsAvailable':more})
        except (ValueError,OSError,TypeError,KeyError,ET.ParseError) as exc:
            self.log.append({'provider':provider,'url':url,'status':'incomplete','reason':str(exc)[:400]})


def opentopo(data):
    for item in data.get('Datasets',[]):
        d=item['Dataset']; title=d['name']; fmt=d.get('fileFormat','')
        yield {'title':title,'kind':product(title+' '+fmt),'format':fmt,'url':d.get('url'),
               'surveyDate':d.get('temporalCoverage'),'summary':clean(d.get('description'))[:550],
               'titleResolutionHintM':resolution(title),'credit':clean(d.get('citation'))}


def arc(data):
    for d in data.get('results',[]):
        title=d['title'];yield {'title':title,'kind':product(title), 'titleResolutionHintM':resolution(title),
                    'publisher':d.get('owner'),'providerStatus':d.get('contentStatus'),
                    'url':'https://www.arcgis.com/home/item.html?id='+d['id'],'service':d.get('url'),
                    'format':d.get('type'),'extent':d.get('extent'),'terms':clean(d.get('licenseInfo'))[:350]}


def national_map(data,kind):
    for d in data.get('items',[]):
        yield {'title':d['title'],'url':d.get('metaUrl') or d.get('downloadURL'),'asset':d.get('downloadURL'),
               'publisher':'USGS','kind':kind,'declaredCellM':1 if kind=='ground raster' else None,
               'publicationDate':d.get('publicationDate'),'format':d.get('format'),'extent':d.get('boundingBox')}


def dutch(root,bbox):
    for link in root.iter('{http://www.w3.org/2005/Atom}link'):
        if link.get('bbox') and intersects(list(map(float,link.get('bbox').split())),bbox):
            yield {'title':link.get('title'),'kind':'ground raster','declaredCellM':.5,'format':'COG',
                   'publisher':'PDOK / Rijkswaterstaat','url':PDOK,'asset':link.get('href'),'bytes':int(link.get('length','0')),
                   'extent':list(map(float,link.get('bbox').split()))}


def stac(data):
    for f in data.get('features',[]):
        p=f['properties']; assets=f.get('assets',{});title=p.get('title',f['id'])
        yield {'title':title,'kind':product(title+' '+f.get('collection','')+' '+' '.join(assets)),
               'url':next((l['href'] for l in f['links'] if l['rel']=='self'),None),'surveyDate':p.get('datetime'),
               'gsdMetadata':p.get('gsd'),'extent':f.get('bbox'), 'assets':{k:v.get('href') for k,v in assets.items()}}


def imagery_stac(data, category='overhead catalog'):
    for f in data.get('features',[]):
        p=f['properties']; links={l['rel']:l['href'] for l in f.get('links',[])}
        assets={k:{a:v[a] for a in ('href','type','roles','gsd','eo:bands') if a in v}
                for k,v in f.get('assets',{}).items() if 'href' in v and not k.startswith('tilejson')}
        yield {'title':p.get('title') or f['id'],'imageryType':category,'collection':f.get('collection'),
               'url':links.get('self'),'nativeGsdM':p.get('gsd'),'acquired':p.get('datetime') or p.get('start_datetime'),
               'cloudCoverScenePct':p.get('eo:cloud_cover'),'offNadirDegrees':p.get('view:off_nadir'),
               'platform':p.get('platform'),'extent':f.get('bbox'),'assets':assets,
               'terms':p.get('license') or f.get('license'),'licenseURL':links.get('license'),'collectionURL':links.get('collection')}


def arc_imagery(data):
    for d in arc(data):
        d.pop('kind');yield dict(d,imageryType='aerial or satellite service lead',nativeGsdM=None)


def dutch_imagery(root,bbox):
    ns={'w':'http://www.opengis.net/wms'}
    for layer in root.findall('.//w:Layer',ns):
        name=layer.findtext('w:Name','',ns);title=layer.findtext('w:Title','',ns)
        if not name or not re.search(r'\bRGB\b',title,re.I):continue
        bounds=layer.find('w:EX_GeographicBoundingBox',ns)
        extent=[float(bounds.findtext('w:'+k,namespaces=ns)) for k in ('westBoundLongitude','southBoundLatitude','eastBoundLongitude','northBoundLatitude')] if bounds is not None else None
        if extent and not intersects(extent,bbox):continue
        yield {'title':title,'imageryType':'aerial orthophoto','nativeGsdM':None if re.search(r'\d+\s+(?:en|and)\s+\d+',title,re.I) else resolution(title),
               'publisher':'PDOK / Beeldmateriaal Nederland','url':PDOK_RGB+'?service=WMS&request=GetCapabilities','layer':name,
               'service':PDOK_RGB,'extent':extent,'year':name[:4] if name[:4].isdigit() else None,
               'terms':root.findtext('.//w:AccessConstraints',None,ns),'sourceDescription':layer.findtext('w:Abstract','',ns)}


def commons(data):
    for page in data.get('query',{}).get('pages',{}).values():
        if not page.get('imageinfo'): continue
        i=page['imageinfo'][0]; ext={k:clean(v.get('value')) for k,v in i.get('extmetadata',{}).items()}
        coords=page.get('coordinates') or [{}]
        yield {'title':page['title'],'medium':i['mime'],'url':i['descriptionurl'],'asset':i['url'],
               'pixelSize':[i.get('width'),i.get('height')],'location':{k:coords[0].get(k) for k in ('lat','lon')},
               'license':ext.get('LicenseShortName'),'licenseURL':ext.get('LicenseUrl'),'creator':ext.get('Artist'),'date':ext.get('DateTimeOriginal')}


def panoramax(data):
    for f in data.get('features',[]):
        p=f['properties']; links={l['rel']:l['href'] for l in f['links']}; assets=f.get('assets',{})
        yield {'medium':'street image','title':f['id'],'url':links.get('self'),'sequence':f.get('collection'),
               'asset':assets.get('hd',{}).get('href'),'lonLat':f['geometry']['coordinates'][:2],
               'heading':p.get('view:azimuth'),'date':p.get('datetime'),'licenseURL':links.get('license'),
               'creator':p.get('geovisio:producer') or p.get('providers'),'pixelSize':p.get('pers:interior_orientation',{}).get('sensor_array_dimensions') or p.get('proj:shape',[None,None])[::-1]}


def videos(data):
    for d in data['response'].get('docs',[]):
        yield {'medium':'video lead','title':d.get('title'),'url':'https://archive.org/details/'+quote(d['identifier'],safe=''),
               'date':d.get('date'),'creator':d.get('creator'),'licenseURL':d.get('licenseurl'),
               'match':'text only; verify route, timestamp and original video dimensions'}


def unique(rows):
    found={}
    for row in rows: found.setdefault((row.get('provider'),row.get('asset') or row.get('url'),row.get('title')),row)
    return list(found.values())


def run(args):
    sources=Sources(args.cache); (lat,lon),name=locate(args,sources); site=Site(lat,lon,args.radius)
    report=Discovery(sources); label=args.jurisdiction or args.place or args.name; country=(args.country or '').lower()
    if not country or not label:
        url=query('https://nominatim.openstreetmap.org/reverse',{'lat':lat,'lon':lon,'format':'jsonv2','zoom':10})
        try:
            # Public Nominatim permits at most one request per second.
            if args.place:
                import time
                time.sleep(1.05)
            addr=json.loads(sources.fetch(url,'administrative area')).get('address',{})
            country=country or addr.get('country_code',''); label=label or ', '.join(filter(None,[addr.get('city') or addr.get('town') or addr.get('county'),addr.get('country')]))
        except (OSError,ValueError) as e: report.log.append({'provider':'administrative area','status':'incomplete','url':url,'reason':str(e)})
    label=label or name
    for bbox in site.boxes():
        w,s,e,n=bbox; box=','.join(f'{v:.7f}' for v in bbox)
        report.search('OpenTopography',query('https://portal.opentopography.org/API/otCatalog',dict(minx=w,miny=s,maxx=e,maxy=n,outputFormat='json',detail='true',include_federated='true')),opentopo)
        report.search('ArcGIS open-data catalogs',query('https://www.arcgis.com/sharing/rest/search',{'f':'json','bbox':box,'num':40,'q':'(lidar OR DTM OR "bare earth" OR "point cloud" OR "digital terrain model" OR "hoogtebestand" OR "modelo digital do terreno") AND (type:"Image Service" OR type:"LiDAR" OR type:"Scene Service" OR type:"Data" OR type:"Document Link")'}),arc)
        report.search('ArcGIS overhead imagery',query('https://www.arcgis.com/sharing/rest/search',{'f':'json','bbox':box,'num':60,'q':'(orthophoto OR orthoimagery OR aerial OR orthophotographie OR ortofoto OR luchtfoto OR \"satellite imagery\") AND (type:\"Image Service\" OR type:\"Map Service\" OR type:\"Imagery Layer\")'}),arc_imagery)
        for base,collection,category in [(PLANETARY,'sentinel-2-l2a','optical satellite'),*([(PLANETARY,'naip','aerial orthophoto')] if country=='us' else [])]:
            report.search('Planetary Computer '+collection,query(base+'/search',{'collections':collection,'bbox':box,'limit':15,'sortby':'-datetime'}),lambda d,k=category:imagery_stac(d,k))
        for base in args.imagery_stac:
            report.search('Regional overhead STAC',query(base.rstrip('/')+'/search',{'bbox':box,'limit':40}),imagery_stac)
        if country=='nl':report.search('PDOK national RGB orthophotos',PDOK_RGB+'?service=WMS&request=GetCapabilities',lambda root:dutch_imagery(root,bbox),xml=True)
        if country=='us':
            for dataset,kind in [('Digital Elevation Model (DEM) 1 meter','ground raster'),('Lidar Point Cloud (LPC)','point cloud')]:
                report.search('USGS 3DEP '+kind,query('https://tnmaccess.nationalmap.gov/api/v1/products',{'bbox':box,'datasets':dataset,'max':40}),lambda d,k=kind:national_map(d,k))
        if country=='nl':report.search('Dutch national elevation survey (AHN)',PDOK,lambda root:dutch(root,bbox),xml=True)
        for base in args.stac:
            report.search('Regional STAC',query(base.rstrip('/')+'/search',{'bbox':box,'limit':40}),stac)
        report.search('Panoramax',query('https://api.panoramax.xyz/api/search',{'bbox':box,'limit':24}),panoramax)
    params={'action':'query','generator':'geosearch','ggscoord':f'{lat}|{lon}','ggsradius':math_ceil_radius(args.radius),'ggsnamespace':6,'ggslimit':30,'prop':'imageinfo|coordinates','iiprop':'url|mime|size|extmetadata','iiextmetadatafilter':'LicenseShortName|Artist|DateTimeOriginal|LicenseUrl','format':'json'}
    report.search('Wikimedia Commons',query('https://commons.wikimedia.org/w/api.php',params),commons)
    term=re.sub(r'[^\w .-]', ' ',label.split(',')[0]).strip()
    if term:
        footage={'action':'query','format':'json','generator':'search','gsrnamespace':6,'gsrlimit':50,'gsrsearch':term+' filetype:video','prop':'imageinfo|coordinates','iiprop':'url|size|mime|extmetadata'}
        report.search('Wikimedia Commons footage',query('https://commons.wikimedia.org/w/api.php',footage),commons)
        report.search('Internet Archive',query('https://archive.org/advancedsearch.php',{'q':f'mediatype:movies AND (title:"{term}" OR subject:"{term}")','fl[]':['identifier','title','date','creator','licenseurl'],'rows':12,'output':'json'}),videos)
    surveys=unique(report.surveys); visuals=unique(report.visuals)
    imagery=unique(report.imagery)
    result={'location':{'label':label,'country':country,'centerLatLon':[lat,lon],'radiusM':site.radius},
            'createdUTC':datetime.now(timezone.utc).isoformat(timespec='seconds'),'catalogChecks':report.log,
            'surveyCandidates':surveys,'overheadCandidates':imagery,'visualCandidates':visuals,
            'localSearches':[f'{label} {t}' for t in ('open data lidar classified point clouds survey flight density','municipal GIS bare-earth DTM elevation GeoTIFF survey epoch','county regional national mapping agency LiDAR download license','latest city county national aerial orthophoto true ortho 5 cm 10 cm RGB COG flight open license','commercial submeter satellite archive acquisition cloud cover nadir imagery texture redistribution license','street level panorama city imagery Mapillary','walking tour 4K approach entrance plaza','planning permission elevation drawings streetscape transit station renovation archive')],
            'selection':{'overhead':{'detail':None,'recent':None,'changes':[],'rationale':'Compare sharpest native detail with the latest clear acquisition over the walk.'},'ground':None,'pointCloud':None,'rationale':'Pending footprint, surface class, acquisition, datum, rights and local portal checks.'},
            'visualEvidence':[]}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    with args.out.open('x',encoding='utf-8') as f:json.dump(result,f,indent=2,ensure_ascii=False);f.write('\n')
    print(f'{len(surveys)} survey candidates, {len(imagery)} overhead candidates, {len(visuals)} street and video leads. Catalog checks: {dict(Counter(c["status"] for c in report.log))}. {args.out}')


def math_ceil_radius(r):
    return int(1.415*r)+1


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);place=p.add_mutually_exclusive_group(required=True)
    place.add_argument('--place');place.add_argument('--center',nargs=2,type=float,metavar=('LAT','LON'))
    p.add_argument('--match',type=int);p.add_argument('--name');p.add_argument('--radius',type=int,default=300)
    p.add_argument('--jurisdiction',help='City or district and country for text and video searches');p.add_argument('--country',help='ISO 3166-1 alpha-2 code, e.g. NL or US')
    p.add_argument('--imagery-stac',action='append',default=[],help='Imagery STAC API root for authorized regional or commercial collections. Repeatable.')
    p.add_argument('--stac',action='append',default=[],help='Regional STAC API root supporting GET /search. Repeatable.')
    p.add_argument('--cache',type=Path,default=Path.home()/'.cache'/'maploom3d');p.add_argument('--out',type=Path,required=True)
    args=p.parse_args()
    if args.out.exists():p.error('Choose a new report path.')
    if args.match is not None and (not args.place or args.match<1):p.error('--match requires --place and a positive number')
    try:run(args)
    except (ValueError,OSError) as exc:p.exit(1,f'maploom3d: {exc}\n')
