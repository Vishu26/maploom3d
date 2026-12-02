import {Ambience} from './sound.js';
const $ = id => document.getElementById(id);
function element(tag, text, className) {
  const e=document.createElement(tag); if(text!==undefined)e.textContent=text; if(className)e.className=className; return e;
}
function link(label, url) {const a=element('a',label);a.href=url;return a;}

// Keep a single north-up cartographic layer for the title selector, map and HUD.
function cartography(world, base) {
  const atlas=document.createElement('canvas'); atlas.width=atlas.height=1024;
  const ctx=atlas.getContext('2d');ctx.drawImage(base,0,0,1024,1024);
  const r=world.radius; ctx.setTransform(512/r,0,0,512/r,512,512);
  ctx.fillStyle='#b7b2a6';ctx.strokeStyle='#8d8c7f';ctx.lineWidth=r/800;
  for(const a of world.areas.filter(a=>a.kind==='building')) {
    ctx.beginPath();for(const ring of [a.outer,...a.holes]) {ring.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));ctx.closePath();}
    ctx.fill('evenodd');ctx.stroke();
  }
  return atlas;
}

export function interfaceFor(world, sources, routes, base, game) {
  const modal=$('modal'), content=$('dialog-content'), mini=$('mini-chart').getContext('2d');
  const atlas=cartography(world,base), r=world.radius, audio=new Ambience();
  let selected=0,kind='',playing=false;
  document.title=world.title+' Simulator';
  for(const id of ['place-title','clock-place']) $(id).textContent=world.title;
  document.querySelector('.small-label').textContent=world.title;
  if(world.titlePhoto) {$('still').src=world.titlePhoto;$('still').alt=world.title;$('still').hidden=false;}
  const choose=i=>{
    selected=(i+routes.places.length)%routes.places.length;
    const place=routes.places[selected]; $('pick-place').textContent=$('current-place').textContent=place.name;
    const pos=routes.at(selected); $('play').disabled=!pos;
    if(pos) game.arrive(pos); return pos;
  };
  const menu=active=>{
    playing=active;game.play(active);
    document.body.classList.toggle('playing',active);$('title-screen').hidden=$('home-foot').hidden=active;$('hud').hidden=!active;
    if(world.titlePhoto) $('still').hidden=active;
    if(active)$('viewport').focus();
  };
  $('play').onclick=()=>menu(true); $('exit').onclick=()=>menu(false);
  $('prev-place').onclick=()=>choose(selected-1);$('next-place').onclick=()=>choose(selected+1);
  $('pace').onclick=()=>{$('pace').firstElementChild.textContent=game.bike()?'Bike':'Walk';};
  $('perspective').onclick=()=>{const third=game.perspective();$('perspective').firstElementChild.textContent=third?'Third person':'First person';document.body.classList.toggle('first-person',!third);};
  $('jump').onclick=()=>game.jump();
  $('sound').onclick=async()=>{try{const on=await audio.toggle();$('sound').firstElementChild.textContent=on?'Sound on':'Sound off';$('sound').setAttribute('aria-pressed',String(on));}catch(e){$('load-status').textContent=e.message;}};
  const close=()=>modal.close();$('close-modal').onclick=close;
  modal.onclose=()=>{kind='';game.pause(false);if(playing)$('viewport').focus();};
  function mapMenu(){
    const layout=element('div',undefined,'map-layout'),frame=element('div',undefined,'map-frame'),chart=document.createElement('canvas');
    chart.width=chart.height=800;chart.setAttribute('aria-label','North-up location map');frame.append(chart);
    const dir=element('div',undefined,'map-directory'),label=element('label','Find a place'),search=document.createElement('input'),list=document.createElement('select');
    label.htmlFor=search.id='map-search';search.type='search';search.placeholder='Search locations';list.size=6;list.setAttribute('aria-label','Locations');
    const go=element('button',playing?'Go here':'Start here','map-submit');let choice=selected;
    const display=()=>{
      const c=chart.getContext('2d');c.drawImage(atlas,0,0,800,800);
      const dot=(x,z,size,color)=>{c.beginPath();c.arc(400+x*400/r,400+z*400/r,size,0,2*Math.PI);c.fillStyle=color;c.fill();c.strokeStyle='white';c.lineWidth=2;c.stroke();};
      if(choice>=0){const p=routes.places[choice];dot(p.x,p.z,8,'#9f573e');}
      const p=game.position();if(playing)dot(p.x,p.z,6,'#345d46');
      go.disabled=choice<0 || !routes.at(choice);
    };
    function filter(){
      list.replaceChildren();const q=search.value.toLocaleLowerCase();
      routes.places.forEach((p,i)=>{if(p.name.toLocaleLowerCase().includes(q))list.add(new Option(p.name,String(i)));});
      if(!Array.from(list.options).some(o=>+o.value===choice))choice=list.length ? +list.options[0].value : -1;
      list.value=String(choice);display();
    }
    list.onchange=()=>{choice=+list.value;display();}; search.oninput=filter;
    chart.onclick=e=>{const b=chart.getBoundingClientRect(), x=(2*(e.clientX-b.left)/b.width-1)*r,z=(2*(e.clientY-b.top)/b.height-1)*r;
      choice=routes.places.reduce((best,p,i)=>Math.hypot(p.x-x,p.z-z)<Math.hypot(routes.places[best].x-x,routes.places[best].z-z)?i:best,0);search.value='';filter();};
    go.onclick=()=>{if(choose(choice)){close();menu(true);}};dir.append(label,search,list,go);layout.append(frame,dir);content.append(layout,link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright'));filter();
  }
  function open(which){
    if(modal.open)return;kind=which;game.pause(true);modal.classList.toggle('map-dialog',which==='map');content.replaceChildren();
    $('dialog-title').textContent={map:world.title+' map',controls:'Controls',credits:'Credits'}[kind];
    if(kind==='map')mapMenu();
    if(kind==='controls'){
      const dl=element('dl',undefined,'controls-list');for(const [action,key] of [['Move and turn','WASD / arrows'],['Look around','Drag'],['Run or pedal faster','Shift'],['Jump','Space'],['Crouch / stand','C'],['Walk / bike','B'],['Camera','T'],['Map','M'],['Return to menu','Esc']])dl.append(element('dt',action),element('dd',key));content.append(dl);
    }
    if(kind==='credits'){
      content.append(element('p','Single-player simulator built with Maploom3D and the WashU Simulator presentation.'),link('© OpenStreetMap contributors · ODbL','https://www.openstreetmap.org/copyright'),element('p','Terrain · '+world.terrain.mode));
      const credits=[sources.paving?.credit,sources.cityModel?.credit,...(sources.streetViews?.sources||[]).map(s=>s.credit),sources.overhead?.detail?.credit,sources.overhead?.recent?.credit,sources.titlePhotoCredit,...sources.inputs.map(i=>i.credit),...(sources.landmarks||[]).map(m=>m.credit)];
      for(const text of new Set(credits.filter(Boolean)))content.append(element('p',text));
      content.append(link('Scene sources and build record','./sources.json'),element('br'),link('Models, materials and licenses',new URL('../CREDITS.txt',import.meta.url).href),element('br'),link('Terrain provider credits',new URL('../TERRAIN-CREDITS.txt',import.meta.url).href));
    }
    modal.showModal();
  }
  $('pick-place').onclick=()=>open('map');document.querySelectorAll('[data-dialog]').forEach(b=>b.onclick=()=>open(b.dataset.dialog));
  window.addEventListener('keydown',e=>{
    if(e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input:not([type=radio]),textarea'))return;
    const keys={KeyM:'map',KeyH:'controls',...(!playing?{KeyC:'credits'}:{})};
    if(modal.open){if(keys[e.code]===kind){e.preventDefault();close();}return;}
    if(keys[e.code]){e.preventDefault();open(keys[e.code]);return;}
    if(!playing && e.code==='KeyS')$('sound').click();
    if(playing && e.code==='Escape')menu(false);
    if(playing && e.code==='KeyB')$('pace').click();
    if(playing && e.code==='KeyT')$('perspective').click();
  });
  const picked=choose(0);$('load-feedback').removeAttribute('data-loading');$('load-status').textContent=picked?'':'No open ground at this start. Choose another location.';
  return {
    updateMap(x,z,yaw){
      const size=280, scale=1024/(2*r), span=Math.min(150,2*r)*scale;
      mini.fillStyle='#cbd0b9';mini.fillRect(0,0,size,size);
      mini.drawImage(atlas,512+x*scale-span/2,512+z*scale-span/2,span,span,0,0,size,size);
      $('mini-player').style.transform=`rotate(${-yaw}rad)`;
    },
    conditions(date,solar,report){
      $('campus-time').textContent=new Intl.DateTimeFormat(undefined,{timeZone:world.timeZone||'UTC',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(date);
      $('campus-weather').textContent=report.description||'';audio.mix(report.mode,solar.altitude);
    }
  };
}
