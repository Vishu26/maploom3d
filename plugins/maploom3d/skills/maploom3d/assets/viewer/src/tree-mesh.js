import * as T from "../vendor/three.module.min.js";

export const TAU = Math.PI * 2;
export const v = (x, y, z) => new T.Vector3(x, y, z);

export function meshData() {
  return { points: [], normals: [], uv: [], index: [] };
}
export function vertex(part, p, normal, u, v) {
  const id = part.points.length / 3;
  part.points.push(...p.toArray());
  part.normals.push(...normal.toArray());
  part.uv.push(u, v);
  return id;
}
export function finish(part) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(part.points, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(part.normals, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(part.uv, 2));
  g.setIndex(part.index);
  g.computeBoundingSphere();
  return g;
}
// Joined rings maintain taper through forks and keep longitudinal bark grain continuous.
export function bough(part,centers,radii,sides,flared=false,grain=4.7){
  const first=part.points.length/3;
  let previous=null,along=0;
  for(let i=0;i<centers.length;i++){
    const point=centers[i],axis=centers[Math.min(i+1,centers.length-1)].clone().sub(centers[Math.max(0,i-1)]).normalize();
    const u=previous?previous.clone().addScaledVector(axis,-previous.dot(axis)).normalize()
      :axis.clone().cross(Math.abs(axis.y)>.92?v(1,0,0):v(0,1,0)).normalize();
    const across=axis.clone().cross(u);previous=u;
    if(i)along+=point.distanceTo(centers[i-1]);
    for(let j=0;j<=sides;j++){
      const angle=TAU*j/sides,n=u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(across,Math.sin(angle));
      const foot=flared&&i<2?1+(.50-.37*i)*(.5+.5*Math.cos(angle*3+.6)):1;
      vertex(part,point.clone().addScaledVector(n,radii[i]*foot),n,j/sides*Math.max(.20,radii[0]*TAU*grain),along*grain);
      if(i&&j){const id=first+i*(sides+1)+j,a=id-sides-2;part.index.push(a,a+1,id-1,a+1,id,id-1);}
    }
  }
}
export function limb(part,a,b,radius,tip,sides){bough(part,[a,b],[radius,tip],sides);}
// Curved sprays attach to individual branch tips and keep their world orientation.
export function spray(part, center, yaw, width, height, tilt) {
  const u = v(Math.cos(yaw), 0, Math.sin(yaw)), out = v(-u.z, 0, u.x);
  const first = part.points.length / 3;
  for (const [x, y, bend, tx, ty] of [
    [-0.5, -0.43, 0, 0, 0], [0.5, -0.43, 0, 1, 0], [0.5, 0.57, tilt, 1, 1],
    [-0.5, 0.57, tilt, 0, 1], [0, 0.05, tilt / 2 + width * 0.19, 0.5, 0.5],
  ]) {
    const p = center.clone().addScaledVector(u, x * width).addScaledVector(out, bend);
    p.y += y * height;
    const n = out.clone().addScaledVector(u, x * 0.9);
    n.y = 0.65 + y * 0.5;
    vertex(part, p, n.normalize(), tx, ty);
  }
  for (let j = 0; j < 4; j++) part.index.push(first + j, first + (j + 1) % 4, first + 4);
}

// The photograph is masked around one fork, with its cut stem at bottom center.
// Seat that end on a modeled branch and curve the spray away from the trunk.
export function twigFork(part,base,yaw,span,tilt){
  const height=span*.79,center=base.clone();
  center.y+=.43*height;
  spray(part,center,yaw,span,height,tilt);
}
