import * as T from '../vendor/three.module.min.js';
const TAU=Math.PI*2;
const frontAxle=-.55, rearAxle=.51;
const finish=(color,extra={})=>new T.MeshStandardMaterial({color,roughness:.88,...extra});
function joint(parent,x=0,y=0,z=0){const o=new T.Group();o.position.set(x,y,z);parent.add(o);return o;}
function solid(parent,g,m,x=0,y=0,z=0){const a=new T.Mesh(g,m);a.position.set(x,y,z);a.receiveShadow=true;parent.add(a);return a;}
function oval(p,m,x,y,z,rx,ry,rz){const o=solid(p,new T.SphereGeometry(1,18,12),m,x,y,z);o.scale.set(rx,ry,rz);return o;}
function tube(p,m,points,r){const pts=points.map(a=>new T.Vector3(...a));return solid(p,new T.TubeGeometry(new T.CatmullRomCurve3(pts),Math.max(4,3*pts.length),r,6,false),m);}
export function makeBike(root){
  const paint=finish(0x97463a,{metalness:.45,roughness:.36});
  const bike=joint(root),wheels=[],rubber=finish(0x292c2b),alloy=finish(0xbcbfba,{metalness:.64,roughness:.34});
  for(const z of [frontAxle,rearAxle]){const wheel=joint(bike,0,.335,z);wheels.push(wheel);
    wheel.name=z===frontAxle?"Front wheel":"Rear wheel";
    for(const [r,t,mat] of [[.312,.022,rubber],[.284,.011,alloy]])solid(wheel,new T.TorusGeometry(r,t,7,42),mat).rotation.y=Math.PI/2;
    const pos=[];for(let i=0;i<18;i++){const a=i*TAU/18;pos.push((i%2?1:-1)*.026,0,0,0,Math.sin(a)*.28,Math.cos(a)*.28);}
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));wheel.add(new T.LineSegments(g,new T.LineBasicMaterial({color:0x797c78})));}
  const downtube=[0,.345,.10],seat=[0,.81,.20],head=[0,.78,-.37];
  for(const points of [[downtube,seat],[head,downtube],[seat,head]])tube(bike,paint,points,.019);
  for(const side of [-1,1]){
    const rear=[side*.061,.335,.51];
    tube(bike,paint,[seat,rear],.012);tube(bike,paint,[downtube,rear],.013);
    tube(bike,paint,[head,[side*.059,.65,-.42],[side*.057,.335,-.55]],.014);
  }
  oval(bike,rubber,0,.835,.16,.093,.031,.14);const crank=joint(bike,0,.345,.1),pedals=[];
  for(const [parent,x,y,z,r] of [[crank,.071,0,0,.082],[bike,.071,.335,.51,.042]]){
    solid(parent,new T.TorusGeometry(r,.006,6,36),alloy,x,y,z).rotation.y=Math.PI/2;
    for(let i=0;i<5;i++){
      const a=i*TAU/5;
      tube(parent,alloy,[[x,y,z],[x,y+r*Math.cos(a),z+r*Math.sin(a)]],.006);
    }
  }
  for(const sign of [-1,1])tube(bike,rubber,[[.071,.345+sign*.082,.10],[.071,.335+sign*.042,.51]],.005);
  for(const side of [-1,1]){
    tube(crank,alloy,[[side*.05,0,0],[side*.095,-side*.149,0]],.013);
    // Each platform turns freely on a spindle at the end of its crank arm.
    const pedal=joint(crank,side*.12,-side*.149,0);
    pedal.name=side<0?"Left pedal":"Right pedal";
    solid(pedal,new T.BoxGeometry(.094,.022,.088),rubber,0,-.011,0);
    pedals.push(pedal);
  }
  function fitBars(model){
    const bars=joint(bike);
    // Fit the stem and grips to this rider's seated reach.
    const palms=["L","R"].map(side=>{
      const at=bone=>bike.worldToLocal(model.getObjectByName(`Rig${side}${bone}`).getWorldPosition(new T.Vector3()));
      const p=at("Hand").lerp(at("Finger2"),.80);p.y-=.023;
      return p;
    });
    const center=palms[0].clone().lerp(palms[1],.5);center.z-=.045;center.x=0;
    tube(bars,alloy,[head,[0,center.y-.06,-.435],center.toArray()],.018);
    for(let i=0;i<2;i++){
      const p=palms[i],dir=i?1:-1;
      tube(bars,alloy,[center.toArray(),[p.x*.56,p.y-.015,p.z-.020],p.toArray()],.012);
      tube(bars,rubber,[[p.x-dir*.059,p.y,p.z-.008],[p.x+dir*.065,p.y,p.z+.008]],.018);
    }
    return bars;
  }
  return {bike,wheels,crank,pedals,fitBars};
}
