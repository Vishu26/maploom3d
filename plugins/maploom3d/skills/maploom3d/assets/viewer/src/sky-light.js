import * as T from '../vendor/three.module.min.js';
import {daylight, skyWidth, skyHeight} from './daylight.js';

// The dome and the environment bake use the same radiance function. The solar
// disc stays out of the environment convolution because a shadowed directional
// light already supplies the direct beam to surfaces.
const skyRadiance=`
  uniform sampler2D skyTable, photo;
  uniform vec3 sun, groundLight, cloudLight;
  uniform float cloud, driftOffset;
  const float pi=3.14159265;
  vec2 panoramaUV(vec3 d){
    return vec2(atan(d.z,d.x)/ (2.*pi)+.5, asin(clamp(d.y,-1.,1.))/pi+.5);
  }
  vec3 radiance(vec3 d){
    float h=clamp(d.y,0.,1.);
    float cosine=dot(d.xz,sun.xz)/max(.000001,length(d.xz)*length(sun.xz));
    vec2 coord=vec2(acos(clamp(cosine,-1.,1.))/pi,sqrt(h));
    vec3 air=texture2D(skyTable,(coord*vec2(${skyWidth-1}.,${skyHeight-1}.)+.5)/vec2(${skyWidth}.,${skyHeight}.)).rgb;
    vec2 uv=panoramaUV(d);
    uv.x+=.61-panoramaUV(sun).x+driftOffset;
    vec3 plate=texture2D(photo,uv).rgb;
    // Extract cloud structure from the photograph without baking its original
    // blue sky, white balance, or solar highlight into another time of day.
    float neutral=plate.r/max(.018,plate.b);
    float thickness=clamp((neutral-.25)/.72,0.,1.)*smoothstep(.045,.24,plate.r);
    float flecks=pow(thickness,mix(4.7,1.05,smoothstep(.03,.74,cloud)))*smoothstep(.018,.34,cloud);
    float deck=smoothstep(.57,.98,cloud);
    float opacity=mix(flecks,1.,deck);
    float relief=sqrt(plate.r);
    vec3 cumulus=cloudLight*(.18+1.5*plate.r)*(.72+.43*max(dot(d,sun),0.));
    vec3 overcast=cloudLight*(.36+.64*h)*(.67+.63*relief);
    vec3 sky=mix(air,mix(cumulus,overcast,deck),opacity);
    return mix(groundLight,sky,smoothstep(-.13,.005,d.y));
  }`;

const domeFragment=skyRadiance+`
  uniform vec3 beamColor;
  uniform float stars;
  varying vec3 direction;
  void main(){
    vec3 d=normalize(direction);
    vec3 light=radiance(d);
    float distanceToSun=length(d-sun);
    float edge=max(.00024,.65*fwidth(distanceToSun));
    light+=beamColor*(1.-smoothstep(.00465-edge,.00465+edge,distanceToSun))*28.;
    vec2 cell=panoramaUV(d)*vec2(2310.,1155.);
    float star=fract(sin(dot(floor(cell),vec2(17.15,85.31)))*3947.53);
    light+=vec3(.145,.158,.175)*stars*step(.9995,star)*(1.-smoothstep(.05,.48,length(fract(cell)-.5)))*smoothstep(.13,.46,d.y);
    gl_FragColor=vec4(light,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function outdoorSky(scene, photo) {
  const pixels=new Uint16Array(skyWidth*skyHeight*4);
  const table=new T.DataTexture(pixels,skyWidth,skyHeight,T.RGBAFormat,T.HalfFloatType);
  table.minFilter=table.magFilter=T.LinearFilter;
  const vector=()=>({value:new T.Vector3()});
  const uniforms={skyTable:{value:table},photo:{value:photo},sun:vector(),
    groundLight:vector(),cloudLight:vector(),beamColor:vector(),
    stars:{value:0},cloud:{value:0},driftOffset:{value:0}};
  const dome=new T.Mesh(new T.SphereGeometry(1200,32,18),new T.ShaderMaterial({
    uniforms,side:T.BackSide,depthWrite:false,fog:false,
    vertexShader:`varying vec3 direction;void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:domeFragment,
  }));
  dome.renderOrder=-10;
  scene.add(dome);

  const bake=new T.Scene(), camera=new T.Camera();
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms,depthWrite:false,depthTest:false,toneMapped:false,
    vertexShader:`varying vec2 sampleUV;void main(){sampleUV=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:skyRadiance+`varying vec2 sampleUV;
      void main(){float a=(sampleUV.x-.5)*(2.*pi),h=(sampleUV.y-.5)*pi;
        gl_FragColor=vec4(radiance(vec3(cos(a)*cos(h),sin(h),sin(a)*cos(h))),1.);}`,
  }));
  quad.frustumCulled=false;
  bake.add(quad);
  const panorama=new T.WebGLRenderTarget(512,256,{type:T.HalfFloatType,depthBuffer:false});
  panorama.texture.mapping=T.EquirectangularReflectionMapping;
  let pmrem, environment, lastKey, light, wind=0, lastTime=0;
  return {
    sun:uniforms.sun.value,
    update(solar,report,renderer) {
      uniforms.sun.value.fromArray(solar.direction);
      wind=Math.cos((report?.windDirection??0)*Math.PI/180)*Math.min(report?.windSpeed??0,20)*.000009;
      // Repeated UI/weather notifications reuse the convolution. Update faster
      // around sunrise and sunset, where the spectrum changes most rapidly.
      const angleStep=Math.abs(solar.altitude)<8?.15:.65;
      const azimuth=Math.atan2(solar.direction[2],solar.direction[0])*180/Math.PI;
      const key=[angleStep,Math.round(solar.altitude/angleStep),Math.round(azimuth),report?.mode,
        Math.round((report?.cloud??.13)*100),Math.round((report?.visibility??16000)/100)].join('/');
      if (key===lastKey) return light;
      light=daylight(solar,report);
      for (let i=0; i<skyWidth*skyHeight; i++) {
        for (let c=0; c<3; c++) pixels[i*4+c]=T.DataUtils.toHalfFloat(light.data[i*3+c]);
        pixels[i*4+3]=0x3c00;
      }
      table.needsUpdate=true;
      uniforms.cloud.value=light.cloud;
      uniforms.groundLight.value.fromArray(light.ground);
      uniforms.cloudLight.value.fromArray(light.cloudColor);
      uniforms.beamColor.value.fromArray(light.direct);
      uniforms.stars.value=T.MathUtils.smoothstep(-solar.altitude,6,13)*(1-light.cloud);
      pmrem??=new T.PMREMGenerator(renderer);
      const current=renderer.getRenderTarget();
      renderer.setRenderTarget(panorama);
      renderer.render(bake,camera);
      renderer.setRenderTarget(current);
      environment=pmrem.fromEquirectangular(panorama.texture,environment);
      scene.environment=environment.texture;
      lastKey=key;
      return light;
    },
    frame(position,time) {
      dome.position.copy(position);
      uniforms.driftOffset.value=(uniforms.driftOffset.value+wind*Math.max(0,time-lastTime))%1;
      lastTime=time;
    },
  };
}
