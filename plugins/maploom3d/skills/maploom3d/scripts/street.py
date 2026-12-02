"""Project reviewed photographs and video frames onto visible measured façade planes."""
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def frame(path, seconds, target):
    ffmpeg=os.environ.get('MAPLOOM_FFMPEG') or shutil.which('ffmpeg')
    if not ffmpeg:raise ValueError('Video projection needs ffmpeg on PATH or MAPLOOM_FFMPEG pointing to its executable.')
    if not math.isfinite(seconds) or seconds<0:raise ValueError('Frame timestamp must be nonnegative seconds.')
    subprocess.run([ffmpeg,'-nostdin','-loglevel','error','-ss',str(seconds),'-i',str(path),'-frames:v','1','-y',str(target)],check=True)
    if not target.exists():raise ValueError(f'No video frame at {seconds} seconds in {path.name}.')


def add_footprint_models(world):
    """Let imagery dress actual OSM frontages where no measured city model exists."""
    parts=world.setdefault('surveyBuildings',[]);terrain=world['terrain'];n=terrain['size'];r=world['radius']
    for b in world['areas']:
        if b['kind']!='building' or b.get('surveyed'):continue
        rings=[b['outer'],*b['holes']];vertices=[];walls=[];roof=[]
        def floor(x,z):
            row,col=[max(0,min(n-1,round((v/r+1)*(n-1)/2))) for v in (z,x)]
            return terrain['values'][row*n+col]
        top=max(floor(x,z) for x,z in b['outer'])+b['height']
        for ring in rings:
            starts=[]
            for x,z in ring:
                starts.append(len(vertices));vertices.extend([[x,floor(x,z)-.3,z],[x,top,z]])
            for a,c in zip(starts,starts[1:]+starts[:1]):walls.append([[a,c,c+1,a+1]])
            roof.append([s+1 for s in starts])
        parts.append({'id':b['id'],'replaces':[b['id']],'v':vertices,'w':walls,'r':[roof]});b['surveyed']=True


def bake_streets(args,world,manifest,out):
    if not args.street_views:return
    try:
        import numpy as np
        from PIL import Image,ImageOps,ImageDraw
    except ImportError as exc:raise ValueError('Street projection requires Pillow and numpy.') from exc
    records=json.loads(args.street_views.read_text());base=args.street_views.parent;add_footprint_models(world)
    parts=world['surveyBuildings'];cache=[];credits=[]
    def homography(points,pixels):
        equations=[];values=[]
        for (s,t),(u,v) in zip(points,pixels):
            equations.extend([[s,t,1,0,0,0,-u*s,-u*t],[0,0,0,s,t,1,-v*s,-v*t]]);values.extend([u,v])
        try:return np.r_[np.linalg.solve(equations,values),1].reshape(3,3)
        except np.linalg.LinAlgError as exc:raise ValueError('Photo controls must span a quadrilateral.') from exc
    for ix,record in enumerate(records):
        if not all(record.get(k) for k in ('name','source','credit','file')):raise ValueError('Each street view needs name, file, source and credit.')
        path=base/record['file']
        with tempfile.TemporaryDirectory() as tmp:
            if 'seconds' in record:
                target=Path(tmp)/'frame.png';frame(path,float(record['seconds']),target);path=target
            with Image.open(path) as im:photo=np.asarray(ImageOps.exif_transpose(im).convert('RGB')).copy()
        h,w=photo.shape[:2];mask=None
        if record.get('mask'):
            with Image.open(base/record['mask']) as im:
                if im.size!=(w,h):raise ValueError('A validity mask must match its oriented source image.')
                mask=np.asarray(im.convert('L')).copy()
        if record.get('validPolygon'):
            region=Image.new('L',(w,h));ImageDraw.Draw(region).polygon([tuple(pt) for pt in record['validPolygon']],fill=255)
            mask=np.asarray(region) if mask is None else np.minimum(mask,np.asarray(region))
        if record.get('excludePolygons'):
            region=Image.new('L',(w,h),255)
            brush=ImageDraw.Draw(region)
            for polygon in record['excludePolygons']:
                brush.polygon([tuple(pt) for pt in polygon],fill=0)
            mask=np.asarray(region) if mask is None else np.minimum(mask,np.asarray(region))
        view=dict(record,pixels=photo,maskImage=mask);kind=view['type']
        if kind=='plane':
            points=np.asarray(view['worldCorners'],float);delta=points[:,[0,2]]-points[0,[0,2]];right=delta[1]/np.linalg.norm(delta[1]);view['right']=right;view['anchor']=points[0,[0,2]]
            view['H']=homography(list(zip(delta@right,points[:,1])),view['pixelCorners'])
            if not view.get('buildings'):raise ValueError('A planar view must identify its mapped buildings.')
        elif kind=='cylinder':
            if not view.get('controls') or len(view['controls'])<3:raise ValueError('Place at least three surveyed bearing controls around a cylindrical panorama.')
            ox,oy,oz=view['origin'];pairs=sorted((math.atan2(x-ox,oz-z)%(2*math.pi),u) for x,z,u in view['controls']);ang,pix=map(np.asarray,zip(*pairs));val=np.unwrap(pix/w*2*np.pi)*w/(2*np.pi)
            if np.any(np.diff(val)<=0):raise ValueError('Panorama columns must increase clockwise around the camera.')
            view['angle']=np.r_[ang[-1]-2*np.pi,ang,ang[0]+2*np.pi];view['columns']=np.r_[val[-1]-w,val,val[0]+w]
        else:raise ValueError('Street view type must be plane or cylinder.')
        cache.append(view);credits.append({k:record[k] for k in ('name','source','credit','date','seconds','sourceTimeSeconds') if k in record})
    # A horizontal sightline through another building is an occlusion. Test against the
    # footprint edges before projecting the panorama onto a façade behind that building.
    edges=[]
    for b in world['areas']:
        if b['kind']=='building':
            for ring in [b['outer'],*b['holes']]:edges.extend(zip(ring,ring[1:]+ring[:1]))
    lines=np.asarray(edges,float).reshape(-1,2,2);a=lines[:,0];edge=lines[:,1]-a
    def visible(origin,mid):
        o=np.asarray(origin)[[0,2]];ray=mid-o;den=ray[0]*edge[:,1]-ray[1]*edge[:,0];den=np.where(abs(den)>1e-7,den,np.inf);q=a-o
        dist=(q[:,0]*edge[:,1]-q[:,1]*edge[:,0])/den;along=(q[:,0]*ray[1]-q[:,1]*ray[0])/den
        return not np.any((dist>.001)&(dist<1-1.1/max(1,np.linalg.norm(ray)))&(along>0)&(along<1))
    def coordinates(view,x,y,z):
        if view['type']=='cylinder':
            ox,oy,oz=view['origin'];angle=np.arctan2(x-ox,oz-z)%(2*np.pi);u=np.interp(angle,view['angle'],view['columns'])%view['pixels'].shape[1];v=view['horizonY']-(y-oy)*view['focalPx']/np.maximum(.01,np.hypot(x-ox,z-oz));return u,v
        along=(x-view['anchor'][0])*view['right'][0]+(z-view['anchor'][1])*view['right'][1];h=view['H'];f=h[2,0]*along+h[2,1]*y+1
        return (h[0,0]*along+h[0,1]*y+h[0,2])/f,(h[1,0]*along+h[1,1]*y+h[1,2])/f
    atlas_size=2048
    gutter=6
    directory=out/'street';directory.mkdir();atlases=[];atlas=None
    left=top=shelf=count=0;usage=[0]*len(credits);densities=[[] for _ in credits]
    def save():
        if atlas is not None:atlas.save(out/atlases[-1],quality=96,method=5,exact=True)

    def native_density(view,start,direction,width,bottom,height):
        # Sample both axes of the image Jacobian in source pixels per world metre.
        # Near and far ends of an oblique wall can have very different sampling rates.
        x,z=(start[:,None]+direction[:,None]*width*np.array([.15,.50,.85]))
        y=bottom+height*np.array([[.25],[.75]])
        u,v=coordinates(view,x,y,z)
        def rate(uu,vv):
            du=uu-u
            if view['type']=='cylinder':
                w=view['pixels'].shape[1];du=(du+w/2)%w-w/2
            return np.hypot(du,vv-v)*10
        across=rate(*coordinates(view,x+.1*direction[0],y,z+.1*direction[1]))
        up=rate(*coordinates(view,x,y+.1,z))
        limit=view.get('pixelsPerMetre',384)
        if not math.isfinite(limit) or limit<=0:raise ValueError('pixelsPerMetre must be a positive finite ceiling.')
        return [min(limit,float(np.percentile(axis,75))) for axis in (across,up)]
    replaced={oid for model in world.get('landmarks',[]) for oid in model['replaces']}
    for b in parts:
        if replaced.intersection(b['replaces']):continue
        vertices=np.asarray(b['v'],dtype=float);texture={};keys={b['id'],*b['replaces']}
        for face_id,rings in enumerate(b['w']):
            pts=vertices[rings[0]];xz=pts[:,[0,2]];start=xz[0];direction=xz[np.argmax(np.linalg.norm(xz-start,axis=1))]-start;length=np.linalg.norm(direction)
            if length<.2:continue
            direction/=length;dist=(xz-start)@direction;lo=dist.min();width=dist.max()-lo;bottom=pts[:,1].min();height=pts[:,1].max()-bottom
            if width<.25 or height<.4:continue
            start=start+direction*lo;mid=start+direction*width/2;choices=[]
            for idx,v in enumerate(cache):
                if v.get('buildings') and keys.isdisjoint(v['buildings']):continue
                if v['type']=='plane':
                    if abs(direction@v['right'])<.82:continue
                    perpendicular=v['right'][::-1]*[1,-1]
                    if abs((mid-v['anchor'])@perpendicular)>v.get('depthM',1.2):continue
                else:
                    delta=mid-np.array(v['origin'])[[0,2]];d=np.linalg.norm(delta)
                    if d<1 or d>v.get('reachM',120) or abs(direction[0]*delta[1]-direction[1]*delta[0])/d<.2 or not visible(v['origin'],mid):continue
                u,q=coordinates(v,mid[0],bottom+min(2,height*.5),mid[1]);h,w=v['pixels'].shape[:2]
                if 0<=u<w and 0<=q<h:choices.append((idx,v))
            if not choices:continue
            rates=[native_density(v,start,direction,width,bottom,height) for _,v in choices]
            longest=atlas_size-2*gutter
            pw=max(4,min(longest,math.ceil(width*max(d[0] for d in rates))))
            ph=max(4,min(longest,math.ceil(height*max(d[1] for d in rates))))
            along=(np.arange(pw)+.5)*width/pw
            x=start[0]+along*direction[0];z=start[1]+along*direction[1]
            tile=np.zeros((ph,pw,4),dtype='uint8');used=set()
            # Work in strips. A broad, high-resolution elevation need not allocate
            # several full-resolution floating-point images for each capture.
            for row in range(0,ph,96):
                y=bottom+height-(np.arange(row,min(ph,row+96))[:,None]+.5)*height/ph
                dest=tile[row:row+len(y)]
                for idx,v in choices:
                    image=v['pixels'];h,w=image.shape[:2];u,q=np.broadcast_arrays(*coordinates(v,x,y,z))
                    cyclic=v['type']=='cylinder'
                    valid=np.isfinite(u)&np.isfinite(q)&(q>=0)&(q<=h-1)
                    if not cyclic:valid &= (u>=0)&(u<=w-1)
                    u=np.nan_to_num(u).clip(0,w-1);q=np.nan_to_num(q).clip(0,h-1)
                    i=u.astype(int);j=q.astype(int);ii=(i+1)%w if cyclic else np.minimum(i+1,w-1);jj=np.minimum(j+1,h-1)
                    mask=v['maskImage']
                    if mask is not None:valid &= np.minimum.reduce([mask[j,i],mask[j,ii],mask[jj,i],mask[jj,ii]])>127
                    if not valid.any():continue
                    du=(u-i)[...,None];dv=(q-j)[...,None]
                    rgb=(image[j,i]*(1-du)+image[j,ii]*du)*(1-dv)+(image[jj,i]*(1-du)+image[jj,ii]*du)*dv
                    dest[valid,:3]=rgb[valid].round().astype('uint8');dest[valid,3]=255;used.add(idx)
            if not used:continue
            if left+pw+2*gutter>atlas_size:top+=shelf;left=shelf=0
            if atlas is None or top+ph+2*gutter>atlas_size:
                save();atlas=Image.new('RGBA',(atlas_size,atlas_size));atlases.append(f'street/facades-{len(atlases)}.webp');left=top=shelf=0
            atlas.paste(Image.fromarray(np.pad(tile,((gutter,gutter),(gutter,gutter),(0,0)),mode='edge')),(left,top))
            texture[str(face_id)]=[len(atlases)-1,*[round(float(n),5) for n in (*start,*direction,bottom,width,height)],(left+gutter)/atlas_size,1-(top+gutter+ph)/atlas_size,pw/atlas_size,ph/atlas_size]
            left+=pw+2*gutter;shelf=max(shelf,ph+2*gutter);count+=1
            for (idx,_),density in zip(choices,rates):
                if idx in used:
                    usage[idx]+=1;densities[idx].append(min(*density,pw/width,ph/height))
        if texture:b['wallPhotos']=texture
    save()
    if not count:raise ValueError('No street image intersected a visible wall. Check surveyed controls, dimensions and camera orientation.')
    for c,n,values,view in zip(credits,usage,densities,cache):
        c['wallPatches']=n;c['sourceSizePx']=list(view['pixels'].shape[1::-1])
        if values:c['medianUsablePixelsPerMetre']=round(float(np.median(values)),1)
    manifest['streetViews']={'wallPatches':count,'sources':credits};world['facadeAtlases']=atlases
