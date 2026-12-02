import * as T from '../vendor/three.module.min.js';


const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function inside(x, z, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit;
  }
  return hit;
}

export function groundSampler(terrain, radius) {
  const count = terrain.size, last = count - 1;
  return (x, z) => {
    const u = clamp((x/radius + 1)*last/2, 0, last), v = clamp((z/radius + 1)*last/2, 0, last);
    const col = Math.min(Math.floor(u),last-1), row = Math.min(Math.floor(v),last-1);
    const a = u-col, b = v-row, index = row*count+col, h = terrain.values;
    // Match PlaneGeometry's triangle diagonal so the eye follows the rendered surface exactly.
    if (a+b <= 1) return h[index]*(1-a-b) + h[index+1]*a + h[index+count]*b;
    return h[index+count+1]*(a+b-1) + h[index+count]*(1-a) + h[index+1]*(1-b);
  };
}

export function coverMap(world, renderer, mask = false) {
  const r = world.radius, canvas = document.createElement('canvas');
  const size = Math.min(renderer.capabilities.maxTextureSize, r > 550 ? 4096 : 2048);
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  c.fillStyle = mask ? '#000000' : '#c1c3ab'; c.fillRect(0,0,size,size);
  c.setTransform(size/(2*r),0,0,size/(2*r),size/2,size/2);
  const shades = mask ? {green:'#ff0000', paved:'#00ff00', water:'#000000'} : {green:'#86956c',paved:'#c3bcb0',water:'#749697'};
  function trace(path, close) {
    path.forEach(([x,z],i) => i ? c.lineTo(x,z) : c.moveTo(x,z));
    if (close) c.closePath();
  }
  for (const type of ['green','water','paved']) {
    c.fillStyle = shades[type];
    for (const a of world.areas.filter(area => area.kind === type)) {
      c.beginPath(); trace(a.outer,true); a.holes.forEach(h => trace(h,true)); c.fill('evenodd');
    }
  }
  c.lineJoin = c.lineCap = 'round';
  for (const road of world.lines) {
    const path = ['path','steps','footway','pedestrian','cycleway'].includes(road.kind);
    c.strokeStyle = road.kind === 'waterway' ? shades.water : path ? (mask ? '#00ff00' : '#cbc8b9') : (mask ? '#0000ff' : '#888781');
    c.lineWidth = road.width; c.beginPath(); trace(road.path,false); c.stroke();
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = mask ? T.NoColorSpace : T.SRGBColorSpace; tex.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return tex;
}

// Approximate the loss of diffuse skylight where the ground meets a wall.
// Use a smooth world-space field so the contact stays attached as the player moves.
export function footprintOcclusion(world) {
  const canvas=document.createElement('canvas');
  const size=Math.min(2048,Math.max(256,2**Math.ceil(Math.log2(world.radius*4))));
  canvas.width=canvas.height=size;
  const c=canvas.getContext('2d'),pixelsPerMetre=size/(2*world.radius);
  c.fillStyle='white';c.fillRect(0,0,size,size);
  c.setTransform(pixelsPerMetre,0,0,pixelsPerMetre,size/2,size/2);
  const outlines=new Path2D();
  for(const area of world.areas){
    if(area.kind!=='building')continue;
    for(const ring of [area.outer,...area.holes]){
      ring.forEach(([x,z],i)=>i?outlines.lineTo(x,z):outlines.moveTo(x,z));outlines.closePath();
    }
  }
  c.lineJoin='round';c.lineCap='round';
  for(let n=12;n>=1;n--){
    const t=n/12,level=Math.round(255*(1-.48*(1-t)**2));
    c.strokeStyle=`rgb(${level},${level},${level})`;c.lineWidth=.22+5*t;c.stroke(outlines);
  }
  return new T.CanvasTexture(canvas);
}

export function buildings(scene, areas, ground, textures, overhead, radius) {
  // Batch the walls and roofs by material so dense city blocks only need two draw calls.
  const walls = [], wallUV = [], colors = [], roofs = [], roofUV = [], planUV = [];
  const palette = ['#a7846e','#b09b84','#b3a28e','#a39383','#ab7f69'];
  for (const b of areas) {
    const rings = [b.outer,...b.holes];
    const base = Math.max(...b.outer.map(([x,z]) => ground(x,z)));
    const top = base + b.height;
    const color = new T.Color(palette[Number(b.id.split('/')[1]) % palette.length] || palette[0]);
    for (const ring of rings) {
      ring.forEach(([x,z],i) => {
        const [ex,ez] = ring[(i+1)%ring.length];
        const y = Math.min(ground(x,z),ground(ex,ez),base)-1.5, len = Math.hypot(ex-x,ez-z);
        for (const [px,py,pz,s] of [[x,y,z,0],[ex,y,ez,len],[ex,top,ez,len],[x,y,z,0],[ex,top,ez,len],[x,top,z,0]]) {
          walls.push(px,py,pz); wallUV.push(s/3.3,(py-top)/3.1); colors.push(color.r,color.g,color.b);
        }
      });
    }
    const flat = rings.flat();
    const ring2 = ring => ring.map(([x,z]) => new T.Vector2(x,z));
    for (const tri of T.ShapeUtils.triangulateShape(ring2(b.outer),b.holes.map(ring2))) {
      for (const idx of tri.reverse()) {
        const [x,z]=flat[idx]; roofs.push(x,top,z); roofUV.push(x/3,z/3); planUV.push(.5+x/(2*radius),.5-z/(2*radius));
      }
    }
  }
  function batch(pos,mat,wall) {
    if (!pos.length) return;
    const g = new T.BufferGeometry(); g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    if (wall) {
      g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(wallUV,2));
    }
    if (!wall) {g.setAttribute('uv',new T.Float32BufferAttribute(roofUV,2));g.setAttribute('planUV',new T.Float32BufferAttribute(planUV,2));}
    g.computeVertexNormals(); const mesh = new T.Mesh(g,mat); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
  }
  batch(walls,new T.MeshStandardMaterial({map:textures['brick-color'],normalMap:textures['brick-normal'],vertexColors:true,side:T.DoubleSide,roughness:.92}),true);
  const roof=new T.MeshStandardMaterial({color:'#a8a296',map:textures['slate-color'],side:T.DoubleSide,roughness:.87});
  if(overhead) roof.onBeforeCompile=s=>{
    s.uniforms.orthoPhoto={value:overhead};s.vertexShader='attribute vec2 planUV; varying vec2 roofPlan;\n'+s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\n roofPlan=planUV;');
    s.fragmentShader='uniform sampler2D orthoPhoto; varying vec2 roofPlan;\n'+s.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n if(all(greaterThanEqual(roofPlan,vec2(0.))) && all(lessThanEqual(roofPlan,vec2(1.)))){vec4 photo=texture2D(orthoPhoto,roofPlan);diffuseColor.rgb=mix(diffuseColor.rgb,photo.rgb,photo.a); }');
  };
  batch(roofs,roof,false);
}

export function furniture(scene, points, ground) {
  const parts = [
    ['bench',new T.BoxGeometry(1.65,.29,.08),'#81694f',.74,.22],
    ['bench',new T.BoxGeometry(.085,.42,.54),'#343b37',.22,0,-.58],
    ['bench',new T.BoxGeometry(.085,.42,.54),'#343b37',.22,0,.58],
    ['bench',new T.BoxGeometry(1.65,.10,.52),'#81694f',.46],
    ['lamp',new T.CylinderGeometry(.06,.11,3.4,6),'#4f5454',1.7],
    ['lamp',new T.SphereGeometry(.23,8,6),'#f1e4cf',3.45]
  ];
  const matrix=new T.Matrix4();
  for (const [kind,geometry,color,offset,zOffset=0,xOffset=0] of parts) {
    const matches=points.filter(p=>p.kind===kind);
    if (!matches.length) continue;
    const mesh=new T.InstancedMesh(geometry,new T.MeshStandardMaterial({color}),matches.length);
    matches.forEach(({at:[x,z]},i)=>mesh.setMatrixAt(i,matrix.makeTranslation(x+xOffset,ground(x,z)+offset,z+zOffset)));
    mesh.castShadow=mesh.receiveShadow=true;scene.add(mesh);
  }
}
