import {clamp, smooth} from './geometry.js';

// Distances are kilometres. The columns store optical path lengths through air
// molecules and low-altitude aerosol, before their wavelength-dependent extinction.
const earth = 6360, top = earth + 80, airRows = 48, airColumns = 96;
const rayleigh = [.0058, .0135, .0331];
const horizon = r => -Math.sqrt(Math.max(0, 1 - (earth/r)**2));
const pathToSpace = (r, mu) => Math.sqrt((r*mu)**2 + (top-r)*(top+r)) - r*mu;
let columns;

function opticalColumns() {
  const data = new Float32Array(airRows*airColumns*2);
  for (let y=0; y<airRows; y++) {
    const r=earth+80*(y/(airRows-1))**2, limit=horizon(r);
    for (let x=0; x<airColumns; x++) {
      const mu=limit+(1-limit)*(x/(airColumns-1))**2;
      const length=pathToSpace(r,mu), k=2*(y*airColumns+x);
      let start=0;
      for (let i=1; i<=32; i++) {
        const end=length*(i/32)**1.5, mid=(start+end)/2;
        const h=Math.sqrt(r*r+mid*(mid+2*r*mu))-earth;
        data[k]+=Math.exp(-h/8)*(end-start);
        data[k+1]+=Math.exp(-h/1.2)*(end-start);
        start=end;
      }
    }
  }
  return data;
}

function sunPath(r, mu, out) {
  const limit=horizon(r);
  if (mu<limit) return false; // The earth is between this sample and the sun.
  const x=Math.sqrt(clamp((mu-limit)/(1-limit),0,1))*(airColumns-1);
  const y=Math.sqrt(clamp((r-earth)/80,0,1))*(airRows-1);
  const ix=Math.min(airColumns-2,Math.floor(x)), iy=Math.min(airRows-2,Math.floor(y));
  const fx=x-ix, fy=y-iy, k=(iy*airColumns+ix)*2, stride=2*airColumns;
  for (let c=0; c<2; c++) {
    const a=k+c, b=a+stride;
    out[c]=(1-fy)*(columns[a]*(1-fx)+columns[a+2]*fx)+fy*(columns[b]*(1-fx)+columns[b+2]*fx);
  }
  return true;
}

export const skyWidth=64, skyHeight=36;
const siteRadius=earth+.16;
const nightZenith=[.018,.024,.041], nightHorizon=[.058,.061,.079];
const multipleScatter=[.52,.86,1.47], twilightScatter=[.075,.110,.213];
const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2];

export function daylight(solar, report) {
  columns ??= opticalColumns();
  const up=clamp(solar.direction[1],-1,1), horizontal=Math.sqrt(1-up*up);
  const altitude=solar.altitude;
  const visibility=clamp(report?.visibility??({fog:280,rain:1800,snow:700}[report?.mode]??16000),50,100000);
  const mist=report?.mode==='fog' ? 1-smooth(150,2200,visibility) : 0;
  const cloud=Math.max(clamp(report?.cloud??.13,0,1),.94*mist);
  const aerosol=.011+.020*(1-smooth(2000,16000,visibility));
  const path=[0,0], direct=[0,0,0];
  const beam=(1-smooth(.27,1,cloud))*(1-.27*cloud);
  if (sunPath(siteRadius,up,path)) {
    for (let c=0; c<3; c++)
      direct[c]=4.35*beam*smooth(-.5,.8,altitude)*Math.exp(-rayleigh[c]*path[0]-aerosol*path[1]);
  }
  const data=new Float32Array(skyWidth*skyHeight*3);
  const day=smooth(-9,7,altitude), night=1-smooth(-10,-2,altitude);
  const twilight=smooth(-11,1,altitude)*(1-smooth(4,25,altitude));
  const horizonColor=[0,0,0], diffuse=[0,0,0];
  let weightSum=0;
  // The clear-sky table is symmetric about the solar meridian. Squaring the
  // elevation coordinate resolves the long optical paths near the horizon.
  for (let y=0; y<skyHeight; y++) {
    const mu=(y/(skyHeight-1))**2, flat=Math.sqrt(1-mu*mu);
    const length=pathToSpace(siteRadius,mu), row=[];
    let start=0, air=0, haze=0;
    for (let i=1; i<=20; i++) {
      const end=length*(i/20)**1.6, ds=end-start, t=(end+start)/2;
      const r=Math.sqrt(siteRadius**2+t*(t+2*siteRadius*mu)), h=r-earth;
      const dr=ds*Math.exp(-h/8), dm=ds*Math.exp(-h/1.2);
      row.push({t,r,dr,dm,air:air+dr/2,haze:haze+dm/2});
      air+=dr; haze+=dm; start=end;
    }
    for (let x=0; x<skyWidth; x++) {
      const cosAngle=up*mu+horizontal*flat*Math.cos(Math.PI*x/(skyWidth-1));
      const phaseR=3/(16*Math.PI)*(1+cosAngle*cosAngle), g=.72;
      const phaseM=(1-g*g)/(4*Math.PI*(1+g*g-2*g*cosAngle)**1.5);
      const k=3*(y*skyWidth+x);
      for (const s of row) {
        if (!sunPath(s.r,(siteRadius*up+s.t*cosAngle)/s.r,path)) continue;
        for (let c=0; c<3; c++) {
          const trans=Math.exp(-rayleigh[c]*(s.air+path[0])-aerosol*(s.haze+path[1]));
          data[k+c]+=10.2*trans*(s.dr*rayleigh[c]*phaseR+s.dm*aerosol*.89*phaseM);
        }
      }
      const groundGlow=(1-mu)**3, weight=mu*Math.sqrt(mu);
      for (let c=0; c<3; c++) {
        // Broad multiple-scattered daylight and urban skyglow survive even
        // in directions with little or no direct single-scattered sunlight.
        const broad=day*(.055+.051*up)*(1+.28*groundGlow)*multipleScatter[c]
          +twilight*twilightScatter[c]*(.70+.30*mu);
        data[k+c]+=broad+night*(nightZenith[c]+(nightHorizon[c]-nightZenith[c])*groundGlow);
        if (y===0) horizonColor[c]+=data[k+c]/skyWidth;
        diffuse[c]+=weight*data[k+c];
      }
      weightSum+=weight;
    }
  }
  // A CIE overcast vault brightens toward the zenith. Cloud undersides pick
  // up some of the sunset color, and at night reflect light from the city.
  const cloudLevel=.022+1.26*smooth(-8,10,altitude)*(.38+.62*Math.sqrt(Math.max(0,up)));
  const dusk=smooth(-8,1,altitude)*(1-smooth(1,16,altitude));
  const cloudColor=[cloudLevel*(1+.54*dusk),cloudLevel,cloudLevel*(1.06-.29*dusk)+.011*night];
  const cover=smooth(.10,.98,cloud);
  const ground=diffuse.map((sum,c)=>{
    const sky=sum/weightSum*(1-cover)+cloudColor[c]*.78*cover;
    const terrain=report?.mode==='snow'?[.64,.67,.69]:[.20,.177,.125];
    return terrain[c]*(sky+direct[c]*Math.max(0,up)/Math.PI);
  });
  const fogColor=horizonColor.map((v,c)=>v*(1-cover)+cloudColor[c]*.40*cover);
  return {data,direct,ground,cloudColor,fogColor,cloud,visibility,
    // The atlas stores local buildings photographed in daytime. Relight only
    // their contribution; unobstructed sky is replaced by the current sky.
    reflectedLight:clamp(luma(ground)/.156,.012,1.55)};
}
