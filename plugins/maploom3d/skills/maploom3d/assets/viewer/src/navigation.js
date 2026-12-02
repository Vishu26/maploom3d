import {inside} from './map-mesh.js';
import {clamp} from './geometry.js';

export function routes(world) {
  const r=world.radius, footprint=world.areas.filter(a=>a.kind==='building' || a.kind==='water');
  const landmarks = new Map((world.landmarks || []).flatMap(m=>m.replaces.map(id=>[id,m])));
  const barriers=footprint.map(a=>{
    const x=a.outer.map(p=>p[0]), z=a.outer.map(p=>p[1]);
    return {outer:a.outer, holes:[...a.holes,...(landmarks.get(a.id)?.passages||[])], bounds:[Math.min(...x),Math.min(...z),Math.max(...x),Math.max(...z)]};
  });
  function blocked(x,z) {
    if (Math.max(Math.abs(x),Math.abs(z))>=r-.4) return true;
    return barriers.some(({outer,holes,bounds:[l,t,h,k]})=>x>=l && z>=t && x<=h && z<=k && inside(x,z,outer) && !holes.some(hole=>inside(x,z,hole)));
  }
  const segments=[];
  for(const line of world.lines.filter(l=>['pedestrian','footway','steps','path','cycleway','residential','living_street','service'].includes(l.kind))) {
    for(let i=1;i<line.path.length;i++) segments.push([line.path[i-1],line.path[i]]);
  }
  function arrival(x,z,faceTarget) {
    const candidates=segments.map(([[ax,az],[bx,bz]])=>{
      const dx=bx-ax,dz=bz-az, t=clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1),0,1);
      return [ax+t*dx,az+t*dz,Math.atan2(-dx,-dz)];
    }).sort((a,b)=>Math.hypot(a[0]-x,a[1]-z)-Math.hypot(b[0]-x,b[1]-z));
    function point(p) {
      const [px,pz,yaw]=p;
      return {x:px,z:pz,yaw:faceTarget && Math.hypot(px-x,pz-z)>1?Math.atan2(px-x,pz-z):yaw};
    }
    for(const p of candidates) if(!blocked(p[0],p[1])) return point(p);
    for(let step=0;step<25;step++) for(let i=0;i<24;i++) {
      const d=r*step/24,px=x+d*Math.cos(i*Math.PI/12),pz=z+d*Math.sin(i*Math.PI/12);
      if(!blocked(px,pz)) return point([px,pz,0]);
    }
    return null;
  }
  const places=[{name:world.title,x:0,z:0}], names=new Set([world.title]);
  for(const a of [...(world.landmarks||[]),...world.areas]) {
    if(!a.name || names.has(a.name)) continue;
    const [x,z]=a.at || a.outer.reduce(([x,z],[u,v])=>[x+u/a.outer.length,z+v/a.outer.length],[0,0]);
    if(Math.abs(x)>=r || Math.abs(z)>=r) continue;
    names.add(a.name);places.push({name:a.name,x,z});
  }
  // A review link reproduces the same position and look angle across refinement passes.
  const review=new URLSearchParams(location.search).get('view')?.split(',');
  const validReview=review?.length===4 && review.every(v=>v.trim()!=='' && Number.isFinite(Number(v)));
  const starts=[validReview?review.map(Number):null,world.startView].filter(Boolean);
  return {blocked, places, at(i) {
    const p=places[i];
    if(i===0)for(const [x,z,heading,tilt=0] of starts){
      if(!blocked(x,z))return {x,z,yaw:-heading*Math.PI/180,pitch:clamp(tilt*Math.PI/180,-.95,.95)};
    }
    return arrival(p.x,p.z,i!==0);
  }};
}
