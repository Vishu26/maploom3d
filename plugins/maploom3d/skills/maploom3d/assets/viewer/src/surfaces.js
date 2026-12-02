import * as T from '../vendor/three.module.min.js';
import {treeShape} from './tree-shape.js';

export async function loadTextures(renderer) {
  const names = ['sky','grass-color','grass-normal','path-color','path-normal','road-color','road-normal','slate-color','oak-spray','fir-spray','bark-color','brick-color','brick-normal'];
  const loader = new T.TextureLoader();
  return Object.fromEntries(await Promise.all(names.map(async name => {
    const tex = await loader.loadAsync(new URL(`../assets/materials/${name}.webp`,import.meta.url).href);
    tex.colorSpace = name.endsWith('-normal') ? T.NoColorSpace : T.SRGBColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return [name,tex];
  })));
}

export async function localPaving(world,renderer){
  const p=world.paving;if(!p)return null;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;const c=canvas.getContext('2d');
  c.fillStyle='black';c.fillRect(0,0,1024,1024);const k=512/world.radius;c.setTransform(k,0,0,k,512,512);c.fillStyle='white';
  for(const ring of p.regions){c.beginPath();ring.forEach(([x,z],i)=>i?c.lineTo(x,z):c.moveTo(x,z));c.closePath();c.fill();}
  const mask=new T.CanvasTexture(canvas),loader=new T.TextureLoader();
  const [color,normal]=await Promise.all([p.color,p.normal].map(path=>loader.loadAsync(path)));
  color.colorSpace=T.SRGBColorSpace;
  for(const t of [color,normal]){t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=renderer.capabilities.getMaxAnisotropy();}
  return {mask,color,normal,repeat:p.repeatM,angle:(90-(p.bearing||0))*Math.PI/180};
}

// Land-use masks span the site. The scans tile in local metres, independent of map size.
export function groundMaterial(cover, mask, t, radius, overhead, paving, footprintAO) {
  const mat = new T.MeshStandardMaterial({map:cover, normalMap:t['path-normal'],roughness:.9});
  mat.normalScale.set(.68,.68);
  mat.onBeforeCompile = shader => {
    const uniforms = {landMask:mask, grassColor:t['grass-color'], pathColor:t['path-color'], roadColor:t['road-color'], grassNormal:t['grass-normal'], roadNormal:t['road-normal'], diameter:radius*2};
    for (const [key,value] of Object.entries(uniforms)) shader.uniforms[key] = {value};
    shader.uniforms.footprintAO={value:footprintAO};
    shader.fragmentShader='uniform sampler2D footprintAO;\n'+shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
      reflectedLight.indirectDiffuse*=texture2D(footprintAO,vMapUv).r;`);
    shader.fragmentShader = `uniform sampler2D landMask,grassColor,pathColor,roadColor,grassNormal,roadNormal;\nuniform float diameter;\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      vec3 weights=texture2D(landMask,vMapUv).rgb;
      vec2 groundUV=vMapUv*diameter;
      vec3 localBase=diffuseColor.rgb;
      diffuseColor.rgb = localBase*max(0.0,1.0-dot(weights,vec3(1.0)))
        + weights.r*texture2D(grassColor,groundUV/3.8).rgb
        + weights.g*texture2D(pathColor,groundUV/2.5).rgb
        + weights.b*texture2D(roadColor,groundUV/4.0).rgb;`);
    if(overhead) {
      shader.uniforms.orthoPhoto={value:overhead};
      shader.fragmentShader='uniform sampler2D orthoPhoto;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        vec4 orthoSample=texture2D(orthoPhoto,vMapUv);
        // An aerial pixel covers many ground fragments at walking distance. Retain
        // the scan's fine contrast and use the orthophoto for geographic colour.
        float scanWeight=clamp(dot(weights,vec3(1.)),0.,1.);
        float scanLum=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
        float scanMean=dot(weights,vec3(.21,.32,.12));
        float relief=clamp((scanLum+.035)/(scanMean+.035),.52,1.65);
        float nearDetail=(1.-smoothstep(.035,.24,max(length(dFdx(groundUV)),length(dFdy(groundUV)))))*scanWeight;
        vec3 aerialFinish=orthoSample.rgb*mix(1.,relief,nearDetail*.75);
        diffuseColor.rgb=mix(diffuseColor.rgb,aerialFinish,orthoSample.a*mix(.92,.80,nearDetail));`);
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv ).xyz', `(vec3(.5,.5,1.)*max(0.,1.-dot(weights,vec3(1.))) + weights.r*texture2D(grassNormal,groundUV/3.8).xyz + weights.g*texture2D(normalMap,groundUV/2.5).xyz + weights.b*texture2D(roadNormal,groundUV/4.).xyz)`));
    if(paving){
      for(const [name,value] of Object.entries({paveMask:paving.mask,paveColor:paving.color,paveNormal:paving.normal,paveRepeat:new T.Vector2(...paving.repeat),paveAxis:new T.Vector2(Math.cos(paving.angle),Math.sin(paving.angle))}))shader.uniforms[name]={value};
      shader.fragmentShader='uniform sampler2D paveMask,paveColor,paveNormal;uniform vec2 paveRepeat,paveAxis;\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>',`#include <alphamap_fragment>
        vec2 paveUv=vec2(dot(groundUV,paveAxis),dot(groundUV,vec2(-paveAxis.y,paveAxis.x)))/paveRepeat;
        float pavement=texture2D(paveMask,vMapUv).r;
        vec3 localPavers=texture2D(paveColor,paveUv).rgb;
        diffuseColor.rgb=mix(diffuseColor.rgb,localPavers*(.86+.26*clamp(dot(diffuseColor.rgb,vec3(.3,.5,.2)),0.,1.)),pavement);`);
      shader.fragmentShader=shader.fragmentShader.replace('mapN.xy *= normalScale;',`vec3 pn=texture2D(paveNormal,paveUv).xyz*2.-1.;
        pn.xy=vec2(paveAxis.x*pn.x-paveAxis.y*pn.y,paveAxis.y*pn.x+paveAxis.x*pn.y);
        mapN=mix(mapN,pn,pavement); mapN.xy *= normalScale;`);
    }
  };
  return mat;
}

export function plantTrees(scene, world, t, ground) {
  const trees = world.points.filter(p => p.kind === 'tree');
  const bark = new T.MeshStandardMaterial({map:t['bark-color'],roughness:.96});
  const leaves = [t['oak-spray'],t['fir-spray']].map(map => new T.MeshStandardMaterial({map, color:0xb2c69a,roughness:.94,side:T.DoubleSide,alphaTest:.41}));
    for (let variant = 0; variant < 4; variant++) {
      const group = trees.filter((p,i) => (p.leafType==='needleleaved'?2:0)+i%2 === variant);
      if (!group.length) continue;
      const conifer = variant >= 2, shape = treeShape(conifer?4:0,83+variant*47,1);
      shape.winter.dispose();
      for (const [geo,material] of [[shape.bark,bark],[shape.leaf,leaves[Number(conifer)]]]) {
        const mesh = new T.InstancedMesh(geo,material,group.length), transform = new T.Object3D();
        group.forEach(({at:[x,z],height},i) => {
          const h = height>0 && height<100 ? height : 6.5+(i*17%7);
          transform.scale.setScalar(h); transform.rotation.y=i*2.39996;
          transform.position.set(x,ground(x,z),z); transform.updateMatrix(); mesh.setMatrixAt(i,transform.matrix);
        });
        mesh.castShadow=mesh.receiveShadow=true; scene.add(mesh);
      }
    }
}
