import * as THREE from '../../vendor/three.module.js';

// A direction-only sky for open maps that have a flat background.
// Draw at the far plane after opaque geometry so the buildings mask it.
function skyMaterial(){
  return new THREE.ShaderMaterial({
    side:THREE.BackSide, depthWrite:false,
    uniforms:{sun:{value:new THREE.Vector3()},zenith:{value:new THREE.Color()}},
    vertexShader:`varying vec3 direction;
      void main(){
        direction=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=clip.xyww;
      }`,
    fragmentShader:`varying vec3 direction;
      uniform vec3 sun,zenith;
      float hash(vec2 p) {
        vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noise(vec2 p){
        vec2 f=fract(p), i=floor(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
          mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
      }
      void main(){
        vec3 d=normalize(direction);
        float alt=max(0.,d.y);
        float incidence=max(0.,dot(sun,d));
        vec3 atmosphere=mix(vec3(1.35,1.21,1.05),zenith,1.-exp(-5.2*alt));
        vec2 p=d.xz*vec2(2.9,4.8)/(.13+alt);
        float clouds=noise(p)*.54+noise(2.17*p)*.28+noise(4.3*p)*.13+noise(8.4*p)*.05;
        float mask=smoothstep(.49,.76,clouds)*smoothstep(.05,.25,alt);
        vec3 color=mix(atmosphere,vec3(1.52,1.49,1.45),mask*.59);
        color+=vec3(1.,.84,.62)*(.26*pow(incidence,6.)+.96*pow(incidence,120.)+6.*smoothstep(.99965,.9999,incidence));
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Scene.environment is shared. Keep the world probe dim so it lights rough
// steel in shade without flattening the plaster, dirt or weapon materials.
function makeProbe() {
  const faces=['#565d66','#404952','#9cb4c8','#443d34','#707577','#525763'].map(color=>{
    const face=document.createElement('canvas');
    face.width=face.height=32;
    const ctx=face.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,32,32);
    return face;
  });
  const probe=new THREE.CubeTexture(faces);
  probe.colorSpace=THREE.SRGBColorSpace;
  probe.needsUpdate=true;
  return probe;
}

export class Daylight {
  constructor(renderer){
    this.renderer=renderer;
    renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  }
  prepare(map){
    if(this.root && this.root===map.root)return;
    if(this.sun){
      this.sun.castShadow=false;
      this.sun.shadow.dispose();
      this.sun=null;
    }
    this.sky?.removeFromParent();
    this.root=map.root;
    this.active=null;
    if(!map.root)return;
    const bounds=map.bounds;
    map.root.traverse(o=>{
      if(o.isDirectionalLight && (!this.sun || o.intensity>this.sun.intensity))this.sun=o;
      if(!o.isMesh)return;
      const mat=Array.isArray(o.material)?o.material[0]:o.material;
      if(!mat || mat.transparent || mat.isMeshBasicMaterial || mat.isShaderMaterial)return;
      // Treat the warehouse roof as a diffuse light panel.
      o.castShadow=o.name!=='batch:roofPanel';
      o.receiveShadow=true;
    });
    if(!this.sun || !bounds){this.sun=null;return;}
    const {minX,maxX,minZ,maxZ}=bounds;
    const light=this.sun;
    map.root.updateWorldMatrix(true,true);
    const direction=light.getWorldPosition(new THREE.Vector3()).sub(light.target.getWorldPosition(new THREE.Vector3())).normalize();
    const center=new THREE.Vector3((minX+maxX)*.5,2,(minZ+maxZ)*.5);
    const extent=Math.hypot(maxX-minX,maxZ-minZ)*.52+2;
    const span=Math.min(extent,34);
    if(!Number.isFinite(span)){this.sun=null;return;}
    // Some GLB roots are scaled. Place sun and target in world units.
    if(!light.target.parent)map.root.add(light.target);
    light.position.copy(light.parent.worldToLocal(center.clone().addScaledVector(direction,span+28)));
    light.target.position.copy(light.target.parent.worldToLocal(center));
    const shadow=light.shadow;
    const size=Math.min(this.renderer.capabilities.maxTextureSize,2048);
    shadow.mapSize.set(size,size);
    shadow.normalBias=span/size*2.2;
    shadow.bias=-.00032;
    this.follow=extent>span;
    this.sunDirection=direction;
    this.texel=2*span/size;
    this.axisX=new THREE.Vector3().crossVectors(light.up,direction).normalize();
    this.axisY=new THREE.Vector3().crossVectors(direction,this.axisX);
    this.center=center;
    Object.assign(shadow.camera,{left:-span,right:span,top:span,bottom:-span,near:.25,far:span*2+56});
    shadow.camera.updateProjectionMatrix();
    this.openSky=['dust_short','de_dust2_dm'].includes(map.id) && !map.root.getObjectByName('sky');
    if(this.openSky){
      this.sky ||= new THREE.Mesh(new THREE.BoxGeometry(2,2,2),skyMaterial());
      this.sky.frustumCulled=false;
      this.sky.renderOrder=1000;
      this.sky.material.uniforms.sun.value.copy(direction);
      this.sky.material.uniforms.zenith.value.set(map.ambient?.skyTop||0x7199bb).multiply(new THREE.Color(.7,.96,1.33));
    }
  }
  apply(scene,quality,camera){
    if(!this.root?.parent)quality='native';
    if(this.sun && this.follow && quality==='high') {
      // Follow the action on larger maps. Snap to shadow texels in light space
      // so static shadows stay still even during fine camera movements.
      const center=this.center.copy(camera.position);
      for(const axis of [this.axisX,this.axisY]){
        const d=center.dot(axis);
        center.addScaledVector(axis,Math.round(d/this.texel)*this.texel-d);
      }
      const light=this.sun;
      light.target.position.copy(center);
      light.target.parent.worldToLocal(light.target.position);
      light.position.copy(center).addScaledVector(this.sunDirection,light.shadow.camera.right+28);
      light.parent.worldToLocal(light.position);
    }
    if(this.active===quality)return;
    this.active=quality;
    const enabled=quality!=='native';
    const shadows=!!this.sun && quality==='high';
    if(enabled)this.probe ||= makeProbe();
    if(!scene.environment || scene.environment===this.probe)scene.environment=enabled?this.probe:null;
    if(this.sky){
      if(enabled && this.openSky && this.sun)scene.add(this.sky);
      else this.sky.removeFromParent();
    }
    this.renderer.shadowMap.enabled=shadows;
    if(this.sun)this.sun.castShadow=shadows;
  }
}
