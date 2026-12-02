"""Sample a surveyed raster in the same local metric frame as the footprints."""
import math


def scene_grid(site, edge, step):
    """Pixel edges in the same WGS84 datum and linearized frame used by Site.point."""
    from rasterio.transform import from_origin
    return from_origin(site.lon-edge/site.east, site.lat+edge/site.north,
                       step/site.east, step/site.north)


def pixel_metres(src, site):
    from rasterio.warp import transform
    if not src.crs:
        raise ValueError('Assign the surveyed horizontal CRS before importing a raster.')
    x,y=transform('EPSG:4326',src.crs,[site.lon],[site.lat])
    affine=src.transform
    lon,lat=transform(src.crs,'EPSG:4326',[x[0],x[0]+affine.a,x[0]+affine.b],
                      [y[0],y[0]+affine.d,y[0]+affine.e])
    return min(math.hypot(((lon[i]-lon[0]+180)%360-180)*site.east,
                          (lat[i]-lat[0])*site.north) for i in (1,2))


def sample_dem(path, site, spacing, vertical_scale, fill_distance):
    try:
        import numpy as np
        import rasterio
        from rasterio.enums import Resampling
        from rasterio.warp import reproject
    except ImportError as exc:
        raise ValueError('--dem needs rasterio in this Python environment (python -m pip install rasterio).') from exc
    with rasterio.open(path) as src:
        if not src.crs:
            raise ValueError('DEM has no horizontal CRS. Identify and assign the surveyed CRS before ingestion.')
        target = spacing if spacing else max(.1, pixel_metres(src,site))
        # Cap the starter mesh. Preserve the full input for tiled close-up refinements.
        n = min(513, max(3, 2*math.ceil(site.radius/target)+1))
        step = 2*site.radius/(n-1)
        dst = np.full((n,n),np.nan,dtype='float32')
        tx = scene_grid(site,site.radius+step/2,step)
        reproject(rasterio.band(src,1),dst,src_transform=src.transform,src_crs=src.crs,src_nodata=src.nodata,
                  dst_transform=tx,dst_crs='EPSG:4326',dst_nodata=np.nan,resampling=Resampling.bilinear)
        missing = int((~np.isfinite(dst)).sum())
        if missing and fill_distance > 0 and missing < dst.size:
            from rasterio.fill import fillnodata
            mask = np.isfinite(dst).astype('uint8')
            dst = fillnodata(dst,mask=mask,max_search_distance=fill_distance/step,smoothing_iterations=0)
        if not np.isfinite(dst).all():
            raise ValueError('DEM has gaps in the requested area. Mosaic neighboring tiles, reduce the radius, or use another surveyed source.')
        dst = (dst.astype('float64')*src.scales[0] + src.offsets[0])*vertical_scale
        if not np.isfinite(dst).all() or not math.isfinite(vertical_scale) or vertical_scale<=0:
            raise ValueError('Use a finite positive source vertical-unit to metres factor.')
        base = float(dst[n//2,n//2]); vals=np.round(dst-base,2)
        return {'size':n,'values':vals.ravel().tolist(),'datumOffsetM':round(base,3),'mode':'survey DEM',
                'sourceCRS':str(src.crs),'sourcePixelSize':list(src.res),'sourceHorizontalUnit':src.crs.units_factor[0],
                'interpolatedSamples':missing,'maxFillDistanceM':fill_distance,'elevationUnitToM':vertical_scale,'sceneSpacingM':round(step,4)}
