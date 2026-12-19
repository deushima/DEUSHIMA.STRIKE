/** Run against the static build. Fixed actors and timing, real weapons,
 * animated geometry, renderer, canvas, collision and damage dispatch. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir='tests/artifacts/impact';fs.mkdirSync(dir,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
});
try {
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=new Set();
  page.on('pageerror',err=>errors.add(err.message));
  page.on('console',msg=>{if(msg.type()==='error' && !/Failed to load resource/.test(msg.text()))errors.add(msg.text());});
  await page.goto(process.env.CS16_BASE_URL||'http://127.0.0.1:8095/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.game?.classicUI && window.game.characters.ready,null,{timeout:60000});
  await page.evaluate(async map=>{
    const g=window.game;
    g.input.requestPointerLock=()=>{};
    g.classicUI.menu._hide();
    await g.startDuel({map,team:'T'});
    if(!g.duel)throw Error('duel failed to load');
    // Drive the simulation clock explicitly, avoiding pointer lock and live AI.
    g.update=()=>{};
    g.input.locked=true;
    const bot=g.bots.getBots()[0], p=g.player;
    const origin=p.getEyePosition(), dir=origin.clone(), down=origin.clone().set(0,-1,0);
    let placed=false;
    for(let dist=6;dist>=2 && !placed;dist-=.5)for(let i=0;i<32;i++){
      const angle=p.yaw+i*Math.PI/16;
      dir.set(-Math.sin(angle),0,-Math.cos(angle));
      const ground=g.physics.raycast(origin.clone().addScaledVector(dir,dist),down,2.6);
      if(!ground || g.physics.raycast(origin,dir,dist+.65) || !g.physics.isPositionFree(ground.point.clone().addScaledVector(down,-.04),.4,1.8))continue;
      p.yaw=angle;p.pitch=Math.atan2(ground.point.y+1.25-origin.y,dist);
      bot.pos.copy(ground.point);bot.yaw=angle+Math.PI;
      placed=true;break;
    }
    if(!placed) throw Error('no clear lane');
    p.onGround=bot.onGround=true;p.vel.set(0,0,0);bot.vel.set(0,0,0);
    g.weapons.deployTimer=0;g.weapons.nextShotAt=0;
    p.updateCamera(0,true);
    for(let i=0;i<24;i++) {g.bots._animate(bot,1/60);g.weapons.update(1/60);}
    document.getElementById('classic-banner')?.classList.remove('show');
    window.strikeTest={g,bot};
  },process.env.IMPACT_MAP || 'aim_redline');
  await page.waitForFunction(()=>window.game.fieldRenderer?.target,null,{timeout:10000});
  await page.waitForFunction(()=>window.game.weapons.viewmodel?.models.get('ak47')?.native && window.game.weapons.viewmodel?.armsByTeam.get('T'),null,{timeout:15000});
  const result=await page.evaluate(async()=>{
    const {g,bot}=window.strikeTest;
    const hud=g.classicUI.hud,w=g.weapons;
    function render(quality) {
      const r=g.renderer;
      g.settings.renderQuality=quality;
      g.fieldRenderer.render(g.scene,g.camera,quality);
      w.viewmodel?.render(r);
      hud.update(performance.now());
      const c=document.createElement('canvas');c.width=g.canvas.width;c.height=g.canvas.height;
      const ctx=c.getContext('2d');ctx.drawImage(g.canvas,0,0);
      ctx.drawImage(hud.canvas,0,0,c.width,c.height);
      return c.toDataURL('image/jpeg',.92).split(',')[1];
    }
    w.update(1/60);
    const frames={};
    frames.native=render('native');
    frames.balanced=render('balanced');
    frames.high=render('high');
    const prev=bot.health;
    g.input.mousePressed[0]=true;
    w.update(1/60);
    g.input.endFrame();
    const shot=w.shotLog.at(-1), now=performance.now();
    if(!shot?.part)throw Error('miss: '+JSON.stringify(shot));
    const damage=prev-bot.health;
    const marker=now-hud.confirmation.at;
    const contacts=g.effects.contacts.cursor;
    g.effects.update(.016);g.bots._animate(bot,.016);
    frames.contact=render('high');
    const flex=bot.parts.character.motion.bend.x;
    for(let i=0;i<5 && bot.alive;i++){
      for(let j=0;j<80;j++) {
        w.update(1/60);g.bots._animate(bot,1/60);g.effects.update(1/60);
      }
      g.input.mousePressed[0]=true;w.update(1/60);g.input.endFrame();
    }
    if(!bot.alive) {
      for(let i=0;i<51;i++){
        g.bots._updateDeath(bot,1/60);g.effects.update(1/60);w.update(1/60);
        if(i===18 || i===50)frames['fall'+i]=render('high');
      }
    }
    const gl=g.renderer.getContext();
    return {frames, metrics:{map:g.map.id,span:g.fieldRenderer.daylight.sun?.shadow.camera.right,weapon:w.currentId,damage,part:shot.part,marker,contacts,flex,
      kill:!bot.alive,shaders:g.renderer.info.programs.length,glError:gl.getError(),enabled:g.fieldRenderer.available,
      qualities:frames.native!==frames.balanced && frames.balanced!==frames.high}};
  });
  for(const [key,jpeg] of Object.entries(result.frames))fs.writeFileSync(dir+'/'+key+'.jpg',Buffer.from(jpeg,'base64'));
  console.log(result.metrics);
  assert.deepEqual([...errors],[]);
  assert.equal(result.metrics.glError,0);
  assert.ok(result.metrics.qualities && result.metrics.enabled);
  assert.ok(result.metrics.damage>0 && result.metrics.marker<500 && result.metrics.contacts>0);
  assert.ok(result.metrics.kill);
} finally { await browser.close(); }
