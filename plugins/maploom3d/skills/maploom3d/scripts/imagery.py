"""Register overhead RGB imagery and composite reviewed changes in the scene's metric grid."""
from datetime import date
import hashlib
import math
import re
from raster import scene_grid, pixel_metres


def acquisition(value):
    if not value or not re.fullmatch(r'\d{4}(?:-\d{2}(?:-\d{2})?)?',value):
        raise ValueError('Give the imagery acquisition year, month or date in ISO format.')
    parts=[int(n) for n in value.split('-')]
    date(*(parts+[1,1])[:3])
    return value


def digest(path):
    with path.open('rb') as f:
        h=hashlib.sha256()
        for chunk in iter(lambda:f.read(1048576),b''):h.update(chunk)
        return h.hexdigest()


def bake_imagery(args,site,scene,manifest,staged):
    if not args.ortho and not args.recent_ortho and not args.change_mask:return
    if not args.ortho or not args.ortho_source or not args.ortho_credit:
        raise ValueError('Supply --ortho, --ortho-source, --ortho-date and --ortho-credit for the detail image.')
    if bool(args.recent_ortho)!=bool(args.change_mask) or (args.recent_ortho and not (args.recent_source and args.recent_credit)):
        raise ValueError('Updating an older orthophoto requires --recent-ortho, --recent-date, --recent-source, --recent-credit and --change-mask.')
    old_date=acquisition(args.ortho_date)
    if args.recent_ortho:
        new_date=acquisition(args.recent_date)
        # Compare only precision both products document (a mosaic may identify only its year).
        precision=min(len(new_date),len(old_date))
        if new_date[:precision]<old_date[:precision]:raise ValueError('The update imagery predates the detail source.')
    try:
        import numpy as np
        import rasterio
        from rasterio.enums import ColorInterp, Resampling
        from rasterio.vrt import WarpedVRT
    except ImportError as exc:
        raise ValueError('Overhead imagery ingestion needs rasterio (python -m pip install rasterio).') from exc
    with rasterio.open(args.ortho) as src:
        px=pixel_metres(src,site)
    n=max(2,min(args.ortho_max_pixels,math.ceil(2*site.radius/px)))
    step=2*site.radius/n
    grid=dict(crs='EPSG:4326',transform=scene_grid(site,site.radius,step),width=n,height=n)
    def register(file,source,when,credit):
        with rasterio.open(file) as src:
            rgb=[src.colorinterp.index(c)+1 for c in (ColorInterp.red,ColorInterp.green,ColorInterp.blue) if c in src.colorinterp]
            if len(rgb)!=3 or any(src.dtypes[i-1]!='uint8' for i in rgb):
                raise ValueError('Use a georeferenced 8-bit true-color RGB raster. Convert multispectral products with the documented RGB bands and reflectance stretch.')
            result={'source':source,'acquired':when,'credit':credit,'sourceCRS':str(src.crs),'inputPixelM':round(pixel_metres(src,site),4),'sha256':digest(file)}
            with WarpedVRT(src,**grid,add_alpha=ColorInterp.alpha not in src.colorinterp,resampling=Resampling.bilinear) as vrt:
                image=vrt.read(rgb);alpha=vrt.dataset_mask();return image,alpha,result
    pixels,alpha,base=register(args.ortho,args.ortho_source,old_date,args.ortho_credit)
    info={'detail':base,'appliedTo':args.ortho_use,'textureSize':[n,n],'textureSpacingM':round(step,4)}
    if args.recent_ortho:
        newer,valid,recent=register(args.recent_ortho,args.recent_source,new_date,args.recent_credit)
        with rasterio.open(args.change_mask) as src:
            if not src.crs:raise ValueError('Assign the horizontal CRS of the change mask.')
            with WarpedVRT(src,**grid,resampling=Resampling.nearest) as vrt:
                changed=vrt.read(1,masked=True).filled(0)>0
        usable=changed & (valid>0);pixels[:,usable]=newer[:,usable];alpha[usable]=valid[usable]
        info.update(recent=recent,changeMaskSha256=digest(args.change_mask),reviewedChangePixels=int(changed.sum()),
                    replacedPixels=int(usable.sum()),uncoveredChangePixels=int((changed & ~usable).sum()))
        # Changed ground with no usable current coverage falls through to the modeled material.
        alpha[changed & ~usable]=0
    if not np.any(alpha):raise ValueError('No valid RGB coverage in the site. Check bounds, CRS and source masks.')
    info['coveredPixels']=int(np.count_nonzero(alpha))
    with rasterio.open(staged/'overhead.png','w',driver='PNG',width=n,height=n,count=4,dtype='uint8') as dest:
        dest.write(pixels,indexes=[1,2,3]);dest.write(alpha,4)
    scene['overhead']={'image':'overhead.png','appliedTo':args.ortho_use};manifest['overhead']=info
