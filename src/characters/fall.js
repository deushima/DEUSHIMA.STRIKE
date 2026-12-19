import * as THREE from '../../vendor/three.module.js';

const V = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
const DOWN = V(0,-1,0);
const STEP = 1/90;

// Small position-based ragdoll. Particles are world-space skeletal landmarks,
// never competitive colliders. Reset on respawn, freeze once the body settles.
export class BodyFall {
  constructor({root, hips, head, limbs, physics, velocity, impulse, part}) {
    root.updateWorldMatrix(true,true);
    this.physics = physics;
    this.hips = hips;
    this.base = root.getWorldPosition(V());
    this.scale = root.getWorldScale(V()).y;
    this.elapsed = this.accum = 0;
    this.limbs = limbs;
    this.nodes = [];
    this.links = [];
    this.scratch = V();
    this.stepV = V();
    const drive = V(impulse?.x || 0,0,impulse?.z || 0);
    if (drive.lengthSq() < .001) drive.set(0,0,1).transformDirection(root.matrixWorld);
    drive.normalize();
    const momentum = V(velocity?.x || 0,velocity?.y || 0,velocity?.z || 0).clampLength(0,5);
    const axis = V(1,0,0).transformDirection(root.matrixWorld);
    const side = part?.startsWith('left') ? -1 : 1;
    const energy = part === 'head' ? 1.22 : 1;
    const node = (bone,radius,weight,kick,twist=0) => {
      const p = bone.getWorldPosition(V());
      const v = momentum.clone().multiplyScalar(.48).addScaledVector(drive,kick*energy)
        .addScaledVector(axis,twist*side);
      const n = {p, prev:p.clone().addScaledVector(v,-STEP), inv:1/weight,
        r:radius*this.scale, sample:V(1e6,0,0), floor:this.base.y, grounded:false};
      this.nodes.push(n);
      return n;
    };
    const link = (a,b,stiffness=1,min=0,max=0) => {
      const distance = a.p.distanceTo(b.p);
      this.links.push({a,b,stiffness,min:min || distance,max:max || distance});
    };
    this.pelvis = node(hips,.205,4,.86,.1);
    this.skull = node(head,.225,1.2,2.8,.32);
    this.chains = limbs.map(({a,b,c,leg,left})=>{
      const sign = left ? -1 : 1;
      const base = node(a,leg?.135:.169,2,leg?.78:2.15);
      const middle = node(b,leg?.102:.091,1.25,leg?-.65:1.28,sign*.55);
      const end = node(c,leg?.127:.12,.8,leg?-.5:1.05,sign*.95);
      link(base,middle); link(middle,end);
      const reach = base.p.distanceTo(middle.p)+middle.p.distanceTo(end.p);
      link(base,end,.6,reach*(leg?.50:.27),reach*.998);
      link(this.pelvis,base);
      if (!leg) link(base,this.skull);
      // Keep a local direction for the tips of the boots and fingers.
      const tip = leg ? V(0,0,-1).transformDirection(root.matrixWorld) :
        end.p.clone().sub(middle.p).normalize();
      const rotation = c.quaternion.clone();
      tip.applyQuaternion(c.getWorldQuaternion(new THREE.Quaternion()).invert());
      return {base,middle,end,rotation,tip};
    });
    const [la,ra,ll,rl] = this.chains;
    link(la.base,ra.base); link(ll.base,rl.base);
    link(la.base,rl.base); link(ra.base,ll.base);
    link(la.base,ll.base); link(ra.base,rl.base);
    link(this.pelvis,this.skull,.78);
    link(ll.middle,rl.middle,.4,.145*this.scale,1.02*this.scale);
    link(ll.end,rl.end,.3,.16*this.scale,1.2*this.scale);
    this.orientation = this.frame().invert().multiply(hips.getWorldQuaternion(new THREE.Quaternion()));
    // Contact planes from the local map bound the fall near boxes and walls.
    this.planes = [];
    for (let i=0;i<12;i++) {
      const d = V(Math.sin(i*Math.PI/6),0,Math.cos(i*Math.PI/6));
      const hit = physics?.raycast?.(this.base.clone().add(V(0,.55,0)),d,2.1);
      if (hit?.normal && Math.abs(hit.normal.y)<.45 && hit.t>.02) {
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(hit.normal.clone(),hit.point);
        if (plane.distanceToPoint(this.base)>0 && !this.planes.some(p=>p.normal.dot(plane.normal)>.99 && Math.abs(p.constant-plane.constant)<.04))
          this.planes.push(plane);
      }
    }
  }

  frame() {
    const [l,r] = this.chains;
    const x = r.base.p.clone().sub(l.base.p).normalize();
    const y = r.base.p.clone().lerp(l.base.p,.5).sub(this.pelvis.p).normalize();
    const z = V().crossVectors(x,y).normalize();
    y.crossVectors(z,x).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,z));
  }

  simulate() {
    const {scratch:d,stepV:v} = this;
    for (const n of this.nodes) {
      const {p,prev} = n;
      v.subVectors(p,prev).multiplyScalar(n.grounded ? .82 : .994);
      prev.copy(p);
      p.add(v);
      p.y -= 14 * STEP * STEP;
      // Reuse nearby samples instead of casting once per solver iteration.
      if ((p.x-n.sample.x)**2+(p.z-n.sample.z)**2>.075**2) {
        n.sample.copy(p);
        const origin = d.copy(p);
        origin.y = Math.min(this.base.y + .46,p.y + .24);
        const ground = this.physics?.raycast?.(origin,DOWN,5);
        if (ground?.point && ground.normal?.y>.35) n.floor = ground.point.y;
      }
      n.grounded = false;
    }
    for (let pass=0;pass<6;pass++) {
      for (const {a,b,min,max,stiffness} of this.links) {
        d.subVectors(b.p,a.p);
        const len = d.length();
        if (len<1e-6 || (len>=min && len<=max)) continue;
        d.multiplyScalar(stiffness*(len-(len<min?min:max))/(len*(a.inv+b.inv)));
        a.p.addScaledVector(d,a.inv); b.p.addScaledVector(d,-b.inv);
      }
      for (const n of this.nodes) {
        for (const plane of this.planes) {
          const gap = plane.distanceToPoint(n.p)-n.r;
          if (gap<0) n.p.addScaledVector(plane.normal,-gap);
        }
        if (n.p.y<=n.floor+n.r) {
          n.p.y=n.floor+n.r;
          n.grounded = true;
          if (n.prev.y>n.p.y) n.prev.y=n.p.y;
        }
      }
    }
  }

  update(dt, solveLimb) {
    if (this.elapsed>=1.6) return;
    this.accum += Math.min(.1,Math.max(0,dt));
    while (this.accum+1e-8>=STEP) {
      this.simulate();
      this.accum-=STEP; this.elapsed+=STEP;
    }
    const pelvis = this.hips;
    pelvis.position.copy(pelvis.parent.worldToLocal(this.pelvis.p.clone()));
    pelvis.quaternion.copy(pelvis.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      .multiply(this.frame()).multiply(this.orientation);
    pelvis.updateWorldMatrix(false,true);
    for (let i=0;i<this.limbs.length;i++) {
      const {a,b,c,leg} = this.limbs[i], {middle,end,rotation,tip} = this.chains[i];
      solveLimb(a,b,c,end.p,middle.p);
      c.quaternion.copy(rotation);
      const q=c.getWorldQuaternion(new THREE.Quaternion());
      const axis=tip.clone().applyQuaternion(q);
      const floor=end.floor+(leg?.067:.055)*this.scale;
      const slope=(floor-c.getWorldPosition(this.scratch).y)/((leg?.18:.145)*this.scale);
      if(axis.y<slope) {
        const to=axis.clone().setY(0).normalize();
        if(to.lengthSq()<.01)to.set(0,0,1);
        const y=Math.min(slope,.8);
        to.multiplyScalar(Math.sqrt(1-y*y)).setY(y);
        q.premultiply(new THREE.Quaternion().setFromUnitVectors(axis,to));
        c.quaternion.copy(c.parent.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(q);
      }
      c.updateWorldMatrix(false,true);
    }
  }
}
