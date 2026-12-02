import * as T from './vendor/three.module.min.js';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {makeAvatar,loadTraveler} from './src/avatar.js';
import {approachSpeed,crouchDrop,jumpMotion,standingHeight,travelPace} from './src/motion.js';
import {chaseView} from './src/chase-camera.js';
import {clamp,smooth} from './src/geometry.js';
import {solarPosition} from './src/solar.js';
import {outdoorSky} from './src/sky-light.js';
import {buildings,coverMap,footprintOcclusion,furniture,groundSampler} from './src/map-mesh.js';
import {groundMaterial,localPaving,loadTextures,plantTrees} from './src/surfaces.js';
import {surveyMeshes} from './src/survey-mesh.js';
import {routes} from './src/navigation.js';
import {interfaceFor} from './src/interface.js';

const $=id=>document.getElementById(id);
async function json(url){const res=await fetch(url);if(!res.ok)throw Error(`${url} returned ${res.status}`);return res.json();}

async function run() {
  const viewport=$('viewport');
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
  renderer.toneMapping=T.ACESFilmicToneMapping;viewport.append(renderer.domElement);
  const [world,sources,textures,traveler]=await Promise.all([json('./world.json'),json('./sources.json'),loadTextures(renderer),loadTraveler()]);
  const r=world.radius,ground=groundSampler(world.terrain,r),navigation=routes(world);
  const scene=new T.Scene();scene.fog=new T.Fog(0xaabbcc,45,16000);
  const camera=new T.PerspectiveCamera(69,1,.12,Math.max(1800,4*r));
  const sky=outdoorSky(scene,textures.sky),sun=new T.DirectionalLight();sun.castShadow=true;
  const shadowRange=Math.min(105,Math.max(60,r*.9));
  const shadowPixels=Math.min(renderer.capabilities.maxTextureSize,matchMedia('(pointer:coarse)').matches?2048:4096);
  Object.assign(sun.shadow.camera,{left:-shadowRange,right:shadowRange,top:shadowRange,bottom:-shadowRange,near:.5,far:360});
  sun.shadow.camera.updateProjectionMatrix();sun.shadow.mapSize.set(shadowPixels,shadowPixels);sun.shadow.normalBias=.035;sun.shadow.bias=-.00008;
  scene.add(sun,sun.target);
  const seg=world.terrain.size-1,geo=new T.PlaneGeometry(2*r,2*r,seg,seg);geo.rotateX(-Math.PI/2);
  for(let i=0;i<geo.attributes.position.count;i++)geo.attributes.position.setY(i,world.terrain.values[i]);
  geo.computeVertexNormals();
  const overhead=world.overhead ? await new T.TextureLoader().loadAsync(world.overhead.image) : null;
  if(overhead){overhead.colorSpace=T.SRGBColorSpace;overhead.anisotropy=renderer.capabilities.getMaxAnisotropy();}
  const cover=coverMap(world,renderer), terrain=groundMaterial(cover,coverMap(world,renderer,true),textures,r,world.overhead?.appliedTo==='roofs'?null:overhead,await localPaving(world,renderer),footprintOcclusion(world));
  const land=new T.Mesh(geo,terrain);land.receiveShadow=true;scene.add(land);
  const landmarks=world.landmarks||[],replaced=new Set(landmarks.flatMap(m=>m.replaces));
  buildings(scene,world.areas.filter(a=>a.kind==='building' && !a.surveyed && !replaced.has(a.id)),ground,textures,world.overhead?.appliedTo==='ground'?null:overhead,r);
  await surveyMeshes(scene,world,renderer,world.overhead?.appliedTo==='ground'?null:overhead,textures,replaced);
  furniture(scene,world.points,ground);plantTrees(scene,world,textures,ground);
  const loader=new GLTFLoader();
  await Promise.all(landmarks.map(async m=>{
    const {scene:mesh}=await loader.loadAsync(m.file),[x,z]=m.at;
    mesh.rotation.y=m.yaw*Math.PI/180;mesh.position.set(x,ground(x,z)+m.lift,z);
    mesh.traverse(o=>{
      if(!o.isMesh)return;
      o.castShadow=o.receiveShadow=true;
      for(const material of [].concat(o.material)){
        for(const tex of [material.map,material.normalMap])if(tex)tex.anisotropy=renderer.capabilities.getMaxAnisotropy();
      }
    });scene.add(mesh);
  }));
  const avatar=makeAvatar(scene,traveler,renderer);
  const state={x:0,y:0,z:0}, keys=new Set(), jump=jumpMotion();
  let yaw=0, facing=0,pitch=0,playing=false,paused=false,bike=false,third=true,crouching=false,crouch=0,speed=0,boom=null;
  let stickX=0,stickY=0,stickId=null,drag=null;
  function resetInput(){keys.clear();stickX=stickY=0;stickId=null;drag=null;$('stick').firstElementChild.style.transform='';}
  const game={
    position:()=>state,
    arrive(p){
      state.x=p.x;state.z=p.z;state.y=ground(p.x,p.z);yaw=facing=p.yaw;pitch=p.pitch||0;
      viewport.dataset.view=JSON.stringify([p.x,p.z,-yaw*180/Math.PI,pitch*180/Math.PI]);
      boom=null;speed=0;jump.reset();resetInput();
    },
    play(on){playing=on;resetInput();speed=0;boom=null;},
    pause(on){paused=on;resetInput();speed=0;},
    bike(){bike=!bike;crouching=false;return bike;},perspective(){third=!third;boom=null;return third;},
    jump:()=>{if(playing&&!paused)jump.launch(bike);}
  };
  const ui=interfaceFor(world,sources,navigation,cover.image,game);
  const movement=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight','Space','KeyC']);
  window.addEventListener('keydown',e=>{
    if(!playing||paused||e.altKey||e.ctrlKey||e.metaKey||!movement.has(e.code))return;
    e.preventDefault();keys.add(e.code);if(!e.repeat&&e.code==='Space')game.jump();if(!e.repeat&&e.code==='KeyC'&&!bike)crouching=!crouching;
  });
  window.addEventListener('keyup',e=>keys.delete(e.code));window.addEventListener('blur',resetInput);
  viewport.onpointerdown=e=>{if(!playing||paused)return;drag=e.pointerId;viewport.setPointerCapture(drag);viewport.focus();};
  viewport.onpointermove=e=>{if(drag!==e.pointerId)return;yaw-=e.movementX*.004;pitch=clamp(pitch-e.movementY*.003,-.95,.95);};
  viewport.onlostpointercapture=()=>{drag=null;};
  const stick=$('stick');function steer(e){if(stickId!==e.pointerId)return;const b=stick.getBoundingClientRect(),half=b.width/2;
    stickX=clamp((e.clientX-b.left-half)/half,-1,1);stickY=clamp((b.top+half-e.clientY)/half,-1,1);
    stick.firstElementChild.style.transform=`translate(${stickX*20}px,${-stickY*20}px)`;}
  stick.onpointerdown=e=>{stickId=e.pointerId;stick.setPointerCapture(stickId);steer(e);};stick.onpointermove=steer;
  stick.onlostpointercapture=()=>{stickId=null;stickX=stickY=0;stick.firstElementChild.style.transform='';};
  const requested=Date.parse(new URLSearchParams(location.search).get('time')||world.lightingTime||'');
  let report={mode:'clear',cloud:.13},lastLighting=-Infinity,lastMap=-Infinity,shadowX=Infinity,shadowZ=Infinity;
  function lighting(){
    const date=Number.isFinite(requested)?new Date(requested):new Date(),solar=solarPosition(date,...world.centerLatLon);
    const light=sky.update(solar,report,renderer);sun.color.fromArray(light.direct);sun.intensity=1;sun.castShadow=Math.max(...light.direct)>.015;
    renderer.toneMappingExposure=1.06+smooth(-9,5,solar.altitude)*.01;scene.fog.color.fromArray(light.fogColor);scene.fog.far=light.visibility;
    ui.conditions(date,solar,report);renderer.shadowMap.needsUpdate=true;
  }
  if(world.liveWeather && !Number.isFinite(requested)){
    const [latitude,longitude]=world.centerLatLon;
    const query=new URLSearchParams({latitude,longitude,current:'cloud_cover,weather_code,temperature_2m',timezone:'auto'});
    const refresh=async()=>{try{const data=await json('https://api.open-meteo.com/v1/forecast?'+query);const c=data.current;
      if(!Number.isFinite(c.cloud_cover)||!Number.isFinite(c.weather_code))return;
      const mode=c.weather_code>=71&&c.weather_code<=77?'snow':c.weather_code>=51?'rain':[45,48].includes(c.weather_code)?'fog':'clear';
      report={mode,cloud:c.cloud_cover/100,description:`${c.temperature_2m} °C · ${c.cloud_cover}% cloud`};
      if(!world.timeZone)world.timeZone=data.timezone;lastLighting=-Infinity;
    }catch{ /* Retain the offline sky when the observation service is unavailable. */ }};
    refresh();setInterval(refresh,15*60*1000);
  }
  const environment={walkHeight:ground,blocked:navigation.blocked,overhead:()=>Infinity};
  const has=(...k)=>Number(k.some(code=>keys.has(code)));
  function resize(){
    const width=Math.max(1,viewport.clientWidth),height=Math.max(1,viewport.clientHeight);
    // Preserve high-DPI edges. Bound the drawing buffer on large monitors and phones.
    const pixelBudget=matchMedia('(pointer:coarse)').matches?5_000_000:9_000_000;
    const ratio=Math.min(devicePixelRatio||1,Math.sqrt(pixelBudget/(width*height)),renderer.capabilities.maxTextureSize/Math.max(width,height));
    renderer.setPixelRatio(ratio);renderer.setSize(width,height,false);
    camera.aspect=width/height;camera.updateProjectionMatrix();
  }
  window.addEventListener('resize',resize);resize();let previous=0;
  function frame(time){
    if(document.hidden)return;
    if(!playing && time-previous<1000/24)return;
    const dt=Math.min(.1,Math.max(0,(time-previous)/1000));previous=time;
    if(time-lastLighting>60000){lighting();lastLighting=time;}
    let turn=0;
    if(playing && !paused){
      const forward=clamp(has('KeyW','ArrowUp')-has('KeyS','ArrowDown')+stickY,-1,1);
      turn=clamp(has('KeyA','ArrowLeft')-has('KeyD','ArrowRight')-stickX,-1,1)*(bike?1.42:1.88);yaw+=turn*dt;
      crouch=T.MathUtils.damp(crouch,Number(crouching),9,dt);speed=approachSpeed(speed,forward*travelPace(bike,has('ShiftLeft','ShiftRight'),crouch),dt,bike);
      if(drag===null || Math.abs(speed)>.03 || turn)facing=yaw;
      const dx=-Math.sin(facing)*speed*dt,dz=-Math.cos(facing)*speed*dt;
      if(!navigation.blocked(state.x+dx,state.z))state.x+=dx;
      if(!navigation.blocked(state.x,state.z+dz))state.z+=dz;
      state.y=jump.step(state.y,ground(state.x,state.z),Infinity,dt);
    }
    avatar.root.position.set(state.x,state.y,state.z);avatar.root.rotation.y=facing;
    if(playing && !paused)avatar.pose(dt,speed,bike,turn,jump,ground,crouch);
    if(playing && third){const view=chaseView(state,yaw,pitch,bike,boom,dt,environment,crouch*crouchDrop);boom=view.distance;
      camera.position.set(view.x,view.y,view.z);camera.lookAt(view.aimX,view.aimY,view.aimZ);avatar.root.visible=view.showAvatar;
    } else {camera.position.set(state.x,state.y+standingHeight-crouch*crouchDrop,state.z);camera.rotation.order='YXZ';camera.rotation.set(playing?pitch:0,yaw,0);avatar.root.visible=false;}
    avatar.contact(ground(state.x,state.z),playing && avatar.root.visible,bike);
    if(playing && avatar.root.visible)renderer.shadowMap.needsUpdate=true;
    if(renderer.shadowMap.needsUpdate || Math.hypot(camera.position.x-shadowX,camera.position.z-shadowZ)>6){
      shadowX=camera.position.x;shadowZ=camera.position.z;sun.target.position.copy(camera.position);sun.position.copy(sun.target.position).addScaledVector(sky.sun,140);renderer.shadowMap.needsUpdate=true;
    }
    if(playing && time-lastMap>90){ui.updateMap(state.x,state.z,yaw);lastMap=time;}
    sky.frame(camera.position,time*.001);renderer.render(scene,camera);
  }
  renderer.setAnimationLoop(frame);
}
if(location.protocol!=='file:')run().catch(error=>{console.error(error);$('play').disabled=true;$('load-feedback').removeAttribute('data-loading');$('load-status').textContent='Could not open the scene. '+error.message;});
