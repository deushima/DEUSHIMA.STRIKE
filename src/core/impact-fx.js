import * as THREE from '../../vendor/three.module.js';

// One draw call for all confirmed contacts, each particle follows an analytic
// ballistic arc. The visible hemisphere of the surface faces the shooter.
export class ContactPool {
  constructor(scene, count=320) {
    const geometry=new THREE.BufferGeometry();
    this.cursor=0;this.clock=0;this.end=0;this.count=count;
    for(const [key,size] of [['position',3],['velocity',3],['life',4],['tint',3]]) {
      const a=new THREE.BufferAttribute(new Float32Array(count*size),size);
      geometry.setAttribute(key,a.setUsage(THREE.DynamicDrawUsage));
    }
    const material=new THREE.ShaderMaterial({
      name:'Strike contact fragments', transparent:true, depthWrite:false,
      uniforms:{clock:{value:0},focal:{value:500}},
      vertexShader:`
        uniform float clock,focal;
        attribute vec3 velocity,tint;
        attribute vec4 life;
        varying vec4 vInk;
        void main(){
          float age=clock-life.x;
          float t=age/max(.001,life.y);
          if(t>=1. || life.y<=0.){
            gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;vInk=vec4(0.);return;
          }
          vec3 p=position+velocity*(1.-exp(-4.*age))*.25;
          p.y-=life.w*age*age;
          vec4 view=modelViewMatrix*vec4(p,1.);
          gl_Position=projectionMatrix*view;
          gl_PointSize=clamp(focal*life.z/max(.1,-view.z),1.65,28.)*(1.-.58*t);
          vInk=vec4(tint,1.-smoothstep(.16,.97,t));
        }`,
      fragmentShader:`
        varying vec4 vInk;
        void main(){
          vec2 p=gl_PointCoord-.5;
          float a=1.-smoothstep(.26,.5,length(p));
          gl_FragColor=vec4(vInk.rgb,vInk.a*a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points=new THREE.Points(geometry,material);
    this.points.frustumCulled=false;
    this.points.visible=false;
    this.points.renderOrder=8;
    scene.add(this.points);
  }
  spawn(point,direction,part,damage) {
    const normal=direction?.clone?.().negate().normalize() || new THREE.Vector3(0,1,0);
    const n=part==='head'?17:damage>=23?12:8;
    const {position,velocity,life,tint}=this.points.geometry.attributes;
    const at=point.clone().addScaledVector(normal,.027);
    for(let j=0;j<n;j++){
      const i=this.cursor++%this.count, bright=j<3;
      const v=new THREE.Vector3().randomDirection();
      if (v.dot(normal)<0)v.reflect(normal);
      v.multiplyScalar(.57+Math.random()*1.65).addScaledVector(normal,.65);
      v.y+=.65;
      position.setXYZ(i,at.x,at.y,at.z);
      velocity.setXYZ(i,v.x,v.y,v.z);
      const duration=bright?.105:.19+Math.random()*.16;
      life.setXYZW(i,this.clock,duration,.025+Math.random()*.044,bright?1.:4.5);
      if (bright) tint.setXYZ(i,1.55,part==='head'?.77:.45,.17);
      else tint.setXYZ(i,.23+Math.random()*.36,.013,.009);
    }
    for (const attr of [position,velocity,life,tint]) attr.needsUpdate=true;
    this.end=this.clock+.36;
    this.points.visible=true;
  }
  update(dt,game) {
    this.clock+=dt;
    if(this.clock>this.end)this.points.visible=false;
    const u=this.points.material.uniforms;
    u.clock.value=this.clock;
    if(game.camera && game.renderer)
      u.focal.value=.5*game.renderer.domElement.height*game.camera.projectionMatrix.elements[5];
  }
  dispose(){
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
