// A single clock for confirmations: a previous bullet cannot hide a new one.
// Draw in centred 640 × 480 HUD coordinates, independent of 3D resolution.
export class HitFeedback {
  constructor() { this.reset(); }
  reset() { this.firstFrame = false; this.visibleAt = this.at = -Infinity; this.kill = this.head = false; this.damage = 0; }
  push(now, head, damage = 0, kill = false) {
    // Kill events may precede damage (offline) or follow it (network).
    const merge = now >= this.at && now - this.at < 46;
    this.head = !!head || (merge && this.head);
    this.kill = kill || (merge && this.kill);
    this.damage = Math.min(100, (merge ? this.damage : 0) + Math.max(0, damage));
    this.at = now;
    this.firstFrame = true;
  }
  draw(ctx, now, reduced) {
    // A heavy render or shader compilation must not eat the confirmation.
    if (this.firstFrame) {
      this.visibleAt = now - this.at < 900 ? now : this.at;
      this.firstFrame = false;
    }
    const t = Math.max(0, now - (this.visibleAt ?? this.at)) / (this.kill ? 315 : this.head ? 230 : 175);
    if (t >= 1) return;
    const kick = reduced ? 0 : (1 - Math.min(1, t * 3)) ** 2;
    const inner = 4.6 + 2.2 * kick;
    const outer = inner + 3.1 + Math.min(1.45, this.damage / 37) + (this.kill ? 1.4 : 0);
    ctx.save();
    ctx.translate(320, 240);
    ctx.globalAlpha = Math.min(1, (1 - t) * 1.75);
    ctx.beginPath();
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      ctx.moveTo(x * inner, y * inner);
      ctx.lineTo(x * outer, y * outer);
    }
    ctx.lineWidth = this.kill ? 3.25 : 2.65;
    ctx.strokeStyle = 'rgba(12,13,14,.8)';
    ctx.stroke();
    ctx.lineWidth = this.kill ? 1.95 : 1.42;
    ctx.strokeStyle = this.head ? '#ffbf54' : this.kill ? '#ff6854' : '#fff9ec';
    ctx.stroke();
    if (this.head || this.kill) {
      ctx.beginPath();
      ctx.moveTo(-2.7, -outer - 2); ctx.lineTo(0, -outer - .6); ctx.lineTo(2.7, -outer - 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function drawIncoming(ctx, angle, age) {
  const start = angle * Math.PI / 180 - Math.PI / 2;
  ctx.save();
  ctx.translate(320, 240);
  ctx.globalAlpha = Math.min(.92, Math.max(0, 1 - age / 720) * 1.4);
  ctx.beginPath();
  ctx.arc(0, 0, 74, start - .29, start + .29);
  ctx.arc(0, 0, 69, start + .19, start - .19, true);
  ctx.closePath();
  ctx.fillStyle = '#ff5940';
  ctx.shadowColor = '#631c10';
  ctx.shadowBlur = 5;
  ctx.fill();
  ctx.restore();
}

// The public build uses an original vector layout. Anchor the periphery to
// screen edges on wide displays, while always keeping the sight at the centre.
export function drawFieldHud(h, hud, now, margin) {
  const { ctx, game } = h, r = hud.round || {}, gun = hud.weapon || {};
  const left = 16 - margin, right = 624 + margin;
  const dm = game.deathmatch || game.online?.isDeathmatch;
  const ink = '#f6f5eb', dim = '#c5c8c3', amber = '#ffc16b', cool = '#a7d4f9';
  const label = (s, x, y, size, color = ink, align = 'left', weight = 700) => {
    ctx.font = weight + ' ' + size + 'px "Segoe UI",Arial,sans-serif';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(String(s), x, y);
  };
  const line = (x, y, w, height, color) => {
    ctx.fillStyle = color; ctx.fillRect(x, y, w, height);
  };
  ctx.save();
  const shade = ctx.createLinearGradient(0, 410, 0, 480);
  shade.addColorStop(0, 'rgba(5,10,13,0)');
  shade.addColorStop(1, 'rgba(5,10,13,.52)');
  line(-margin, 410, 640 + margin * 2, 70, shade);
  ctx.shadowColor = '#090d10'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
  if (hud.radar) h._drawRadar(hud.radar, left - 2, 12, 80);
  label((hud.mapName || '').toUpperCase(), left + 38, 99, 7.3, ink, 'center');
  if (!game.duel && !hud.online && !dm) label('$' + hud.money, left + 38, 111, 10, h.accent, 'center');
  if (!hud.online) {
    const ticks = Math.ceil(dm ? game.deathmatch?.seconds || 0 : r.timeLeft || 0);
    const time = Math.floor(ticks / 60) + ':' + String(ticks % 60).padStart(2, '0');
    const middle = dm ? time : ticks > 0 ? time : 'RONDA ' + (r.round || r.roundNumber || 1);
    line(253, 0, 134, 28, 'rgba(9,14,17,.73)');
    line(253, 27, 37, 1, cool); line(350, 27, 37, 1, amber);
    label(dm ? 'B' : 'CT', 259, 14, 7, cool);
    label(dm ? hud.kills : r.scoreCT || 0, 284, 14, 13, ink, 'right');
    label(middle, 320, 14, 8.4, ink, 'center');
    label(dm ? hud.deaths : r.scoreT || 0, 356, 14, 13);
    label(dm ? 'M' : 'T', 381, 14, 7, amber, 'right');
  }
  const vital = h._vitalColors(hud.health, hud.armor, now);
  const hp = hud.health <= 25 ? '#ff7160' : vital.health;
  const y = 447;
  line(left, y - 1.8, 12, 3.6, hp); line(left + 4.2, y - 6, 3.6, 12, hp);
  label(hud.health, left + 17, y - .5, 19, ink);
  const x = left + 64;
  ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 10, y - 5);
  ctx.quadraticCurveTo(x + 11, y + 3, x + 5, y + 6);
  ctx.quadraticCurveTo(x - 1, y + 3, x, y - 5);
  ctx.fillStyle = vital.armor; ctx.fill();
  label(hud.armor, x + 15, y, 15, ink);
  for (const [bx, v, color] of [[left, hud.health, hp], [x, hud.armor, vital.armor]]) {
    line(bx, 461, 51, 1.8, '#ffffff40');
    line(bx, 461, Math.min(100, Math.max(0, v)) * .51, 1.8, color);
  }
  const low = gun.ammo <= gun.magazine * .2;
  if (gun.magazine > 0) {
    label(gun.name, right - 73, y + 1, 9.4, dim, 'right');
    label(gun.ammo, right - 34, y, 20, low ? amber : ink, 'right');
    label('/ ' + gun.reserve, right, y + 2, 10, dim, 'right');
    const n = Math.min(gun.magazine, 32), width = 66 / n;
    for (let i = 0; i < n; i++) {
      line(right - 66 + width * i, 460, width - .7, 3.2,
        i < n * gun.ammo / gun.magazine ? low ? amber : ink : '#ffffff45');
    }
    if (gun.reload != null) {
      line(298, 275, 44, 1.6, '#0008');
      line(298, 275, 44 * gun.reload, 1.6, amber);
    }
  } else label(gun.name, right, y, 12, ink, 'right');
  if (game.settings.fps) label((game._uiFps || 0) + ' FPS', right, 472, 6.3, dim, 'right');
  ctx.restore();
}
