import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { loadGLB } from './helpers/load-glb.mjs';
import { createCommunityAnimator } from '../src/characters/community-rig.js';
import { Motion } from '../src/characters/dynamics.js';
import { HitFeedback } from '../src/ui/combat-hud.js';
import { PhysicsWorld } from '../src/core/physics.js';
import { WeaponSystem } from '../src/weapons.js';
import { Player } from '../src/core/player.js';
import { OnlineMatch } from '../src/online/match.js';
import { ContactPool } from '../src/core/impact-fx.js';
import { RecoilState } from '../src/combat/recoil.js';
import { HitHistory } from '../src/online/hit-history.js';
import { characterHitboxes, intersectHitbox } from '../src/combat/hitboxes.js';
import { shotDirections } from '../src/combat/shot.js';

const v=(...a)=>new THREE.Vector3(...a);
const marker=new HitFeedback();
marker.push(100,true,0,true);marker.push(102,false,9);
assert.ok(marker.head && marker.kill && marker.damage===9);
marker.push(200,false,26);assert.equal(marker.kill,false);
const misses={game:{ui:{showHitmarker(){throw Error('phantom confirmation');}}}};
for (const result of [{miss:true},{damage:0}]) OnlineMatch.prototype._handleHitConfirm.call(misses,result);
const contacts=new ContactPool(new THREE.Scene());
contacts.spawn(v(2,3,5),v(0,0,1),'head',40);
assert.equal(contacts.points.geometry.attributes.position.getX(0),2);
contacts.update(.5,{});assert.equal(contacts.points.visible,false);contacts.dispose();

const shortTap={state:'playing',time:0,settings:{},effects:{},audio:{play(){}},scene:new THREE.Scene(),
  input:{locked:true,wasPressed:()=>false,wasMousePressed:b=>b===0,isMouseDown:()=>false},
  canUseWeapons:()=>true,raycastShot:()=>null};
shortTap.player=new Player(shortTap);shortTap.player.onGround=shortTap.player.alive=true;
const weapons=new WeaponSystem(shortTap);shortTap.weapons=weapons;weapons.currentId='ak47';
weapons.inventory.primary={id:'ak47',magazine:30,reserve:0};
weapons._handleInput(shortTap.input);
assert.equal(weapons.inventory.primary.magazine,29,'tap entirely between frames fires once');
weapons._handleInput(shortTap.input);assert.equal(weapons.shotLog.length,1,'cannot bypass cooldown');
for (const id of ['deagle','awp','glock','m249']) {
  const kick=new RecoilState(id).fire(0);
  const aim=v(0,0,-1);
  const [shot]=shotDirections(id,aim,kick,{}, {dispersion:false});
  assert.ok(shot.distanceTo(aim)<1e-8 && kick.pitch>0,id+' first bullet precedes recoil');
}
const turns=[];
for (const hz of [30,60,144]) {
  const m=new Motion();m.hit(v(.8,0,.6),'rightarm',30,0);
  for(let i=0;i<hz/6;i++)m.step(1/hz,{},0,0);
  turns.push(m.roll.x);
}
assert.ok(Math.max(...turns)-Math.min(...turns)<1e-7);
const world=new PhysicsWorld([
  new THREE.Box3(v(-10,-1,-10),v(10,0,10)),
  new THREE.Box3(v(-4,0,1.05),v(4,2,1.3)),
]);
for (const [team,file] of [['T','leet'],['CT','sas']]) {
  const {scene}=await loadGLB(new URL('../assets/characters/community/'+file+'.glb',import.meta.url));
  scene.updateMatrixWorld(true);
  const bounds=new THREE.Box3().setFromObject(scene,true);
  scene.position.sub(v((bounds.min.x+bounds.max.x)/2,bounds.min.y,(bounds.min.z+bounds.max.z)/2));
  const model=new THREE.Group();model.add(scene);
  model.scale.setScalar(1.8/(bounds.max.y-bounds.min.y));model.rotation.y=Math.PI;
  const rig=createCommunityAnimator(model,team);
  rig.update(.01,{onGround:true});
  rig.root.updateMatrixWorld(true);
  const history=new HitHistory();
  history.capture(team,10,characterHitboxes(rig,team));
  rig.root.position.x=5;
  const moved=characterHitboxes(rig,team);
  history.capture(team,60,moved);
  const shot=v(0,1.2,4), ray=v(0,0,-1);
  assert.ok(moved.every(box=>!intersectHitbox(shot,ray,box,12)));
  assert.ok(history.raycast(team,10,shot,ray,12).hit,'rewind uses historical bounds');
  assert.ok(history.raycast(team,35,shot.clone().setX(2.5),ray,12).hit,'bounds follow interpolation');
  rig.root.position.x=0;
  rig.root.updateMatrixWorld(true);
  const standing=new THREE.Box3().setFromObject(rig.model,true);
  console.log(team,'standing',standing.min.y,standing.max.y);
  for(const side of [-1,1]) {
    rig.resetMotion();
    const actor={velocity:v(.6,0,-2),speed:2.1,onGround:true,weaponId:'ak47'};
    for(let i=0;i<20;i++)rig.update(1/60,actor,true);
    rig.impact(v(0,0,side),'leftarm',35,0);rig.fire();
    for(let i=0;i<5;i++)rig.update(1/60,actor,true);
    assert.ok(side*rig.motion.bend.x>.04,'reacts along impact');
    assert.ok(Math.max(...Object.values(rig.getGripErrors()))<.015,'hands stay on weapon');
    rig.startFall(world,v(0,0,0));
    const start=rig.fall.skull.p.clone();
    for(let i=0;i<60;i++)rig.updateFall(1/60);
    rig.root.updateMatrixWorld(true);
    const end=rig.fall.skull.p;
    const bottom = new THREE.Box3().setFromObject(rig.model,true).min.y;
    assert.ok(bottom>=-.05 && bottom<.05,team+' mesh floor contact '+bottom);
    assert.ok(side*(end.z-start.z)>.15,'fall follows shot');
    assert.ok(end.y<.65,'head comes down');
    assert.ok(rig.fall.nodes.every(n=>n.p.y>=0 && n.p.z<1.05 && Number.isFinite(n.p.x)),'floor and wall contacts');
    rig.resetMotion();rig.update(.01,{onGround:true});
    assert.equal(rig.fall,null);
    rig.root.updateMatrixWorld(true);
    const respawn=new THREE.Box3().setFromObject(rig.model,true);
    assert.ok(Math.abs(respawn.max.y-standing.max.y)<.003 && Math.abs(respawn.min.y-standing.min.y)<.003,'respawn restores standing height');
  }
  rig.dispose();
}
console.log('Impact OK: short taps, cooldown, first shot, confirmation, limb impulses, grip, wall/floor collision and respawn');
