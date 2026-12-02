import {seeded} from './geometry.js';
import { TAU, v, meshData, finish, bough, limb, spray, twigFork } from './tree-mesh.js';
export function treeShape(kind, seed, tier) {
  const detailed=tier===2, distant=tier===0;
  const rng = seeded(seed), twigs = seeded(seed + 157), foliage = seeded(seed + 303);
  const bark = meshData(), leaf = meshData(), winter = meshData();
  const isShrub = kind === 2, evergreen = kind === 4, columnar = kind === 5;
  const radius = columnar ? 0.18 : evergreen ? 0.26 : isShrub ? 0.57 : 0.42;
  const stem = isShrub ? 0.06 : evergreen ? 0.10 : columnar ? 0.18 : 0.27;
  const lean = v((rng() - .5) * .07, .91, (rng() - .5) * .07);
  const trunkWidth=isShrub?.014:evergreen?.018:kind===1?.018:.022;
  const bend=v((rng()-.5)*.065,0,(rng()-.5)*.065);
  const trunkAt=height=>lean.clone().multiplyScalar(height/lean.y).addScaledVector(bend,Math.sin(Math.PI*height/lean.y));
  const levels=distant?[-.018,stem,.91]:[-.018,.040,stem,stem+.21,.72,.91];
  const widths=distant?[1.24,.70,.07]:[1.28,.89,.72,.49,.27,.064];
  bough(bark,levels.map(trunkAt),widths.map(n=>n*trunkWidth),distant?4:detailed?9:6,!distant);
  const count = evergreen ? 21 : columnar ? 19 : isShrub ? 12 : 17;
  for (let j = 0; j < count; j++) {
    const fraction = (j + .5) / count, angle = j * 2.4 + rng() * .64;
    const height = stem + fraction * (.9 - stem);
    const spread = radius * (.82 + rng() * .33) * (evergreen
      ? 1.13 - .98 * fraction
      : .32 + .68 * Math.sin(Math.PI * (.18 + fraction * .79)));
    const start=trunkAt(height);
    const off = v(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(spread);
    const end = start.clone().add(off);
    end.y += evergreen ? -.015 : (.19 + rng() * .18) * (1 - fraction * .79);
    const elbow=start.clone().lerp(end,evergreen?.44:.53);
    elbow.y-=evergreen?-.01:.068*(1-fraction);
    elbow.x-=Math.sin(angle)*.027;elbow.z+=Math.cos(angle)*.027;
    if(!distant)bough(bark,[start,elbow,end],[Math.max(.003,.014*(1-fraction)),.0058,.0015],detailed?5:3);
    const width = (columnar ? .18 : evergreen ? .23 : isShrub ? .49 : .34) * (1.14 - fraction * .33);
    const size = width * (.86 + foliage() * .25);
    if(evergreen){
      // Shingled boughs reach from the leader to the tips. Narrow the upper
      // whorls with the trunk so distant crowns keep one continuous silhouette.
      const yaw=angle-Math.PI/2,fan=.10+.59*(1-fraction);
      const middle=start.clone().lerp(end,.64);
      spray(leaf,middle,yaw,fan,fan*.67,-spread*.29);
      if(!distant)spray(leaf,end,yaw+.39,fan*.60,fan*.41,-spread*.19);
      continue;
    }
    if(distant){
      // Sample the same crown and branch endpoints as the close tree. Branches
      // remain three-dimensional against the sky even after the leaves fall.
      if(j%3===0){
        limb(bark,start,end,Math.max(.004,.012*(1-fraction)),.0012,3);
        const yaw=angle-Math.PI/2;
        spray(leaf,end,yaw,size*1.65,size*(columnar?1.8:1.36),size*.32);
        twigFork(winter,end,yaw,size*.92,size*.27);
      }
      continue;
    }
    const branches = detailed ? 4 : 2;
    for (let n = 0; n < branches; n++) {
      const spin = angle + (n % 2 ? 1 : -1) * (.52 + Math.floor(n / 2) * .72);
      const tip = end.clone().addScaledVector(v(Math.cos(spin),.52,Math.sin(spin)), size * (.23 + (n % 2) * .12));
      if (detailed) {
        limb(bark, elbow, tip, .0035, .0009, 3);
        for (const side of [-1,1]) {
          const bud = tip.clone().add(v(Math.cos(spin + side*.86)*.043,.053+twigs()*.043,Math.sin(spin+side*.86)*.043));
          limb(bark,tip,bud,.0013,.00025,3);
        }
      } else limb(bark,end,tip,.0021,.0007,3);
      const yaw = spin - Math.PI / 2;
      const tall = size * (evergreen ? .74 : columnar ? 1.34 : 1.0);
      spray(leaf,tip,yaw,size * (detailed ? 1 : 1.23),tall,size * (evergreen ? -.42 : .26));
      if(!detailed || n<3)
        twigFork(winter,tip,yaw+.24*Math.sin(j+n),size*(detailed?.48:.66),size*(.16+.05*(n%2)));
    }
  }
  return { bark: finish(bark), leaf: finish(leaf), winter: finish(winter) };
}
