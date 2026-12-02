import * as T from '../vendor/three.module.min.js';
import {GLTFLoader} from '../vendor/GLTFLoader.js';
import {crouchDrop} from './motion.js';
import {makeBike} from './bicycle.js';

export function loadTraveler() {
  return new GLTFLoader().loadAsync(new URL('../assets/avatar/traveler.glb',import.meta.url).href);
}

function groundShadow(scene) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d');
  const gradient=ctx.createRadialGradient(48,48,4,48,48,47);
  gradient.addColorStop(0,'rgba(32,25,19,.62)');
  gradient.addColorStop(.47,'rgba(32,25,19,.42)');
  gradient.addColorStop(1,'rgba(32,25,19,0)');
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,96,96);
  const material=new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  const mesh=new T.Mesh(new T.PlaneGeometry(.82,.63),material);
  mesh.rotation.x=-Math.PI/2;
  mesh.visible=false;
  scene.add(mesh);
  return mesh;
}

// Place a shoe on a stair tread or its pedal without stretching the leg bones.
function fitLeg(model, side, rider) {
  const bones = ["Thigh","Calf","Foot"].map(part=>model.getObjectByName(`Rig${side}${part}`));
  const [hip,knee,ankle] = bones;
  const toe=model.getObjectByName(`Rig${side}Toe0`);
  const restToe=toe.quaternion.clone();
  const restFoot=rider.getWorldQuaternion(new T.Quaternion()).invert().multiply(ankle.getWorldQuaternion(new T.Quaternion()));
  const sole=rider.worldToLocal(toe.getWorldPosition(new T.Vector3()));
  sole.y=0; // Both shipped shoe meshes rest on the rig's y=0 plane.
  const ankleOffset=rider.worldToLocal(ankle.getWorldPosition(new T.Vector3())).sub(sole);
  const h = new T.Vector3(), k = new T.Vector3(), a = new T.Vector3();
  const target = new T.Vector3(), axis = new T.Vector3(), bend = new T.Vector3();
  const oldDirection = new T.Vector3(), newDirection = new T.Vector3();
  const rotation = new T.Quaternion(), parentRotation = new T.Quaternion(), inverseParent = new T.Quaternion(), footRotation = new T.Quaternion();
  bones.push(toe);
  const original = bones.map(()=>new T.Quaternion());
  let applied = false;
  function aim(bone, from, to) {
    rotation.setFromUnitVectors(from.normalize(),to.normalize());
    bone.parent.getWorldQuaternion(parentRotation);
    rotation.premultiply(inverseParent.copy(parentRotation).invert()).multiply(parentRotation);
    bone.quaternion.premultiply(rotation);
    bone.updateWorldMatrix(false,true);
  }
  function solve(pedal, crouched = false) {
    bones.forEach((b,i)=>original[i].copy(b.quaternion));
    applied = true;
    hip.getWorldPosition(h); knee.getWorldPosition(k);
    const thigh = h.distanceTo(k), shin = k.distanceTo(a);
    axis.subVectors(target,h);
    const reach = T.MathUtils.clamp(axis.length(),Math.abs(thigh-shin)+.001,thigh+shin-.001);
    axis.normalize();
    if(pedal || crouched) bend.set(side==="L"?-.05:.05,0,-1).applyQuaternion(rider.getWorldQuaternion(rotation));
    else bend.subVectors(k,h);
    bend.addScaledVector(axis,-bend.dot(axis));
    if (bend.lengthSq() < .00001) bend.set(0,0,1).applyQuaternion(model.getWorldQuaternion(rotation));
    bend.normalize();
    const along = (thigh*thigh-shin*shin+reach*reach)/(2*reach);
    const height = Math.sqrt(Math.max(0,thigh*thigh-along*along));
    newDirection.copy(axis).multiplyScalar(along).addScaledVector(bend,height);
    aim(hip,oldDirection.subVectors(k,h),newDirection);
    knee.getWorldPosition(k); ankle.getWorldPosition(a);
    aim(knee,oldDirection.subVectors(a,k),newDirection.subVectors(target,k));
    knee.getWorldQuaternion(parentRotation);
    ankle.quaternion.copy(parentRotation.invert()).multiply(footRotation);
    if(pedal)toe.quaternion.copy(restToe);
  }
  return {
    restore() {
      if (applied) bones.forEach((b,i)=>b.quaternion.copy(original[i]));
      applied = false;
    },
    place(floor, rootY, hipOffset) {
      ankle.getWorldPosition(a);
      target.copy(a).sub(hipOffset);
      const offset = floor ? T.MathUtils.clamp(floor(target.x,target.z) - rootY, -.20, .20) : 0;
      if (!hipOffset.lengthSq() && Math.abs(offset) < .006) return;
      target.y += offset;
      ankle.getWorldQuaternion(footRotation);
      solve(false, hipOffset.y < -.04);
    },
    onPedal(pedal) {
      pedal.localToWorld(target.copy(ankleOffset));
      pedal.getWorldQuaternion(footRotation).multiply(restFoot);
      ankle.getWorldPosition(a);
      solve(true);
    },
  };
}

export function makeAvatar(scene, source, renderer) {
  const root=new T.Group(); scene.add(root); root.rotation.order='YXZ';
  const ride=makeBike(root), shadow=groundShadow(scene);
  const {scene:model,animations}=source;
  const hipOffset=new T.Vector3(), leanAxis=new T.Vector3(), leanRotation=new T.Quaternion();
  const TAU=Math.PI*2;
  let phase=0;
  model.rotation.y=Math.PI; root.add(model); ride.bike.visible=false;
  const aniso=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.castShadow=mesh.receiveShadow=true;
    if(mesh.isSkinnedMesh) mesh.frustumCulled=false;
    for(const tex of [mesh.material.map,mesh.material.normalMap]) if(tex)tex.anisotropy=aniso;
  });
  const legs=["L","R"].map(side=>fitLeg(model,side,root));
  const mixer=new T.AnimationMixer(model);
  const actions=Object.fromEntries(animations.map(clip=>{
    const action=mixer.clipAction(clip);
    action.setEffectiveWeight(clip.name==='Idle'?1:0).play();
    return [clip.name,action];
  }));
  for(const name of ['Takeoff','Jump','Land','Cycle'])actions[name].paused=true;
  actions.Idle.setEffectiveWeight(0);actions.Cycle.setEffectiveWeight(1);mixer.update(0);
  ride.fitBars(model);
  actions.Cycle.setEffectiveWeight(0);actions.Idle.setEffectiveWeight(1);mixer.update(0);
  const nativeSpeed = {};
  for (const label of ["Walk","Run"]) {
    const clip = animations.find(c=>c.name===label);
    const distance = source.parser.json.animations.find(a=>a.name===label).extras.metersPerCycle;
    nativeSpeed[label] = distance/clip.duration;
  }
  // Both thighs attach to RigSpine. Lean the next spine joint so the legs stay independent.
  const spine=model.getObjectByName("RigSpine1");
  const spineBeforeLean=spine.quaternion.clone();
  return {
    root,
    contact(floor,visible,bike){
      shadow.visible=visible;
      if(!visible)return;
      const lift=Math.max(0,root.position.y-floor);
      shadow.position.set(root.position.x,floor+.025,root.position.z);
      shadow.rotation.z=root.rotation.y; shadow.scale.set(1+lift*.4,(bike?1.8:1)+lift*.4,1);
      shadow.material.opacity=.70/(1+2*lift);
    },
    pose(dt,speed,bike,turn=0,jump,floor,crouch=0) {
      const pace=Math.abs(speed);
      const moving=T.MathUtils.smoothstep(pace,.015,.32),running=T.MathUtils.smoothstep(pace,2,3.05)*(1-crouch);
      const pivot = T.MathUtils.smoothstep(Math.abs(turn),.08,.9)*(1-moving);
      const turnName = turn>=0 ? "TurnLeft" : "TurnRight";
      const weights = bike ? {Cycle:1} : {Idle:1-moving-pivot,Walk:moving*(1-running),Run:moving*running,[turnName]:pivot};
      const stage = {load:"Takeoff",air:"Jump",land:"Land"}[jump?.phase];
      if (!bike && stage) {
        const amount = stage==="Land" ? 1-T.MathUtils.smoothstep(jump.progress,.62,1) : 1;
        for (const key of Object.keys(weights)) weights[key] *= 1-amount;
        weights[stage] = amount;
        actions[stage].time=T.MathUtils.clamp(jump.progress,0,.99999);
      }
      for(const [name,action] of Object.entries(actions)) {
        const target=weights[name]||0;
        action.setEffectiveWeight(dt ? T.MathUtils.damp(action.weight,target,stage ? 45 : 22,dt) : target);
      }
      for (const label of ["Walk","Run"]) actions[label].timeScale=speed/nativeSpeed[label];
      for (const label of ["TurnLeft","TurnRight"])
        actions[label].timeScale=Math.abs(turn)*actions[label].getClip().duration/(Math.PI/2);
      // Higher gearing lets the sprint speed increase without spinning the cranks unnaturally fast.
      if(bike)phase=(phase+dt*speed*.22/(1+.04*pace)+1)%1;
      actions.Cycle.time=phase*actions.Cycle.getClip().duration;
      legs.forEach(leg=>leg.restore());
      spine.quaternion.copy(spineBeforeLean);
      mixer.update(dt);
      spineBeforeLean.copy(spine.quaternion);
      // Lower the hips over the heels. Keep each foot on its animated stride while the knees bend.
      model.position.set(0,-crouchDrop*crouch,.085*crouch);
      hipOffset.copy(model.position).applyQuaternion(root.quaternion);
      if(crouch){
        spine.parent.getWorldQuaternion(leanRotation).invert();
        leanAxis.set(-1,0,0).applyQuaternion(root.quaternion).applyQuaternion(leanRotation);
        spine.quaternion.premultiply(leanRotation.setFromAxisAngle(leanAxis,.36*crouch));
      }
      ride.bike.visible=bike;
      if(bike){
        ride.crank.rotation.x=-phase*TAU;
        ride.pedals.forEach((pedal,i)=>{
          const pitch=.085*Math.sin(phase*TAU+i*Math.PI);
          pedal.rotation.x=pitch-ride.crank.rotation.x;
          legs[i].onPedal(pedal);
        });
        for(const wheel of ride.wheels)wheel.rotation.x-=speed*dt/.33;
      }else if ((!jump || jump.grounded) && (floor || crouch))
        legs.forEach(leg=>leg.place(floor,root.position.y,hipOffset));
    },
  };
}
