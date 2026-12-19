import * as THREE from '../../vendor/three.module.js';

// Shared textures / programs, independent flash strength. Never change a
// source material, otherwise one impact would light up the whole team.
export function lightCharacter(rig,game,team) {
  const hit={value:0}, enabled={value:1};
  const materials = new Map();
  function shade(source) {
    if (!source.isMeshStandardMaterial) return source;
    if (materials.has(source)) return materials.get(source);
    const mat=source.clone();
    mat.customProgramCacheKey=()=> 'field-rim-1';
    mat.onBeforeCompile=shader=>{
      shader.uniforms.strikeFlash=hit;
      shader.uniforms.strikeEnabled=enabled;
      shader.uniforms.strikeRim={value:new THREE.Color(team==='CT'?0xbedcff:0xffdfb9)};
      shader.fragmentShader='uniform vec3 strikeRim; uniform float strikeFlash, strikeEnabled;\n'+
        shader.fragmentShader.replace('#include <opaque_fragment>',`
          float grazing = 1. - clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          outgoingLight += strikeRim * grazing*grazing*grazing * (.065+.09*max(normal.y,0.)) * strikeEnabled;
          outgoingLight += vec3(.52,.16,.05) * strikeFlash * (.27+.73*grazing);
          #include <opaque_fragment>
        `);
    };
    materials.set(source,mat);
    return mat;
  }
  rig.model.traverse(mesh=>{
    if(mesh.isMesh)mesh.material=Array.isArray(mesh.material)?mesh.material.map(shade):shade(mesh.material);
  });
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    uniforms:{opacity:{value:.5}},
    vertexShader:`varying vec2 vPos;
      void main(){ vPos=uv-.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec2 vPos; uniform float opacity;
      void main(){
        float f=max(0.,1.-4.*dot(vPos,vPos));
        gl_FragColor=vec4(.008,.009,.012,f*f*opacity);
        #include <colorspace_fragment>
      }`,
  }));
  shadow.name='ground contact';shadow.renderOrder=1;
  const down=new THREE.Vector3(0,-1,0);
  const pos=new THREE.Vector3(), probe=new THREE.Vector3(), sampled=new THREE.Vector3(1e5,0,0);
  const inv=new THREE.Matrix4(), axis=new THREE.Vector3(0,0,1), normal=new THREE.Vector3();
  let ground=null, lastPhysics=null;
  rig.root.add(shadow);
  shadow.visible=false;
  const update=(fall=false)=>{
    enabled.value=game?.settings?.renderQuality==='native'?0:1;
    hit.value=fall?0:rig.motion.flash;
    if (!enabled.value || !game?.physics || !rig.root.parent) {shadow.visible=false;return;}
    if (fall && rig.fall) pos.copy(rig.fall.pelvis.p);
    else rig.root.getWorldPosition(pos);
    if (lastPhysics!==game.physics || sampled.distanceToSquared(pos)>.045**2) {
      lastPhysics=game.physics;sampled.copy(pos);probe.copy(pos);probe.y+=.22;
      ground=game.physics.raycast(probe,down,2.3);
    }
    shadow.visible=!!ground && ground.normal.y>.4;
    if(!shadow.visible)return;
    const height=Math.max(0,pos.y-ground.point.y);
    inv.copy(rig.root.matrixWorld).invert();
    shadow.position.copy(ground.point).addScaledVector(ground.normal,.008).applyMatrix4(inv);
    normal.copy(ground.normal).transformDirection(inv);
    shadow.quaternion.setFromUnitVectors(axis,normal);
    shadow.scale.set(fall?1.13:.87,fall?1.04:.72,1);
    shadow.material.uniforms.opacity.value=.56*Math.max(0,1-height*.95);
  };
  const dispose=rig.dispose, animate=rig.update, fall=rig.updateFall;
  rig.update=(...args)=>{animate(...args);update();};
  rig.updateFall=dt=>{fall(dt);update(true);};
  rig.dispose=()=>{
    shadow.geometry.dispose();shadow.material.dispose();
    for(const m of materials.values())m.dispose();
    dispose();
  };
  return rig;
}
