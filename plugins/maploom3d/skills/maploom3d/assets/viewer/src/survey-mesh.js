import * as T from '../vendor/three.module.min.js';

// Project each CityJSON face onto its dominant plane. This preserves both pitched roofs
// and vertical walls with genuine holes, including faces with collinear first vertices.
function triangles(vertices,rings){
  const normal=new T.Vector3();const flat=rings.flat();const ring=rings[0];
  for(let i=0;i<ring.length;i++){
    const [x,y,z]=vertices[ring[i]],[a,b,c]=vertices[ring[(i+1)%ring.length]];
    normal.x+=(y-b)*(z+c);normal.y+=(z-c)*(x+a);normal.z+=(x-a)*(y+b);
  }
  if(normal.lengthSq()<1e-9)return [];
  const ax=Math.abs(normal.x),ay=Math.abs(normal.y),az=Math.abs(normal.z);
  const project=ring=>ring.map(i=>{const [x,y,z]=vertices[i];return ax>=ay&&ax>=az?new T.Vector2(y,z):ay>=az?new T.Vector2(z,x):new T.Vector2(x,y);});
  const tri=T.ShapeUtils.triangulateShape(project(ring),rings.slice(1).map(project));
  const sign=ax>=ay&&ax>=az?normal.x:ay>=az?normal.y:normal.z;
  return tri.flatMap(([a,b,c])=>sign>=0?[flat[a],flat[b],flat[c]]:[flat[c],flat[b],flat[a]]);
}

export async function surveyMeshes(scene,world,renderer,overhead,textures,replaced){
  const parts=world.surveyBuildings||[];if(!parts.length)return;
  const anisotropy=renderer.capabilities.getMaxAnisotropy();
  const maps=await Promise.all((world.facadeAtlases||[]).map(async file=>{
    const map=await new T.TextureLoader().loadAsync(file);map.anisotropy=anisotropy;map.colorSpace=T.SRGBColorSpace;return map;
  }));
  const wallColors=['#dfd5c9','#d9c7b8','#ded1bd','#d2c8be','#d0b7aa'];
  const batches=new Map(),roof=new T.MeshStandardMaterial({map:textures['slate-color'],side:T.DoubleSide,roughness:.88});
  if(overhead)roof.onBeforeCompile=shader=>{
    shader.uniforms.ortho={value:overhead};shader.vertexShader='attribute vec2 planUV;varying vec2 plan;varying float roofUp;\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nplan=planUV;roofUp=abs(normal.y);');
    shader.fragmentShader='uniform sampler2D ortho; varying vec2 plan;varying float roofUp;\n'+shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\nif(all(greaterThanEqual(plan,vec2(0.)))&&all(lessThanEqual(plan,vec2(1.)))){vec4 p=texture2D(ortho,plan);vec3 tint=clamp(p.rgb/max(.06,dot(p.rgb,vec3(.26,.58,.16))),vec3(.55),vec3(1.9));diffuseColor.rgb=mix(diffuseColor.rgb*mix(vec3(1.),tint,p.a*.7),p.rgb,p.a*smoothstep(.68,.94,roofUp));}');
  };
  const earth=new T.MeshStandardMaterial({map:textures['brick-color'],normalMap:textures['brick-normal'],vertexColors:true,roughness:.94,side:T.DoubleSide});
  const photoMaterials=maps.map(map=>{
    const mat=new T.MeshStandardMaterial({map,side:T.DoubleSide,roughness:.88});
    // A missing capture pixel exposes the underlying wall finish, never an opening to the sky.
    mat.onBeforeCompile=s=>{
      s.uniforms.masonry={value:textures['brick-color']};
      s.vertexShader='attribute vec2 metricUV; varying vec2 wallMetres;\n'+s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nwallMetres=metricUV;');
      s.fragmentShader='uniform sampler2D masonry; varying vec2 wallMetres;\n'+s.fragmentShader.replace('#include <map_fragment>',
        'vec4 capture=texture2D(map,vMapUv); diffuseColor.rgb=mix(texture2D(masonry,wallMetres/2.).rgb,capture.rgb,capture.a);');
    };return mat;
  });
  function emit(material,position,uv,plan,color){
    if(!batches.has(material))batches.set(material,{p:[],uv:[],plan:[],col:[]});
    const a=batches.get(material);a.p.push(...position);a.uv.push(...uv);if(plan)a.plan.push(...plan);if(color)a.col.push(color.r,color.g,color.b);
  }
  for(const b of parts){
    if(b.replaces.some(id=>replaced.has(id)))continue;
    const hash=Array.from(b.id).reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,0),color=new T.Color(wallColors[hash%wallColors.length]);
    for(const side of ['w','r'])b[side].forEach((rings,index)=>{
      const tex=side==='w'?b.wallPhotos?.[index]:null;
      const pts=rings[0].map(i=>b.v[i]),a=pts[0],far=pts.reduce((winner,q)=>Math.hypot(q[0]-a[0],q[2]-a[2])>Math.hypot(winner[0]-a[0],winner[2]-a[2])?q:winner,a);
      const length=Math.hypot(far[0]-a[0],far[2]-a[2])||1,dx=(far[0]-a[0])/length,dz=(far[2]-a[2])/length;
      for(const idx of triangles(b.v,rings)){
        const point=b.v[idx],[x,y,z]=point;
        if(tex){const [id,ox,oz,dx,dz,bottom,width,height,u,v,du,dv]=tex;
          const along=(x-ox)*dx+(z-oz)*dz;
          emit(photoMaterials[id],point,[u+du*along/width,v+dv*(y-bottom)/height],[along,y]);}
        else if(side==='r')emit(roof,point,[x/3,z/3],[.5+x/(2*world.radius),.5-z/(2*world.radius)]);
        else emit(earth,point,[(x*dx+z*dz)/2,y/2],null,color);
      }
    });
  }
  for(const [material,b] of batches){
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(b.p,3));geo.setAttribute('uv',new T.Float32BufferAttribute(b.uv,2));
    if(b.plan.length)geo.setAttribute(material===roof?'planUV':'metricUV',new T.Float32BufferAttribute(b.plan,2));if(b.col.length)geo.setAttribute('color',new T.Float32BufferAttribute(b.col,3));
    geo.computeVertexNormals();const mesh=new T.Mesh(geo,material);mesh.castShadow=mesh.receiveShadow=true;scene.add(mesh);
  }
}
