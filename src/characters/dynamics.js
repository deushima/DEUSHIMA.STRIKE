import * as THREE from '../../vendor/three.module.js';
const { damp, clamp } = THREE.MathUtils;

// Analytic underdamped springs. The amplitude and settling time of each
// reaction stay stable even when several shots arrive between frames.
class Spring {
  constructor(frequency, decay) {
    this.w = frequency;
    this.d = decay;
    this.x = this.v = 0;
  }
  kick(v) { this.v = clamp(this.v + v, -10, 10); }
  advance(dt) {
    const { w, d, x, v } = this;
    const a = Math.exp(-d * dt);
    const c = Math.cos(w * dt), s = Math.sin(w * dt) / w;
    this.x = a * (x * c + (v + d*x) * s);
    this.v = a * (v * c - (d*v + (w*w + d*d)*x) * s);
  }
}

export class Motion {
  constructor() {
    this.bend = new Spring(15, 12);
    this.roll = new Spring(14, 11);
    this.twist = new Spring(16, 13);
    this.neck = new Spring(22, 15);
    this.knee = new Spring(16, 12);
    this.kick = new Spring(29, 21);
    this.bounce = new Spring(15, 13);
    this.channels = [this.bend,this.roll,this.twist,this.neck,this.knee,this.kick,this.bounce];
    this.reset();
  }
  reset() {
    for (const s of this.channels) s.x = s.v = 0;
    this.reload = this.side = this.forward = this.turn = this.time = this.flash = 0;
    this.lastYaw = null;
    this.grounded = true;
    this.velocityY = 0;
    this.direction = null;
    this.part = null;
  }
  fire() { this.kick.kick(5); }
  hit(direction, part, damage, yaw) {
    this.direction = direction?.clone?.() || new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw));
    this.part = part;
    const v = this.direction.clone().applyAxisAngle(new THREE.Vector3(0,1,0), -yaw);
    const a = clamp(.55 + damage / 65,.55,1.4);
    const side = part?.startsWith('left') ? -1 : part?.startsWith('right') ? 1 : 0;
    const leg = /leg/.test(part);
    this.bend.kick(a * (leg ? 1.4 : 4.6) * v.z);
    this.roll.kick(-a * (v.x * 4.2 + side * 1.7));
    this.neck.kick(a * (part === 'head' ? 8 : 2.8) * v.z);
    this.twist.kick(a * (-side * 5.2 * v.z + 2 * v.x));
    this.knee.kick(a * (leg ? 3.2 : 1.1));
    this.flash = 1;
  }
  step(dt, actor, vx, vz) {
    const yaw = actor.yaw || 0, grounded = actor.onGround !== false;
    const dyaw = yaw - (this.lastYaw ?? yaw);
    if (dt > 0) {
      this.turn = damp(this.turn, clamp(Math.atan2(Math.sin(dyaw),Math.cos(dyaw))/dt,-6,6),9,dt);
      this.lastYaw = yaw;
    }
    this.side = damp(this.side, clamp(vx/4.8,-1,1),10,dt);
    this.forward = damp(this.forward, clamp(vz/5.5,-1,1),10,dt);
    this.reload = damp(this.reload, actor.reloading > 0 ? 1 : 0, 11,dt);
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 8);
    if (grounded && !this.grounded) this.bounce.kick(clamp(-this.velocityY*.5,.75,3.8));
    this.velocityY = actor.velocity?.y ?? actor.vel?.y ?? 0;
    this.grounded = grounded;
    for (const s of this.channels) s.advance(dt);
  }
}
