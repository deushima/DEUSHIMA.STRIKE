import * as THREE from '../../vendor/three.module.js';
import { Daylight } from './daylight.js';

// One fullscreen triangle. All neighbourhood operations are in linear light.
// The weapon pass and the UI stay at native resolution with their own exposure.
const vertexShader = `
varying vec2 vUV;
void main(){
  vUV = position.xy * .5 + .5;
  gl_Position = vec4(position.xy, 0., 1.);
}`;

const fragmentShader = `
uniform sampler2D sceneRGB;
uniform sampler2D sceneDepth;
uniform vec2 texel;
uniform vec2 planes;
uniform float focalPixels;
uniform bool high;
varying vec2 vUV;

float luma(vec3 c){return dot(c, vec3(.2126,.7152,.0722));}
float depthAt(vec2 p) {
  float z = texture2D(sceneDepth,p).x;
  return planes.x*planes.y / (planes.y-z*(planes.y-planes.x));
}
// Opposed samples cancel ramps and planes. Reject distant depth breaks so
// foreground silhouettes do not paint a dark halo on the far wall.
float contact(vec2 offset, float d, float radius) {
  vec2 uv = texel * offset;
  float a = d-depthAt(vUV+uv);
  float b = d-depthAt(vUV-uv);
  float bias = .006 + .0009*d;
  float response = smoothstep(bias, bias+radius*.24, a+b);
  return response*(1.-smoothstep(radius*.5, radius*1.65, max(abs(a),abs(b))));
}
void main() {
  vec2 x = vec2(texel.x,0.), y = vec2(0.,texel.y);
  vec3 m = texture2D(sceneRGB,vUV).rgb;
  vec3 e = texture2D(sceneRGB,vUV+x).rgb, w = texture2D(sceneRGB,vUV-x).rgb;
  vec3 n = texture2D(sceneRGB,vUV+y).rgb, s = texture2D(sceneRGB,vUV-y).rgb;
  vec3 mean = (n+s+e+w)*.25;
  vec3 lo = min(m,min(min(n,s),min(e,w))), hi = max(m,max(max(n,s),max(e,w)));
  float contrast = luma(hi-lo)/(.09+luma(hi));
  vec3 color = clamp(m+(m-mean)*.19,lo,hi);
  if (contrast>.22) {
    vec2 edge = vec2(luma(n-s),luma(w-e));
    edge *= .68*texel/max(.0002,length(edge));
    vec3 along = .5*(texture2D(sceneRGB,vUV+edge).rgb+texture2D(sceneRGB,vUV-edge).rgb);
    color = mix(color,clamp(along,lo,hi),smoothstep(.22,.78,contrast)*.76);
  }
  float d = depthAt(vUV);
  if (d < 36.) {
    float radius = clamp(focalPixels*.112/max(d,.2), 1.5, 16.);
    float occlusion = contact(vec2(radius,0.),d,.39) + contact(vec2(0.,radius),d,.39)
      + contact(vec2(.45,.45)*radius,d,.26) + contact(vec2(-.45,.45)*radius,d,.26);
    if (high) {
      occlusion += contact(vec2(1.28,.61)*radius,d,.69)+contact(vec2(.61,-1.28)*radius,d,.69)
        + contact(vec2(.34,.08)*radius,d,.21)+contact(vec2(.08,-.34)*radius,d,.21);
    }
    color *= 1.-(high?.079:.118)*occlusion*(1.-smoothstep(18.,36.,d));
  }
  // Mild cool shade / warm sunlight separation. No temporal ghosting,
  // aberration, motion blur, or focus loss while tracking a target.
  float light = smoothstep(.05,1.25,luma(color));
  color *= mix(vec3(.966,1.,1.045),vec3(1.035,1.008,.969),light);
  if(high) color += max(mean-vec3(1.6),vec3(0.))*.035;
  gl_FragColor=vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class FieldRenderer {
  constructor(renderer) {
    this.r = renderer;
    this.daylight = new Daylight(renderer);
    this.available = renderer.capabilities.isWebGL2 && renderer.extensions.has('EXT_color_buffer_float');
    this.size = new THREE.Vector2();
  }
  setup(width,height) {
    this.target = new THREE.WebGLRenderTarget(width,height,{
      type:THREE.HalfFloatType, depthTexture:new THREE.DepthTexture(width,height,THREE.UnsignedIntType),
      minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter, generateMipmaps:false,
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    const mat = new THREE.ShaderMaterial({
      name:'Strike field lighting', vertexShader,fragmentShader,depthTest:false,depthWrite:false,
      uniforms:{
        sceneRGB:{value:this.target.texture}, sceneDepth:{value:this.target.depthTexture},
        texel:{value:new THREE.Vector2()}, planes:{value:new THREE.Vector2()},
        high:{value:false}, focalPixels:{value:1},
      },
    });
    this.quad = new THREE.Mesh(geo,mat);
    this.quad.frustumCulled=false;
    this.scene.add(this.quad);
  }
  render(scene,camera,quality) {
    const r=this.r;
    this.daylight.apply(scene,this.available ? quality : 'native',camera);
    if (!this.available || quality==='native') {
      if (this.target) this.dispose();
      r.render(scene,camera);
      return;
    }
    const {x:w,y:h}=r.getDrawingBufferSize(this.size);
    if (!w || !h) return;
    if (!this.target) this.setup(w,h);
    this.target.setSize(w,h);
    const u=this.quad.material.uniforms;
    u.texel.value.set(1/w,1/h);
    u.planes.value.set(camera.near,camera.far);
    u.focalPixels.value=.5*h*camera.projectionMatrix.elements[5];
    u.high.value=quality==='high';
    try {
      r.setRenderTarget(this.target);
      r.render(scene,camera);
    } finally { r.setRenderTarget(null); }
    r.render(this.scene,this.camera);
  }
  dispose() {
    this.target?.dispose();
    this.quad?.material.dispose();
    this.quad?.geometry.dispose();
    this.target=this.quad=this.scene=this.camera=null;
  }
}
